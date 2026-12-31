import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import { AppError } from '../../errors/app-error';
import { env } from '../../config/env';
import { Appointment } from '../appointments/appointment.model';
import { PatientProfile } from '../patients/patient-profile.model';
import { User } from '../users/user.model';
import { PaymentTransaction, type PaymentTransactionRecord } from './payment-transaction.model';
import {
  initiateSandboxSession,
  type InitiateSessionRequest,
  SslCommerzGatewayError,
  sandboxGatewayRejectionMessage,
  formatAmountMinor,
  validateAmountConstraints,
} from './sslcommerz-client';
import {
  ACTIVE_PAYMENT_STATUSES,
  evaluatePaymentTransition,
  isPaymentStatus,
  isTerminalPaymentStatus,
  type PaymentStatus,
  type ReviewStatus,
} from './payment-state';
import { sanitizeGatewayDiagnostics } from './payment-sanitizer';

export type PaymentActor = {
  userId: string;
  role: 'admin' | 'doctor' | 'receptionist' | 'patient';
  status?: string;
};

export interface CreatePaymentTransactionInput {
  /** Trusted server-side actor. Never read amount, currency, or status from the request. */
  auth: PaymentActor;
  appointmentId: string;
  /** Optional client-generated retry key. When present it is unique per payload. */
  idempotencyKey?: string;
  /** Server-assessed risk (0 normal, 1 review). Never take this from a request body. */
  riskLevel?: number;
  /** Sanitised provider diagnostics, if the caller already has them. */
  gatewayDiagnostics?: unknown;
}

export interface PaymentTransitionPatch {
  gatewaySessionKey?: string | null;
  gatewayPageURL?: string | null;
  gatewayValidationId?: string | null;
  bankTransactionReference?: string | null;
  validatedAt?: Date | null;
  riskLevel?: number;
  reviewStatus?: ReviewStatus;
  gatewayDiagnostics?: unknown;
}

export interface TransitionPaymentTransactionInput {
  id: string;
  to: PaymentStatus;
  patch?: PaymentTransitionPatch;
}

export type PaymentReviewDecision = Exclude<ReviewStatus, 'none'>;

interface PayableAppointment {
  appointmentId: string;
  patientId: string;
  amountMinor: number;
  currency: 'BDT';
}

const ACTIVE_STATUSES = ACTIVE_PAYMENT_STATUSES as readonly PaymentStatus[];
const FORBIDDEN_PATCH_KEYS = new Set([
  '_id',
  'status',
  'amountMinor',
  'currency',
  'appointmentId',
  'patientId',
  'merchantTransactionId',
  'createdAt',
  'updatedAt',
]);

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 11000;
}

function duplicateKeyPattern(error: unknown): Record<string, unknown> {
  const candidate = error as { keyPattern?: Record<string, unknown> };
  return candidate.keyPattern ?? {};
}

