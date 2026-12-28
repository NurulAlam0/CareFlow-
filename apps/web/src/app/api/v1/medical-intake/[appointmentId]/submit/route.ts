import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { authenticate } from '@/server/auth/authenticate';
import { submitMedicalIntake } from '@/server/modules/medical-intake/medical-intake.service';

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const result = await submitMedicalIntake(auth, params.appointmentId, requestId);
  return successResponse(200, result, requestId);
});
