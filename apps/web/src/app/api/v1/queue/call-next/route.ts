import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { callNext } from '@/server/modules/queue/queue.service';

export const POST = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const url = new URL(request.url);
  const doctorId = url.searchParams.get('doctorId');
  const date = url.searchParams.get('date');
  if (!doctorId || !date) throw new (require('@/server/errors/app-error').AppError)(422, 'VALIDATION_ERROR', 'doctorId and date are required.');
  const result = await callNext(auth, doctorId, date, requestId);
  return successResponse(200, result, requestId);
});
