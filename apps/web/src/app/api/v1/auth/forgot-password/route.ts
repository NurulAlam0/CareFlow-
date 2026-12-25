import { AppError } from '@/server/errors/app-error';
import { routeHandler } from '@/server/http/route-handler';
import { clientKey, enforceRateLimit } from '@/server/security/rate-limit';

/**
 * POST /api/v1/auth/forgot-password
 *
 * Explicitly NOT implemented: the Express starter returned 501
 * PASSWORD_RESET_NOT_CONFIGURED and this port keeps that contract honest instead of
 * faking a successful reset flow. A real token/delivery workflow is future work.
 */
export const POST = routeHandler(async ({ request }) => {
  enforceRateLimit(clientKey(request));
  throw new AppError(
    501,
    'PASSWORD_RESET_NOT_CONFIGURED',
    'Password reset delivery is not configured yet. Please contact the system administrator.',
  );
});
