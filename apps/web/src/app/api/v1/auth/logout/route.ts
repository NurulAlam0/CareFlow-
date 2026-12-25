import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { clearRefreshCookie, readRefreshCookie } from '@/server/modules/auth/auth-cookies';
import { revokeRefreshToken } from '@/server/modules/auth/auth.service';

/** POST /api/v1/auth/logout — revokes the stored session and clears the cookie. */
export const POST = routeHandler(async ({ requestId }) => {
  await connectDatabase();
  const rawToken = await readRefreshCookie();
  await revokeRefreshToken(rawToken);
  await clearRefreshCookie();
  return successResponse(200, { message: 'Signed out successfully.' }, requestId);
});
