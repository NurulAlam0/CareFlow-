import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { receptionQueueBriefSchema } from '@/server/modules/ai/agents/reception-queue-brief.validation';
import { runReceptionQueueBriefAgent } from '@/server/modules/ai/agents/reception-queue-brief.service';

/**
 * POST /api/v1/agents/reception-queue-brief — Reception Queue Operations Agent.
 *
 * Receptionist-only, authenticated. Generates a short operational queue brief
 * (waiting queue, longest wait, doctor/department workload, threshold warnings)
 * using the shared AI Gateway over server-calculated, de-identified facts.
 * Never sends patient names, IDs, phone numbers, symptoms, prescriptions,
 * diagnoses or medical history to the provider. Never mutates queue records.
 */
export const POST = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'receptionist');
  const input = parseBody(receptionQueueBriefSchema, await readJsonBody(request));
  const result = await runReceptionQueueBriefAgent({ auth, input, requestId });
  return successResponse(200, result, requestId);
});
