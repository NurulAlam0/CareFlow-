import mongoose from 'mongoose';
import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { createBlockedTime, listBlockedTimes } from '@/server/modules/schedules/blocked-time.service';
import { createBlockedTimeSchema } from '@/server/modules/schedules/blocked-time.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

function requireValidDoctorId(id: string | undefined): string {
  if (!id || !mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid doctor identifier.');
  return id;
}

/**
 * GET  /api/v1/doctors/:id/blocked-times — availability reads by the doctor
 *                        profile visibility policy: Admin sees everything,
 *                        patients/receptionists/anonymous see the exceptions
 *                        of available doctors only (404 otherwise).
 * POST /api/v1/doctors/:id/blocked-times — Admin any doctor; a Doctor only
 *                        their own profile. Patients/Receptionists: 403.
 */
export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = request.headers.get('authorization') ? await authenticate(request) : null;
  const doctorId = requireValidDoctorId(params.id);
  const result = await listBlockedTimes(doctorId, { isAdmin: auth?.role === 'admin' });
  return successResponse(200, result, requestId);
});

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin', 'doctor');
  const doctorId = requireValidDoctorId(params.id);
  const input = parseBody(createBlockedTimeSchema, await readJsonBody(request));
  const blockedTime = await createBlockedTime(doctorId, input, auth, requestId);
  return successResponse(201, { blockedTime }, requestId);
});
