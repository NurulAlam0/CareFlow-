import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { setRefreshCookie } from '@/server/modules/auth/auth-cookies';
import { login } from '@/server/modules/auth/auth.service';
import { loginSchema } from '@/server/modules/auth/auth.validation';
import { clientKey, enforceRateLimit } from '@/server/security/rate-limit';
import { parseBody, readJsonBody } from '@/server/validation/validate';

/** POST /api/v1/auth/login */
export const POST = routeHandler(async ({ request, requestId }) => {
  enforceRateLimit(clientKey(request));
  const input = parseBody(loginSchema, await readJsonBody(request));
  await connectDatabase();
  const result = await login(input, request.headers.get('user-agent') ?? undefined);
  await setRefreshCookie(result.refreshToken);
  return successResponse(200, { user: result.user, accessToken: result.accessToken }, requestId);
});
