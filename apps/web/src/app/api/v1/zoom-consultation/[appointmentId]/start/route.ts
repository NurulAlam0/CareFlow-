import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { authenticate } from '@/server/auth/authenticate';
import { getStartLink } from '@/server/modules/zoom/zoom-consultation.service';

/**
 * Doctor-only host start link (Prompt 34E).
 *
 * The Zoom `start_url` rotates every two hours, so it is fetched on demand and
 * returned only to the assigned doctor from this action. It is never part of
 * the consultation read payload, never persisted, and never sent to a patient.
 */
export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const { startUrl, consultation } = await getStartLink(auth, params.appointmentId, { requestId });
  return successResponse(200, { startUrl, consultation }, requestId);
});
