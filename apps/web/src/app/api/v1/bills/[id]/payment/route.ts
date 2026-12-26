import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { recordPayment } from '@/server/modules/billing/bill.service';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { paymentSchema } from '@/server/modules/billing/bill.validation';

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(paymentSchema, await readJsonBody(request));
  const result = await recordPayment(auth, params.id, input, requestId);
  return successResponse(200, result, requestId);
});
