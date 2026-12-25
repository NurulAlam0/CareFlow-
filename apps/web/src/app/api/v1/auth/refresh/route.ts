import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { readRefreshCookie, setRefreshCookie } from '@/server/modules/auth/auth-cookies';
import { rotateRefreshToken } from '@/server/modules/auth/auth.service';
import { clientKey, enforceRateLimit } from '@/server/security/rate-limit';

/** POST /api/v1/auth/refresh — rotates the refresh token and issues a new access token. */
export const POST = routeHandler(async ({ request, requestId }) => {
  enforceRateLimit(clientKey(request));
  await connectDatabase();
  const rawToken = await readRefreshCookie();
  const result = await rotateRefreshToken(rawToken, request.headers.get('user-agent') ?? undefined);
  await setRefreshCookie(result.refreshToken);
  return successResponse(200, { user: result.user, accessToken: result.accessToken }, requestId);
});
