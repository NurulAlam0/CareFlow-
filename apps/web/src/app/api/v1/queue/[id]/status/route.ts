import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { updateQueueStatus } from '@/server/modules/queue/queue.service';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { z } from 'zod';

const statusSchema = z.object({ status: z.string() }).strict();

export const PATCH = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(statusSchema, await readJsonBody(request));
  const result = await updateQueueStatus(auth, params.id, input.status, requestId);
  return successResponse(200, result, requestId);
});
