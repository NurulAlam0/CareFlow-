import { AppError } from '../../errors/app-error';
import { Appointment } from '../appointments/appointment.model';
import { confirmAppointmentForPayment } from '../appointments/appointment.service';
import { PatientProfile } from '../patients/patient-profile.model';
import { PaymentTransaction, type PaymentTransactionRecord } from './payment-transaction.model';
import {
  canTransition,
  isTerminalPaymentStatus,
  type PaymentStatus,
} from './payment-state';
import {
  transitionPaymentTransaction,
  type PaymentTransitionPatch,
} from './payment.service';
import {
  querySandboxTransaction,
  validateSandboxOrder,
  type OrderValidationResult,
  type TransactionQueryResult,
} from './sslcommerz-order-client';

/**
 * Shared, idempotent payment notification processing for the SSLCommerz IPN and
 * the browser success/fail/cancel callbacks.
 *
 * Security rules enforced here:
 *  - a payment is only moved to `paid` from a server-side gateway lookup
 *    (order validation by `val_id`, or a transaction query), never from a
 *    browser redirect or an unverified IPN field alone;
 *  - the gateway's transaction id, amount and currency must match the trusted
 *    appointment-derived snapshot, otherwise the transaction is failed;
 *  - risk is max(stored risk, gateway risk); risk 1 never auto-pays and never
 *    confirms the appointment;
 *  - every transition is conditional on the current status, so concurrent IPNs,
 *    retries and duplicate deliveries are idempotent;
 *  - transient gateway failures return `retryable: true` and leave the
 *    transaction untouched so reconciliation can retry.
 */

export type PaymentProcessingSource = 'ipn' | 'callback' | 'manual';

export type PaymentProcessingOutcome =
  | 'paid'
  | 'duplicate'
  | 'not_found'
  | 'ignored'
  | 'review_required'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'pending'
  | 'retryable'
  | 'not_ready';

export interface ProcessPaymentNotificationInput {
  source: PaymentProcessingSource;
  /** Gateway merchant transaction id (the stored `merchantTransactionId`). */
  tranId?: string;
  /** SSLCommerz session key, when the gateway provided one. */
  sessionKey?: string;
  /** SSLCommerz validation id; when present the order-validation API is used. */
  valId?: string;
  bankTransactionReference?: string;
  /** Amount from the notification, in minor units, when provided. */
  amountMinor?: number | null;
  /** Currency from the notification, when provided. */
  currency?: string | null;
  /** Risk level from the notification, when provided. */
  riskLevel?: number | null;
  requestId?: string;
}

export interface PaymentProcessingResult {
  transactionId: string | null;
  merchantTransactionId: string | null;
  status: PaymentStatus | null;
  outcome: PaymentProcessingOutcome;
  retryable: boolean;
  appointmentConfirmed: boolean;
}

type GatewayEvidence = OrderValidationResult | TransactionQueryResult;

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function result(
  transaction: PaymentTransactionRecord | null,
  outcome: PaymentProcessingOutcome,
  retryable: boolean,
  appointmentConfirmed = false,
): PaymentProcessingResult {
  return {
    transactionId: transaction ? String(transaction._id) : null,
    merchantTransactionId: transaction?.merchantTransactionId ?? null,
    status: transaction?.status ?? null,
    outcome,
    retryable,
    appointmentConfirmed,
  };
}

async function findTransactionByIdentity(
  input: ProcessPaymentNotificationInput,
): Promise<PaymentTransactionRecord | null> {
  const tranId = optionalText(input.tranId);
  const sessionKey = optionalText(input.sessionKey);
  const valId = optionalText(input.valId);

  // Prefer the gateway transaction/session identity; fall back to the stored
  // validation id when only a val_id is available.
  if (tranId || sessionKey) {
    const filters: Record<string, unknown>[] = [];
    if (tranId) filters.push({ merchantTransactionId: tranId });
    if (sessionKey) filters.push({ gatewaySessionKey: sessionKey });
    const found = (await PaymentTransaction.findOne({ $or: filters })
      .sort({ updatedAt: -1 })
      .lean()) as unknown as PaymentTransactionRecord | null;
    if (found) return found;
  }

  if (valId) {
    const found = (await PaymentTransaction.findOne({ gatewayValidationId: valId })
      .sort({ updatedAt: -1 })
      .lean()) as unknown as PaymentTransactionRecord | null;
    if (found) return found;
  }

  return null;
}

