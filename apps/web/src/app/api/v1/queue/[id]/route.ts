import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { checkIn, callPatient, updateQueueStatus } from '@/server/modules/queue/queue.service';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import { z } from 'zod';

const statusSchema = z.object({ status: z.string() }).strict();

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const action = new URL(request.url).searchParams.get('action');
  if (action === 'check-in') {
    const result = await checkIn(auth, params.id, requestId);
    return successResponse(200, result, requestId);
  }
  if (action === 'call') {
    const result = await callPatient(auth, params.id, requestId);
    return successResponse(200, result, requestId);
  }
  throw new (require('@/server/errors/app-error').AppError)(422, 'VALIDATION_ERROR', 'Unknown action.');
});

export const PATCH = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(statusSchema, await readJsonBody(request));
  const result = await updateQueueStatus(auth, params.id, input.status, requestId);
  return successResponse(200, result, requestId);
});
