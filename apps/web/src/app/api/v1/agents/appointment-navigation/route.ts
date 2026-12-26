import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { appointmentNavigationSchema } from '@/server/modules/ai/agents/appointment-navigation.validation';
import { runAppointmentNavigationAgent } from '@/server/modules/ai/agents/appointment-navigation.service';

/**
 * POST /api/v1/agents/appointment-navigation — Appointment Navigation Agent.
 *
 * Patient-only, authenticated. Explains real available slots for a department,
 * date and optional time preference using the shared AI gateway. Never books,
 * never sends patient identity or medical data to the provider.
 */
export const POST = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'patient');
  const input = parseBody(appointmentNavigationSchema, await readJsonBody(request));
  const result = await runAppointmentNavigationAgent({ auth, input, requestId });
  return successResponse(200, result, requestId);
});
