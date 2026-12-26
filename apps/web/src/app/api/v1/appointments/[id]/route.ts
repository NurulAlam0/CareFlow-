import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { getAppointmentById } from '@/server/modules/appointments/appointment.service';

export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const result = await getAppointmentById(auth, params.id);
  return successResponse(200, { appointment: result }, requestId);
});
