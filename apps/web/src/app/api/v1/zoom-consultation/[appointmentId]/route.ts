import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { authenticate } from '@/server/auth/authenticate';
import {
  createConsultation,
  getConsultation,
} from '@/server/modules/zoom/zoom-consultation.service';

/**
 * Zoom consultation for one appointment (Prompt 34E).
 *
 * GET  -> read the consultation state (owning patient or assigned doctor).
 * POST -> create the Zoom meeting (assigned doctor only, idempotent).
 *
 * Authorization is decided entirely server-side from the authenticated user:
 * no appointment/doctor/patient/meeting ownership is taken from the client.
 */
export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const consultation = await getConsultation(auth, params.appointmentId, { requestId });
  return successResponse(200, consultation, requestId);
});

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const { consultation, created } = await createConsultation(auth, params.appointmentId, { requestId });
  return successResponse(created ? 201 : 200, consultation, requestId);
});
