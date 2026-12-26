import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { getPrescription, updatePrescription } from '@/server/modules/prescriptions/prescription.service';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { updatePrescriptionSchema } from '@/server/modules/prescriptions/prescription.validation';

export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const result = await getPrescription(auth, params.id);
  return successResponse(200, result, requestId);
});

export const PATCH = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(updatePrescriptionSchema, await readJsonBody(request));
  const result = await updatePrescription(auth, params.id, input, requestId);
  return successResponse(200, result, requestId);
});
