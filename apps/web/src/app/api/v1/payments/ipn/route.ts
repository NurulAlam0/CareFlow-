import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { parseBody } from '@/server/validation/validate';
import { processPaymentNotification } from '@/server/modules/payments/payment-processing.service';
import { parseAmountToMinor } from '@/server/modules/payments/sslcommerz-order-client';
import { z } from 'zod';

/**
 * SSLCommerz Instant Payment Notification (IPN) endpoint.
 *
 * Public and unauthenticated by design (the gateway calls it server-to-server).
 * The body is form-urlencoded. No Origin check is required for non-browser
 * clients, and the handler never trusts the notification alone: every success
 * is re-verified server-side with the Order Validation API (or a transaction
 * query) before the payment moves to `paid`.
 */

const ipnSchema = z
  .object({
    tran_id: z.string().trim().min(1).max(120).optional(),
    val_id: z.string().trim().min(1).max(120).optional(),
    sessionkey: z.string().trim().min(1).max(200).optional(),
    bank_tran_id: z.string().trim().min(1).max(120).optional(),
    status: z.string().trim().min(1).max(40).optional(),
    amount: z.string().trim().min(1).max(32).optional(),
    currency: z.string().trim().min(1).max(10).optional(),
    risk_level: z.union([z.string(), z.number()]).optional(),
  })
  .refine((value) => Boolean(value.tran_id || value.val_id || value.sessionkey), {
    message: 'At least one transaction identifier is required.',
  });

export const POST = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();

  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.includes('application/x-www-form-urlencoded') && !contentType.includes('multipart/form-data')) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'The IPN endpoint expects a form-urlencoded payload.');
  }

  const form = await request.formData();
  const parsed = parseBody(ipnSchema, Object.fromEntries(form.entries()) as Record<string, string>);

  let amountMinor: number | null = null;
  if (parsed.amount !== undefined) {
    try {
      amountMinor = parseAmountToMinor(parsed.amount);
    } catch {
      throw new AppError(422, 'VALIDATION_ERROR', 'The IPN amount is malformed.');
    }
  }

  const riskLevel = parsed.risk_level === undefined ? null : Number(parsed.risk_level);

  const result = await processPaymentNotification({
    source: 'ipn',
    tranId: parsed.tran_id,
    sessionKey: parsed.sessionkey,
    valId: parsed.val_id,
    bankTransactionReference: parsed.bank_tran_id,
    amountMinor,
    currency: parsed.currency,
    riskLevel: Number.isInteger(riskLevel) && (riskLevel === 0 || riskLevel === 1) ? riskLevel : null,
    requestId,
  });

  const processed = [
    'paid',
    'duplicate',
    'failed',
    'cancelled',
    'expired',
    'review_required',
  ].includes(result.outcome);

  return successResponse(result.retryable ? 503 : 200, {
    processed,
    outcome: result.outcome,
    status: result.status,
  }, requestId);
}, { skipOriginCheck: true });