import mongoose from 'mongoose';
import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { updateSchedule } from '@/server/modules/schedules/schedule.service';
import { updateScheduleSchema } from '@/server/modules/schedules/schedule.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

function requireValidScheduleId(id: string | undefined): string {
  if (!id || !mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid schedule identifier.');
  return id;
}

/**
 * PATCH /api/v1/schedules/:id — Admin may update any schedule; a Doctor only
 * schedules of their own profile (ownership re-checked server-side against
 * the session identity). Patients and Receptionists get 403.
 */
export const PATCH = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin', 'doctor');
  const id = requireValidScheduleId(params.id);
  const input = parseBody(updateScheduleSchema, await readJsonBody(request));
  const schedule = await updateSchedule(id, input, auth, requestId);
  return successResponse(200, { schedule }, requestId);
});