function requireObjectId(value: string, field: string): string {
  if (!mongoose.isValidObjectId(value)) {
    throw new AppError(400, 'VALIDATION_ERROR', `${field} is not a valid identifier.`);
  }
  return value;
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function generateMerchantTransactionId(): string {
  return `CF-${Date.now()}-${randomUUID()}`;
}

async function loadPayableAppointment(appointmentId: string): Promise<PayableAppointment> {
  requireObjectId(appointmentId, 'appointmentId');

  const appointment = await Appointment.findById(appointmentId)
    .select('patientId consultationFeeMinor currency status isActiveBooking')
    .lean();

  if (!appointment) {
    throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
  }
  if (!['BOOKED', 'CONFIRMED'].includes(appointment.status) || !appointment.isActiveBooking) {
    throw new AppError(422, 'APPOINTMENT_NOT_PAYABLE', 'Only booked or confirmed appointments can be paid.');
  }

  const amountMinor = appointment.consultationFeeMinor;
  if (typeof amountMinor !== 'number' || !Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new AppError(422, 'PAYMENT_AMOUNT_INVALID', 'The appointment has no payable consultation fee.');
  }

  const currency = appointment.currency ?? 'BDT';
  if (currency !== 'BDT') {
    throw new AppError(422, 'PAYMENT_CURRENCY_UNSUPPORTED', 'Only BDT payments are supported.');
  }

  return {
    appointmentId: String(appointment._id),
    patientId: String(appointment.patientId),
    amountMinor,
    currency,
  };
}

async function resolvePaymentPatient(auth: PaymentActor, patientId: string) {
  if (auth.role === 'doctor') {
    throw new AppError(403, 'PAYMENT_FORBIDDEN_ROLE', 'Doctors cannot create payment transactions.');
  }
  if (auth.status !== undefined && auth.status !== 'active') {
    throw new AppError(403, 'PAYMENT_ACCOUNT_INACTIVE', 'Your account is not active.');
  }

  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
    if (!profile) {
      throw new AppError(404, 'PAYMENT_PATIENT_PROFILE_NOT_FOUND', 'Your patient profile was not found.');
    }
    if (String(profile._id) !== patientId) {
      throw new AppError(403, 'PAYMENT_PATIENT_MISMATCH', 'You can only pay for your own appointment.');
    }
    return profile;
  }

  const profile = await PatientProfile.findById(patientId).lean();
  if (!profile) {
    throw new AppError(404, 'PAYMENT_PATIENT_NOT_FOUND', 'The patient was not found.');
  }
  return profile;
}

function assertSameIdempotency(
  existing: PaymentTransactionRecord,
  input: PayableAppointment & { idempotencyKey: string },
): PaymentTransactionRecord {
  if (
    String(existing.appointmentId) !== input.appointmentId ||
    String(existing.patientId) !== input.patientId ||
    existing.amountMinor !== input.amountMinor ||
    existing.currency !== input.currency ||
    existing.provider !== 'sslcommerz'
  ) {
    throw new AppError(409, 'PAYMENT_IDEMPOTENCY_CONFLICT', 'This idempotency key was already used for a different payment.');
  }
  return existing;
}

async function findActiveTransaction(
  appointmentId: string,
  patientId: string,
  amountMinor: number,
  currency: 'BDT',
) {
  return PaymentTransaction.findOne({
    appointmentId,
    patientId,
    amountMinor,
    currency,
    status: { $in: ACTIVE_STATUSES },
  })
    .sort({ createdAt: -1 })
    .lean();
}

function buildTransitionPatch(patch: PaymentTransitionPatch = {}): PaymentTransitionPatch {
  for (const key of Object.keys(patch)) {
    if (FORBIDDEN_PATCH_KEYS.has(key)) {
      throw new AppError(422, 'PAYMENT_IMMUTABLE_FIELD', 'Amount, currency, references, status, and timestamps are immutable.');
    }
  }

  const next: PaymentTransitionPatch = {};
  if (patch.gatewaySessionKey !== undefined) next.gatewaySessionKey = patch.gatewaySessionKey;
  if (patch.gatewayPageURL !== undefined) next.gatewayPageURL = patch.gatewayPageURL;
  if (patch.gatewayValidationId !== undefined) next.gatewayValidationId = patch.gatewayValidationId;
  if (patch.bankTransactionReference !== undefined) next.bankTransactionReference = patch.bankTransactionReference;
  if (patch.validatedAt !== undefined) next.validatedAt = patch.validatedAt;
  if (patch.riskLevel !== undefined) next.riskLevel = patch.riskLevel;
  if (patch.reviewStatus !== undefined) next.reviewStatus = patch.reviewStatus;
  if (patch.gatewayDiagnostics !== undefined) {
    next.gatewayDiagnostics = sanitizeGatewayDiagnostics(patch.gatewayDiagnostics);
  }
  return next;
}

