import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { checkIn } from '@/server/modules/queue/queue.service';

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const result = await checkIn(auth, params.id, requestId);
  return successResponse(200, result, requestId);
});