function notificationIssues(
  transaction: PaymentTransactionRecord,
  input: ProcessPaymentNotificationInput,
): string[] {
  const issues: string[] = [];
  if (input.amountMinor !== null && input.amountMinor !== undefined && input.amountMinor !== transaction.amountMinor) {
    issues.push('AMOUNT_MISMATCH');
  }
  if (input.currency && input.currency.toUpperCase() !== transaction.currency) {
    issues.push('CURRENCY_MISMATCH');
  }
  return issues;
}

function evidenceIssues(
  transaction: PaymentTransactionRecord,
  evidence: GatewayEvidence,
): string[] {
  const issues: string[] = [];
  if (evidence.tranId && evidence.tranId !== transaction.merchantTransactionId) {
    issues.push('TRANSACTION_ID_MISMATCH');
  }
  if (evidence.amountMinor !== null && evidence.amountMinor !== transaction.amountMinor) {
    issues.push('AMOUNT_MISMATCH');
  }
  if (evidence.currency && evidence.currency.toUpperCase() !== transaction.currency) {
    issues.push('CURRENCY_MISMATCH');
  }
  return issues;
}

async function fetchEvidence(
  input: ProcessPaymentNotificationInput,
): Promise<GatewayEvidence> {
  if (optionalText(input.valId)) {
    return validateSandboxOrder({ valId: optionalText(input.valId)! });
  }
  if (optionalText(input.tranId) || optionalText(input.sessionKey)) {
    return querySandboxTransaction({
      tranId: optionalText(input.tranId) ?? undefined,
      sessionKey: optionalText(input.sessionKey) ?? undefined,
    });
  }
  throw new AppError(422, 'GATEWAY_MISSING_EVIDENCE', 'A validation ID or transaction identifier is required.');
}

function isTransientGatewayError(error: unknown): boolean {
  if (!(error instanceof AppError)) return true;
  if (error.code === 'GATEWAY_TIMEOUT' || error.code === 'GATEWAY_QUERY_FAILED') return true;
  return error.statusCode === 502 || error.statusCode === 503 || error.statusCode === 504;
}

async function transitionToTerminal(
  transaction: PaymentTransactionRecord,
  to: 'failed' | 'cancelled' | 'expired' | 'review_required',
  patch: PaymentTransitionPatch,
): Promise<PaymentTransactionRecord | null> {
  if (!canTransition(transaction.status, to)) return null;
  try {
    return await transitionPaymentTransaction({ id: String(transaction._id), to, patch });
  } catch (error) {
    if (error instanceof AppError && (error.code === 'PAYMENT_INVALID_TRANSITION' || error.code === 'PAYMENT_CONFLICT')) {
      return transaction;
    }
    throw error;
  }
}

async function confirmAppointmentForPaidTransaction(
  transaction: PaymentTransactionRecord,
  requestId?: string,
): Promise<boolean> {
  const appointment = await Appointment.findById(transaction.appointmentId)
      .select('patientId status')
      .lean();
  if (!appointment) return false;
  if (appointment.status === 'CONFIRMED') return true;
  if (appointment.status !== 'BOOKED') return false;

  const profile = await PatientProfile.findById(appointment.patientId)
    .select('userId')
    .lean();
  if (!profile?.userId) return false;

  const confirmation = await confirmAppointmentForPayment(
    String(transaction.appointmentId),
    String(profile.userId),
    requestId,
  );
  return confirmation.status === 'CONFIRMED';
}

