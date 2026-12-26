import mongoose from 'mongoose';
import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { getDoctorById, updateDoctor } from '@/server/modules/doctors/doctor.service';
import { updateDoctorSchema } from '@/server/modules/doctors/doctor.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

function requireValidDoctorId(id: string | undefined): string {
  if (!id || !mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid doctor identifier.');
  return id;
}

/** GET /api/v1/doctors/:id — visibility by policy (same rules as the listing). */
export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = request.headers.get('authorization') ? await authenticate(request) : null;
  const id = requireValidDoctorId(params.id);
  const doctor = await getDoctorById(id, auth?.role === 'admin');
  return successResponse(200, { doctor }, requestId);
});

/** PATCH /api/v1/doctors/:id — Admin only; profile fields and activate/deactivate. */
export const PATCH = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin');
  const id = requireValidDoctorId(params.id);
  const input = parseBody(updateDoctorSchema, await readJsonBody(request));
  const doctor = await updateDoctor(id, input, auth.userId, requestId);
  return successResponse(200, { doctor }, requestId);
});
