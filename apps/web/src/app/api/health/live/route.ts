import { routeHandler } from '@/server/http/route-handler';

export const dynamic = 'force-dynamic';

export const GET = routeHandler(async ({ requestId }) => {
  return Response.json({ success: true, data: { status: 'live' }, meta: {} }, { headers: { 'x-request-id': requestId } });
});
