import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { bookFollowUp } from '@/server/modules/follow-ups/follow-up.service';
import { bookFollowUpSchema } from '@/server/modules/follow-ups/follow-up.validation';

/**
 * POST /api/v1/follow-ups/:id/book — the owning patient books the follow-up
 * through the existing appointment booking workflow (Prompt 34F). The route
 * only authenticates and validates; identity, ownership, the one-time booking
 * claim and every slot protection live in the service / `bookAppointment`.
 */
export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(bookFollowUpSchema, await readJsonBody(request));
  const result = await bookFollowUp(auth, params.id, input, requestId);
  return successResponse(201, result, requestId);
});