export async function createPaymentTransaction(
  input: CreatePaymentTransactionInput,
): Promise<PaymentTransactionRecord> {
  const { auth, appointmentId, idempotencyKey, riskLevel = 0, gatewayDiagnostics } = input;

  requireObjectId(appointmentId, 'appointmentId');
  if (idempotencyKey !== undefined) {
    if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0 || idempotencyKey.length > 200) {
      throw new AppError(422, 'VALIDATION_ERROR', 'idempotencyKey must be a non-empty string of at most 200 characters.');
    }
  }
  if (!Number.isInteger(riskLevel) || (riskLevel !== 0 && riskLevel !== 1)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'riskLevel must be 0 or 1.');
  }

  const payable = await loadPayableAppointment(appointmentId);
  await resolvePaymentPatient(auth, payable.patientId);

  if (idempotencyKey) {
    const existing = await PaymentTransaction.findOne({ idempotencyKey }).lean();
    if (existing) {
      return assertSameIdempotency(existing as unknown as PaymentTransactionRecord, { ...payable, idempotencyKey });
    }
  }

  const active = await findActiveTransaction(
    payable.appointmentId,
    payable.patientId,
    payable.amountMinor,
    payable.currency,
  );
  if (active) {
    return active as unknown as PaymentTransactionRecord;
  }

  const alreadyPaid = await PaymentTransaction.findOne({
    appointmentId: payable.appointmentId,
    patientId: payable.patientId,
    status: 'paid',
  }).lean();
  if (alreadyPaid) {
    throw new AppError(409, 'APPOINTMENT_ALREADY_PAID', 'This appointment has already been paid.');
  }

  const base = {
    appointmentId: new mongoose.Types.ObjectId(payable.appointmentId),
    patientId: new mongoose.Types.ObjectId(payable.patientId),
    provider: 'sslcommerz' as const,
    amountMinor: payable.amountMinor,
    currency: 'BDT' as const,
    status: (riskLevel === 1 ? 'review_required' : 'created') as PaymentStatus,
    riskLevel,
    reviewStatus: (riskLevel === 1 ? 'pending' : 'none') as ReviewStatus,
    gatewayDiagnostics: sanitizeGatewayDiagnostics(gatewayDiagnostics),
  };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const created = await PaymentTransaction.create({
        ...base,
        merchantTransactionId: generateMerchantTransactionId(),
        ...(idempotencyKey ? { idempotencyKey } : {}),
      });
      return created.toObject() as unknown as PaymentTransactionRecord;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;

      const pattern = duplicateKeyPattern(error);
      if (idempotencyKey && Object.prototype.hasOwnProperty.call(pattern, 'idempotencyKey')) {
        const existing = await PaymentTransaction.findOne({ idempotencyKey }).lean();
        if (existing) {
          return assertSameIdempotency(existing as unknown as PaymentTransactionRecord, {
            ...payable,
            idempotencyKey,
          });
        }
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(pattern, 'merchantTransactionId')) continue;
      throw error;
    }
  }

  throw new AppError(500, 'PAYMENT_CONFLICT', 'Could not allocate a payment transaction. Please try again.');
}

/**
 * Atomically move a transaction along the state machine.
 *
 * The update is filtered on the exact current status, so a concurrent duplicate
 * or stale event cannot overwrite the winner. If the filter loses, the current
 * document is re-read: a matching target is idempotent, anything else is a
 * conflict. Amount/currency/references are never patchable.
 */
