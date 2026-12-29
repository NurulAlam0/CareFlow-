import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { patientAiChatSchema } from '@/server/modules/ai/agents/patient-ai.validation';
import { runPatientAiAgent } from '@/server/modules/ai/agents/patient-ai.service';
import type { PatientAiChatInput } from '@/server/modules/ai/agents/patient-ai.validation';

/**
 * POST /api/v1/agents/patient-ai — Patient AI Copilot.
 *
 * Patient-only, authenticated. Accepts a free-text message plus optional page
 * context, classifies intent, executes authorized read-only tools
 * (departments, doctors, availability, appointments, payment status,
 * medical intake, Zoom availability, prescriptions, follow-ups), and returns
 * structured output through the shared AI Gateway. Private records and raw
 * messages stay local; the provider receives only allowlisted public context.
 * Booking requires explicit confirmation and uses the existing booking and
 * payment services.
 */
export const POST = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'patient');
  const input = parseBody(patientAiChatSchema, await readJsonBody(request));
  const result = await runPatientAiAgent({ auth, input, requestId });
  return successResponse(200, result, requestId);
});
