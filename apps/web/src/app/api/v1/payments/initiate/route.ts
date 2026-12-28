import { authenticate } from '@/server/auth/authenticate';
import { AppError } from '@/server/errors/app-error';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { initiatePaymentSession } from '@/server/modules/payments/payment.service';
import { z } from 'zod';
import mongoose from 'mongoose';

const initiatePaymentSchema = z.object({
  appointmentId: z.string().trim().refine((v) => mongoose.isValidObjectId(v), 'Not a valid identifier.'),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
});

export type InitiatePaymentInput = z.infer<typeof initiatePaymentSchema>;

export const POST = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  if (auth.role !== 'patient') {
    throw new AppError(403, 'PAYMENT_FORBIDDEN_ROLE', 'Only patients can initiate payment sessions.');
  }
  const input = parseBody(initiatePaymentSchema, await readJsonBody(request));
  const result = await initiatePaymentSession({
    auth,
    appointmentId: input.appointmentId,
    idempotencyKey: input.idempotencyKey,
  });
  return successResponse(200, {
    transactionId: String(result.transaction._id),
    status: result.transaction.status,
    sessionKey: result.sessionKey,
    checkoutUrl: result.checkoutUrl,
  }, requestId);
});
