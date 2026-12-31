import { AppError } from '../../errors/app-error';
import { PaymentTransaction } from './payment-transaction.model';
import {
  processPaymentNotification,
  type PaymentProcessingResult,
  type PaymentProcessingSource,
} from './payment-processing.service';
import { parseAmountToMinor } from './sslcommerz-order-client';

/**
 * Browser callback payload parsing (success/fail/cancel redirects and POSTs).
 *
 * These callbacks are untrusted: they are only used to locate a transaction and
 * to trigger the same server-side gateway verification as the IPN. A callback
 * without a validation id or transaction/session identifier cannot move the
 * payment to a terminal state.
 */

export interface CallbackPayload {
  tranId?: string;
  sessionKey?: string;
  valId?: string;
  bankTransactionReference?: string;
  amountMinor?: number | null;
  currency?: string | null;
  riskLevel?: number | null;
}

function optionalText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function parseRiskLevel(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 1;
  if (numeric === 0) return 0;
  if (numeric === 1) return 1;
  // Unknown risk values are treated as review-worthy rather than trusted.
  return 1;
}

function payloadFromRecord(record: Record<string, unknown>): CallbackPayload {
  const amountRaw = record.amount;
  let amountMinor: number | null = null;
  if (amountRaw !== undefined && amountRaw !== null && amountRaw !== '') {
    try {
      amountMinor = parseAmountToMinor(amountRaw as string | number);
    } catch {
      // A malformed amount cannot be trusted; ignore it and rely on the gateway
      // lookup, which re-reads the authoritative amount.
      amountMinor = null;
    }
  }

  return {
    tranId: optionalText(record.tran_id),
    sessionKey: optionalText(record.sessionkey ?? record.session_key),
    valId: optionalText(record.val_id),
    bankTransactionReference: optionalText(record.bank_tran_id ?? record.bankTransactionReference),
    amountMinor,
    currency: optionalText(record.currency),
    riskLevel: parseRiskLevel(record.risk_level),
  };
}

export function payloadFromForm(form: FormData): CallbackPayload {
  return payloadFromRecord(Object.fromEntries(form.entries()));
}

export async function readCallbackPayload(request: Request): Promise<CallbackPayload> {
  const contentType = request.headers.get('content-type') ?? '';
  const isForm =
    contentType.includes('application/x-www-form-urlencoded') || contentType.includes('multipart/form-data');

  if (request.method === 'POST') {
    if (isForm) return payloadFromForm(await request.formData());
    const text = await request.text();
    if (!text) return {};
    try {
      return payloadFromRecord(JSON.parse(text) as Record<string, unknown>);
    } catch {
      throw new AppError(400, 'VALIDATION_ERROR', 'The callback body is not valid JSON.');
    }
  }

  return payloadFromRecord(Object.fromEntries(new URL(request.url).searchParams.entries()));
}

export function callbackRedirect(
  result: PaymentProcessingResult,
  appointmentId?: string | null,
): Response {
  const reference = result.merchantTransactionId
    ? `?reference=${encodeURIComponent(result.merchantTransactionId)}`
    : '';

  // A gateway-verified payment gets the dedicated confirmation page. Every other
  // outcome returns the patient to the appointment receipt view (or the full
  // payment status page when no appointment is linked).
  if (result.status === 'paid') {
    return new Response(null, { status: 303, headers: { location: `/payment/success${reference}` } });
  }

  const location = appointmentId
    ? `/patient/appointments/${appointmentId}`
    : `/payment/result${reference}`;
  return new Response(null, { status: 303, headers: { location } });
}

export async function handleCallbackRequest(
  request: Request,
  source: PaymentProcessingSource,
  requestId: string,
): Promise<Response> {
  const payload = await readCallbackPayload(request);
  const result = await processPaymentNotification({ ...payload, source, requestId });

  let appointmentId: string | null = null;
  if (result.transactionId) {
    const transaction = await PaymentTransaction.findById(result.transactionId)
      .select('appointmentId')
      .lean();
    appointmentId = transaction?.appointmentId ? String(transaction.appointmentId) : null;
  }

  return callbackRedirect(result, appointmentId);
}