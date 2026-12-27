import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { getMyQueue } from '@/server/modules/queue/queue.service';

/**
 * GET /api/v1/queue/me — the signed-in patient's own queue status for today.
 * The identity always comes from the session; any non-patient caller receives
 * 403 from the service. Static segment wins over `/queue/[id]`.
 */
export const GET = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const result = await getMyQueue(auth);
  return successResponse(200, result, requestId);
});
