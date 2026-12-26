import { AppError } from '@/server/errors/app-error';
import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { createInvitedUser, listUsers } from '@/server/modules/users/user.service';
import { inviteSchema } from '@/server/modules/users/user.validation';
import { accountStatuses, roles, type AccountStatus, type Role } from '@/server/modules/users/user.model';
import { parseBody, readJsonBody } from '@/server/validation/validate';

/**
 * GET  /api/v1/users — Admin only; paginated staff list with search, role and
 *                         status filters.
 * POST /api/v1/users — Admin only; invites a Doctor or Receptionist.
 */
export const GET = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  authorize(await authenticate(request), 'admin');
  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 20));
  const searchParam = url.searchParams.get('search');
  const roleParam = url.searchParams.get('role');
  const statusParam = url.searchParams.get('status');
  if (roleParam && !(roles as readonly string[]).includes(roleParam)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid role filter.');
  if (statusParam && !(accountStatuses as readonly string[]).includes(statusParam)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status filter.');
  const result = await listUsers({
    search: searchParam && searchParam.trim() ? searchParam.trim() : undefined,
    role: (roleParam as Role | undefined) ?? undefined,
    status: (statusParam as AccountStatus | undefined) ?? undefined,
    page,
    limit,
  });
  return successResponse(200, result, requestId);
});

export const POST = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin');
  const input = parseBody(inviteSchema, await readJsonBody(request));
  const result = await createInvitedUser(input, auth.userId, requestId);
  return successResponse(201, result, requestId);
});
