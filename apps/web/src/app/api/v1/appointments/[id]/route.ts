import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { cancelAppointment, getAppointmentById } from '@/server/modules/appointments/appointment.service';
import { cancelAppointmentSchema } from '@/server/modules/appointments/appointment.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const result = await getAppointmentById(auth, params.id);
  return successResponse(200, { appointment: result }, requestId);
});

/**
 * PATCH /api/v1/appointments/:id — staff cancellation (Admin/Receptionist).
 * The strict body must state `{ status: 'CANCELLED' }`; the transactional
 * rules (slot release, audit, all-or-nothing) live in the service.
 */
export const PATCH = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  parseBody(cancelAppointmentSchema, await readJsonBody(request));
  const result = await cancelAppointment(auth, params.id, requestId);
  return successResponse(200, result, requestId);
});
