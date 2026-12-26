import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { createBill } from '@/server/modules/billing/bill.service';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { createBillSchema } from '@/server/modules/billing/bill.validation';

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(createBillSchema, await readJsonBody(request));
  if (input.appointmentId !== params.id) {
    const { AppError } = require('@/server/errors/app-error');
    throw new AppError(422, 'VALIDATION_ERROR', 'appointmentId must match the route.');
  }
  const result = await createBill(auth, input, requestId);
  return successResponse(201, result, requestId);
});