export async function transitionPaymentTransaction(
  input: TransitionPaymentTransactionInput,
): Promise<PaymentTransactionRecord> {
  const { id, to, patch } = input;
  requireObjectId(id, 'id');
  if (!isPaymentStatus(to)) {
    throw new AppError(422, 'PAYMENT_INVALID_STATUS', 'Unknown payment status.');
  }

  const changes = buildTransitionPatch(patch);
  const current = (await PaymentTransaction.findById(id).lean()) as unknown as PaymentTransactionRecord | null;
  if (!current) {
    throw new AppError(404, 'PAYMENT_TRANSACTION_NOT_FOUND', 'The payment transaction was not found.');
  }

  // Duplicate delivery of the same event is a no-op, including for terminal states.
  if (current.status === to) return current;
  if (isTerminalPaymentStatus(current.status)) {
    throw new AppError(409, 'PAYMENT_INVALID_TRANSITION', 'A terminal payment transaction cannot be changed.');
  }

  const now = new Date();
  const candidate = { ...current, ...changes } as PaymentTransactionRecord & PaymentTransitionPatch;
  const hasVerification =
    hasText(candidate.gatewayValidationId) &&
    hasText(candidate.bankTransactionReference) &&
    Boolean(candidate.validatedAt);

  if ((to === 'paid' || to === 'review_required') && hasVerification && !candidate.validatedAt) {
    changes.validatedAt = now;
  }

  if (to === 'paid' && candidate.riskLevel === 1) {
    if (current.status === 'validation_pending' || current.status === 'review_required') {
      // Risk 1 must remain under review; never auto-pay it.
      return transitionPaymentTransaction({ id, to: 'review_required', patch: changes });
    }
    throw new AppError(409, 'PAYMENT_RISK_REVIEW', 'A risk-level 1 payment must remain in review.');
  }

  const evaluation = evaluatePaymentTransition(current.status, to, candidate);
  if (!evaluation.allowed) {
    if (evaluation.reason === 'UNVERIFIED') {
      throw new AppError(422, 'PAYMENT_VERIFICATION_REQUIRED', 'A paid payment requires verified gateway validation.');
    }
    if (evaluation.reason === 'RISK_REVIEW') {
      throw new AppError(409, 'PAYMENT_RISK_REVIEW', 'Risk-level 1 payments require manual review.');
    }
    if (evaluation.reason === 'REVIEW_REQUIRED') {
      throw new AppError(409, 'PAYMENT_REVIEW_REQUIRED', 'This payment requires an approved review before it can be paid.');
    }
    throw new AppError(409, 'PAYMENT_INVALID_TRANSITION', 'The payment status cannot be changed from its current state.');
  }

  const set: Record<string, unknown> = { status: to, ...changes };
  if (to === 'paid') set.paidAt = now;
  if (to === 'expired') set.expiredAt = now;
  if (to === 'review_required' && candidate.riskLevel === 1 && candidate.reviewStatus === 'none') {
    set.reviewStatus = 'pending';
  }

  const updated = await PaymentTransaction.findOneAndUpdate(
    { _id: current._id, status: current.status },
    { $set: set },
    { returnDocument: 'after', lean: true },
  ).lean();

  if (updated) return updated as unknown as PaymentTransactionRecord;

  // Lost the race: re-read and decide idempotently rather than overwriting.
  const raced = (await PaymentTransaction.findById(id).lean()) as unknown as PaymentTransactionRecord | null;
  if (!raced) {
    throw new AppError(404, 'PAYMENT_TRANSACTION_NOT_FOUND', 'The payment transaction was not found.');
  }
  if (raced.status === to) return raced;
  throw new AppError(409, 'PAYMENT_CONFLICT', 'The payment changed while this request was being processed. Please retry.');
}

