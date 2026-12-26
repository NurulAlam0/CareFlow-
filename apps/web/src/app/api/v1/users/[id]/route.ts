import mongoose from 'mongoose';
import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { getUserById, setUserStatus } from '@/server/modules/users/user.service';
import { updateUserStatusSchema } from '@/server/modules/users/user.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

function requireValidUserId(id: string | undefined): string {
  if (!id || !mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid user identifier.');
  return id;
}

/** GET  /api/v1/users/:id — Admin only; safe user details (no password hash). */
export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  authorize(await authenticate(request), 'admin');
  const id = requireValidUserId(params.id);
  const user = await getUserById(id);
  return successResponse(200, { user }, requestId);
});

/** PATCH /api/v1/users/:id — Admin only; suspend/reactivate (status transitions only). */
export const PATCH = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin');
  const id = requireValidUserId(params.id);
  const input = parseBody(updateUserStatusSchema, await readJsonBody(request));
  const user = await setUserStatus(id, input, auth.userId, requestId);
  return successResponse(200, { user }, requestId);
});
