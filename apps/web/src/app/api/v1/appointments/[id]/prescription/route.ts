import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { createPrescription, getAppointmentPrescription } from '@/server/modules/prescriptions/prescription.service';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { createPrescriptionSchema } from '@/server/modules/prescriptions/prescription.validation';
import { AppError } from '@/server/errors/app-error';

/**
 * GET  — this appointment's prescription plus the patient's prescription
 *        history, shaped for the caller's role (Prompt 34F workspace read).
 * POST — create the draft prescription (assigned doctor only).
 */
export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const result = await getAppointmentPrescription(auth, params.id);
  return successResponse(200, result, requestId);
});

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(createPrescriptionSchema, await readJsonBody(request));
  // ensure appointmentId matches route param
  if (input.appointmentId !== params.id) {
    throw new AppError(422, 'VALIDATION_ERROR', 'appointmentId must match the route.');
  }
  const result = await createPrescription(auth, input, requestId);
  return successResponse(201, result, requestId);
});
