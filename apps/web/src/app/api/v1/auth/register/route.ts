import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { setRefreshCookie } from '@/server/modules/auth/auth-cookies';
import { registerPatient } from '@/server/modules/auth/auth.service';
import { registerSchema } from '@/server/modules/auth/auth.validation';
import { clientKey, enforceRateLimit } from '@/server/security/rate-limit';
import { successResponse } from '@/server/http/response';
import { parseBody, readJsonBody } from '@/server/validation/validate';

/** POST /api/v1/auth/register — public patient registration (server assigns the role). */
export const POST = routeHandler(async ({ request, requestId }) => {
  enforceRateLimit(clientKey(request));
  const input = parseBody(registerSchema, await readJsonBody(request));
  await connectDatabase();
  const result = await registerPatient(input, request.headers.get('user-agent') ?? undefined);
  await setRefreshCookie(result.refreshToken);
  return successResponse(201, { user: result.user, accessToken: result.accessToken }, requestId);
});
