import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { receptionAnalytics } from '@/server/modules/analytics/analytics.service';

export const GET = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const url = new URL(request.url);
  const date = url.searchParams.get('date') || undefined;
  const result = await receptionAnalytics(auth, date);
  return successResponse(200, result, requestId);
});
