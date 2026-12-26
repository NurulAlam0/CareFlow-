import mongoose from 'mongoose';
import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { deleteBlockedTime, updateBlockedTime } from '@/server/modules/schedules/blocked-time.service';
import { updateBlockedTimeSchema } from '@/server/modules/schedules/blocked-time.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

function requireValidId(id: string | undefined): string {
  if (!id || !mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid blocked-period identifier.');
  return id;
}

/**
 * PATCH /api/v1/blocked-times/:id — Admin any; a Doctor only their own
 * exception (ownership re-checked server-side from the session identity).
 * DELETE /api/v1/blocked-times/:id — same writers; removal is audited with a
 * copy of the deleted period. Patients/Receptionists: 403.
 */
export const PATCH = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin', 'doctor');
  const id = requireValidId(params.id);
  const input = parseBody(updateBlockedTimeSchema, await readJsonBody(request));
  const blockedTime = await updateBlockedTime(id, input, auth, requestId);
  return successResponse(200, { blockedTime }, requestId);
});

export const DELETE = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin', 'doctor');
  const id = requireValidId(params.id);
  const result = await deleteBlockedTime(id, auth, requestId);
  return successResponse(200, result, requestId);
});