export async function processPaymentNotification(
  input: ProcessPaymentNotificationInput,
): Promise<PaymentProcessingResult> {
  const transaction = await findTransactionByIdentity(input);

  if (!transaction) {
    return result(null, 'not_found', false);
  }

  // Terminal documents are final: duplicate deliveries change nothing.
  if (isTerminalPaymentStatus(transaction.status)) {
    return result(transaction, 'duplicate', false);
  }

  // Contradictory notification evidence (amount/currency) is a failure signal.
  const issues = notificationIssues(transaction, input);
  if (issues.length > 0) {
    const updated = await transitionToTerminal(transaction, 'failed', {
      gatewayDiagnostics: { rejectedReason: issues },
    });
    return result(updated ?? transaction, 'failed', false);
  }

  // No gateway identifiers at all: this is a browser-only callback. It must not
  // move the payment to a terminal state; the result page shows the real status.
  if (!optionalText(input.tranId) && !optionalText(input.sessionKey) && !optionalText(input.valId)) {
    return result(transaction, 'ignored', false);
  }

  let evidence: GatewayEvidence;
  try {
    evidence = await fetchEvidence(input);
  } catch (error) {
    if (isTransientGatewayError(error)) {
      return result(transaction, 'retryable', true);
    }
    // The gateway rejected the lookup/validation: treat the payment as failed.
    const updated = await transitionToTerminal(transaction, 'failed', {
      gatewayDiagnostics: (error as AppError).message,
    });
    return result(updated ?? transaction, 'failed', false);
  }

  const evidenceProblems = evidenceIssues(transaction, evidence);
  if (evidenceProblems.length > 0) {
    const updated = await transitionToTerminal(transaction, 'failed', {
      gatewayDiagnostics: { rejectedReason: evidenceProblems, diagnostics: evidence.diagnostics },
    });
    return result(updated ?? transaction, 'failed', false);
  }

  if (evidence.status === 'failed' || evidence.status === 'cancelled' || evidence.status === 'expired') {
    const updated = await transitionToTerminal(transaction, evidence.status, {
      gatewayDiagnostics: evidence.diagnostics,
    });
    if (!updated) {
      // Not allowed from the current state (e.g. an expiry during manual
      // review): keep the payment under review rather than guessing.
      return result(transaction, 'review_required', false);
    }
    return result(updated, evidence.status, false);
  }

  if (evidence.status === 'pending' || evidence.status === 'unknown') {
    // Not a terminal result; leave the transaction for the next notification.
    return result(transaction, 'pending', false);
  }

  const gatewayRisk = evidence.riskLevel ?? input.riskLevel ?? 0;
  const effectiveRisk = Math.max(transaction.riskLevel, gatewayRisk);

  // Valid evidence. Risk 1 never auto-pays.
  if (effectiveRisk === 1) {
    if (transaction.status === 'review_required') {
      return result(transaction, 'review_required', false);
    }
    const updated = await transitionToTerminal(transaction, 'review_required', {
      riskLevel: 1,
      reviewStatus: 'pending',
      gatewayDiagnostics: evidence.diagnostics,
    });
    if (!updated) return result(transaction, 'not_ready', false);
    return result(updated, 'review_required', false);
  }

  // A manual review must be approved before an auto-paid transition; a
  // pending/rejected review keeps the payment frozen.
  if (transaction.status === 'review_required') {
    if (transaction.reviewStatus !== 'approved') {
      return result(transaction, 'review_required', false);
    }
  } else if (transaction.status !== 'awaiting_payment' && transaction.status !== 'validation_pending') {
    // No session was ever established, so the gateway result cannot belong to
    // a payable flow; leave it for the initiating flow/retry.
    return result(transaction, 'not_ready', false);
  }

  const valId = evidence.valId || transaction.gatewayValidationId || optionalText(input.valId);
  const bankReference =
    evidence.bankTransactionReference ||
    transaction.bankTransactionReference ||
    optionalText(input.bankTransactionReference);

  // A paid transition requires both a validation id and a bank reference.
  if (!valId || !bankReference) {
    return result(transaction, 'retryable', true);
  }

  const patch: PaymentTransitionPatch = {
    gatewayValidationId: valId,
    bankTransactionReference: bankReference,
    validatedAt: new Date(),
    gatewayDiagnostics: evidence.diagnostics,
  };
  if (transaction.riskLevel === 0 && effectiveRisk === 0) patch.riskLevel = 0;
  if (transaction.status !== 'review_required') patch.reviewStatus = 'none';

  // The state machine requires validation_pending before paid. Move the
  // transaction through that step when it is still awaiting_payment (the
  // evidence was already fetched above), then pay it.
  let current = transaction;
  if (current.status === 'awaiting_payment') {
    current = await transitionPaymentTransaction({ id: String(transaction._id), to: 'validation_pending' });
  }

  const paid = await transitionPaymentTransaction({ id: String(transaction._id), to: 'paid', patch });
  const appointmentConfirmed = await confirmAppointmentForPaidTransaction(paid, input.requestId);

  return result(paid, 'paid', false, appointmentConfirmed);
}