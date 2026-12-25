import { connectDatabase } from '@/server/config/db';
import { authenticate } from '@/server/auth/authenticate';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { getCurrentUser } from '@/server/modules/auth/auth.service';

/** GET /api/v1/auth/me — current authenticated user, re-loaded from MongoDB. */
export const GET = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const user = await getCurrentUser(auth.userId);
  return successResponse(200, { user }, requestId);
});
