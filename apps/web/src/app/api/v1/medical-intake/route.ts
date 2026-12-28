import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { parseBody } from '@/server/validation/validate';
import { authenticate } from '@/server/auth/authenticate';
import { createOrUpdateMedicalIntake } from '@/server/modules/medical-intake/medical-intake.service';
import { createMedicalIntakeSchema } from '@/server/modules/medical-intake/medical-intake.validation';

export const POST = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(createMedicalIntakeSchema, await request.json());
  const result = await createOrUpdateMedicalIntake(auth, input, requestId);
  return successResponse(result.created ? 201 : 200, result, requestId);
});
