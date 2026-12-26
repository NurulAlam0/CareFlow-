import mongoose from 'mongoose';
import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { createSchedule, listSchedules } from '@/server/modules/schedules/schedule.service';
import { createScheduleSchema } from '@/server/modules/schedules/schedule.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

function requireValidDoctorId(id: string | undefined): string {
  if (!id || !mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid doctor identifier.');
  return id;
}

/**
 * GET  /api/v1/doctors/:id/schedules — read by the same visibility policy as
 *                        the doctor profile (Admin sees everything; others see
 *                        only active schedules of available doctors).
 * POST /api/v1/doctors/:id/schedules — Admin may schedule any doctor; a
 *                        Doctor may only schedule their own profile.
 *                        Patients and Receptionists can never write.
 */
export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = request.headers.get('authorization') ? await authenticate(request) : null;
  const doctorId = requireValidDoctorId(params.id);
  const result = await listSchedules(doctorId, { isAdmin: auth?.role === 'admin' });
  return successResponse(200, result, requestId);
});

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin', 'doctor');
  const doctorId = requireValidDoctorId(params.id);
  const input = parseBody(createScheduleSchema, await readJsonBody(request));
  const schedule = await createSchedule(doctorId, input, auth, requestId);
  return successResponse(201, { schedule }, requestId);
});
