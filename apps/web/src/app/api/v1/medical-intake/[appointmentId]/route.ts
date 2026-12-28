import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { authenticate } from '@/server/auth/authenticate';
import { getMedicalIntakeByAppointment, updateMedicalIntake } from '@/server/modules/medical-intake/medical-intake.service';
import { updateMedicalIntakeSchema } from '@/server/modules/medical-intake/medical-intake.validation';

export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const result = await getMedicalIntakeByAppointment(auth, params.appointmentId);
  return successResponse(200, result, requestId);
});

export const PATCH = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(updateMedicalIntakeSchema, await readJsonBody(request));
  const result = await updateMedicalIntake(auth, params.appointmentId, input, requestId);
  return successResponse(200, result, requestId);
});
