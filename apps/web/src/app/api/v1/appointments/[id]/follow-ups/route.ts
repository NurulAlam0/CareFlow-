import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { createFollowUp, listFollowUps } from '@/server/modules/follow-ups/follow-up.service';
import { createFollowUpSchema } from '@/server/modules/follow-ups/follow-up.validation';

/**
 * Follow-up plan for one appointment (Prompt 34F).
 * GET  — read the recommendations, linked booking status and permissions.
 * POST — recommend a follow-up (assigned doctor only).
 */
export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const result = await listFollowUps(auth, params.id);
  return successResponse(200, result, requestId);
});

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(createFollowUpSchema, await readJsonBody(request));
  const result = await createFollowUp(auth, params.id, input, requestId);
  return successResponse(201, result, requestId);
});