/** Record a manual review decision on a `review_required` transaction. */
export async function recordPaymentReview(
  id: string,
  reviewStatus: PaymentReviewDecision,
): Promise<PaymentTransactionRecord> {
  requireObjectId(id, 'id');
  if (reviewStatus !== 'pending' && reviewStatus !== 'approved' && reviewStatus !== 'rejected') {
    throw new AppError(422, 'PAYMENT_INVALID_STATUS', 'Unknown review decision.');
  }

  const existing = (await PaymentTransaction.findById(id).lean()) as unknown as PaymentTransactionRecord | null;
  if (!existing) {
    throw new AppError(404, 'PAYMENT_TRANSACTION_NOT_FOUND', 'The payment transaction was not found.');
  }
  if (existing.status !== 'review_required') {
    throw new AppError(409, 'PAYMENT_INVALID_TRANSITION', 'A review decision is only available while a payment is in review.');
  }
  if (existing.reviewStatus === reviewStatus) return existing;
  if (existing.reviewStatus !== 'pending') {
    throw new AppError(409, 'PAYMENT_CONFLICT', 'The review decision has already been recorded.');
  }

  const updated = await PaymentTransaction.findOneAndUpdate(
    { _id: id, status: 'review_required', reviewStatus: 'pending' },
    { $set: { reviewStatus } },
    { returnDocument: 'after', lean: true },
  ).lean();

  if (updated) return updated as unknown as PaymentTransactionRecord;

  const raced = (await PaymentTransaction.findById(id).lean()) as unknown as PaymentTransactionRecord | null;
  if (!raced) {
    throw new AppError(404, 'PAYMENT_TRANSACTION_NOT_FOUND', 'The payment transaction was not found.');
  }
  if (raced.status === 'review_required' && raced.reviewStatus === reviewStatus) return raced;
  throw new AppError(409, 'PAYMENT_CONFLICT', 'The review state changed while this request was being processed. Please retry.');
}

/**
 * Initiate an SSLCommerz Sandbox payment session for an appointment.
 *
 * Steps:
 *  1. Create or retrieve the idempotent payment transaction (trusted fee snapshot).
 *  2. Atomically transition to `session_pending`.
 *  3. Send the Sandbox Session API request with server-side appointment/patient data.
 *  4. Validate the gateway response: status=SUCCESS, sessionkey, GatewayPageURL.
 *  5. Store session key and checkout URL; transition to `awaiting_payment`.
 *  6. Return the checkout URL to the authenticated patient.
 *
 * On gateway rejection: record sanitized diagnostics, transition to `failed`.
 * On timeout/ambiguous failure: leave as `session_pending` for safe retry.
 */
export interface InitiatePaymentSessionInput {
  auth: PaymentActor;
  appointmentId: string;
  idempotencyKey?: string;
}

export interface InitiatePaymentSessionResult {
  transaction: PaymentTransactionRecord;
  sessionKey: string;
  checkoutUrl: string;
}

const CALLBACK_PATHS = {
  success: '/api/v1/payments/callback/success',
  fail: '/api/v1/payments/callback/fail',
  cancel: '/api/v1/payments/callback/cancel',
};

/** Server-to-server Instant Payment Notification endpoint (public, unauthenticated). */
export const IPN_PATH = '/api/v1/payments/ipn';

function resolveCallbackUrl(path: string): string {
  return `${env.APP_ORIGIN}${path}`;
}

