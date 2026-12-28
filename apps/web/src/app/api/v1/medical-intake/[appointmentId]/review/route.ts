import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { authenticate } from '@/server/auth/authenticate';
import { reviewMedicalIntake } from '@/server/modules/medical-intake/medical-intake.service';
import { reviewMedicalIntakeSchema } from '@/server/modules/medical-intake/medical-intake.validation';

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(reviewMedicalIntakeSchema, await readJsonBody(request));
  const result = await reviewMedicalIntake(auth, params.appointmentId, input, requestId);
  return successResponse(200, result, requestId);
});
