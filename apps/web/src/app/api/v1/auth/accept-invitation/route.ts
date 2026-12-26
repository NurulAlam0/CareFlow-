import { clientKey, enforceRateLimit } from '@/server/security/rate-limit';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { acceptInvitation } from '@/server/modules/users/user.service';
import { acceptInvitationSchema } from '@/server/modules/users/user.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

/**
 * POST /api/v1/auth/accept-invitation — redeem a single-use invitation token.
 * The account becomes active and receives the submitted password.
 */
export const POST = routeHandler(async ({ request, requestId }) => {
  enforceRateLimit(clientKey(request));
  const input = parseBody(acceptInvitationSchema, await readJsonBody(request));
  await connectDatabase();
  const result = await acceptInvitation(input, requestId);
  return successResponse(200, { user: result.user }, requestId);
});
