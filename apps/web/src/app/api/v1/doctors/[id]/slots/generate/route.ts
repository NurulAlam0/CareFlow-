import mongoose from 'mongoose';
import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { generateSlots } from '@/server/modules/schedules/slot-generation.service';
import { generateSlotsSchema } from '@/server/modules/schedules/slot-generation.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

function requireValidDoctorId(id: string | undefined): string {
  if (!id || !mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid doctor identifier.');
  return id;
}

/**
 * POST /api/v1/doctors/:id/slots/generate — materializes appointment
 * slots from the doctor's active weekly schedules, breaks and schedule
 * exceptions for an inclusive hospital-local date window.
 *
 * Admin may generate for any doctor; a Doctor only for their own profile
 * (ownership re-checked server-side from the session identity). Patients and
 * Receptionists cannot trigger generation (403); anonymous callers get 401.
 */
export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin', 'doctor');
  const doctorId = requireValidDoctorId(params.id);
  const input = parseBody(generateSlotsSchema, await readJsonBody(request));
  const result = await generateSlots(doctorId, input, auth, requestId);
  return successResponse(200, result, requestId);
});