export async function initiatePaymentSession(
  input: InitiatePaymentSessionInput,
): Promise<InitiatePaymentSessionResult> {
  const { auth, appointmentId, idempotencyKey } = input;

  requireObjectId(appointmentId, 'appointmentId');

  // Step 1: Create or retrieve the idempotent payment transaction.
  const transaction = await createPaymentTransaction({
    auth,
    appointmentId,
    idempotencyKey,
  });

  // Idempotent replay: an existing awaiting_payment session returns its stored URL.
  if (
    transaction.status === 'awaiting_payment' &&
    transaction.gatewaySessionKey &&
    transaction.gatewayPageURL
  ) {
    return {
      transaction,
      sessionKey: transaction.gatewaySessionKey,
      checkoutUrl: transaction.gatewayPageURL,
    };
  }

  // Step 2: Atomically transition to session_pending.
  const pending = await transitionPaymentTransaction({
    id: String(transaction._id),
    to: 'session_pending',
  });

  // Step 3: Load patient profile and user for gateway request fields.
  const patientProfile = await PatientProfile.findById(pending.patientId).lean();
  if (!patientProfile) {
    throw new AppError(404, 'PAYMENT_PATIENT_NOT_FOUND', 'The patient profile was not found.');
  }

  const user = await User.findById(patientProfile.userId).select('fullName email phone').lean();
  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'The user account was not found.');
  }

  // Normalise and validate mandatory patient contact/address information required by the gateway.
  const fullName = user.fullName?.trim() ?? '';
  const email = user.email?.trim() ?? '';
  const addressLine1 = patientProfile.address?.line1?.trim() ?? '';
  const city = patientProfile.address?.city?.trim() ?? '';
  const postalCode = patientProfile.address?.postalCode?.trim() ?? '';
  const phone = (user.phone ?? patientProfile.emergencyContact?.phone ?? '').trim();

  const missing: string[] = [];
  if (!fullName) missing.push('full name');
  if (!email) missing.push('email address');
  if (!addressLine1) missing.push('address line 1');
  if (!city) missing.push('city');
  if (!postalCode) missing.push('postal code');
  if (!phone) missing.push('phone number');

  if (missing.length > 0) {
    throw new AppError(
      422,
      'PAYMENT_PATIENT_PROFILE_INCOMPLETE',
      `Please complete your profile before paying: ${missing.join(', ')}.`,
    );
  }

  // Step 4: Build gateway request from trusted server-side data only.
  validateAmountConstraints(pending.amountMinor);

  const requestParams: InitiateSessionRequest = {
    store_id: '',
    store_passwd: '',
    total_amount: formatAmountMinor(pending.amountMinor),
    currency: 'BDT',
    tran_id: pending.merchantTransactionId,
    success_url: resolveCallbackUrl(CALLBACK_PATHS.success),
    fail_url: resolveCallbackUrl(CALLBACK_PATHS.fail),
    cancel_url: resolveCallbackUrl(CALLBACK_PATHS.cancel),
    ipn_url: resolveCallbackUrl(IPN_PATH),
    cus_name: fullName,
    cus_email: email,
    cus_add1: addressLine1,
    cus_city: city,
    cus_postcode: postalCode,
    cus_country: 'Bangladesh',
    cus_phone: phone,
    shipping_method: 'NO',
    product_name: 'Doctor Consultation Fee',
    product_category: 'healthcare',
    product_profile: 'non-physical-goods',
  };

  // Step 5: Send Sandbox Session API request.
  let result: { sessionKey: string; gatewayPageURL: URL };
  try {
    result = await initiateSandboxSession(requestParams);
  } catch (error) {
    if (error instanceof SslCommerzGatewayError) {
      // Gateway rejection: record sanitized diagnostic, transition to failed.
      await transitionPaymentTransaction({
        id: String(pending._id),
        to: 'failed',
        patch: {
          gatewayDiagnostics: error.diagnostics,
        },
      });
      throw new AppError(
        422,
        'GATEWAY_REJECTED',
        sandboxGatewayRejectionMessage(error.diagnostics),
      );
    }
    // Timeout or ambiguous network failure: leave as session_pending for safe retry.
    throw error;
  }

  // Step 6: Store session key and metadata, transition to awaiting_payment.
  const updated = await transitionPaymentTransaction({
    id: String(pending._id),
    to: 'awaiting_payment',
    patch: {
      gatewaySessionKey: result.sessionKey,
      gatewayPageURL: result.gatewayPageURL.toString(),
    },
  });

  return {
    transaction: updated,
    sessionKey: result.sessionKey,
    checkoutUrl: result.gatewayPageURL.toString(),
  };
}

/** Compatibility wrapper for callers that already use the positional signature. */
export async function transitionPayment(
  id: string,
  to: PaymentStatus,
  patch?: PaymentTransitionPatch,
): Promise<PaymentTransactionRecord> {
  return transitionPaymentTransaction({ id, to, patch });
}