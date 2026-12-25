import mongoose from 'mongoose';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';

export const dynamic = 'force-dynamic';

export const GET = routeHandler(async ({ requestId }) => {
  let ready = mongoose.connection.readyState === 1;
  if (!ready) {
    // The Express server connected once at boot; inside Next.js the first readiness
    // probe establishes (or fails to establish) the pooled connection instead.
    try {
      await connectDatabase();
      ready = mongoose.connection.readyState === 1;
    } catch {
      ready = false;
    }
  }
  return Response.json(
    {
      success: ready,
      data: { status: ready ? 'ready' : 'not_ready', database: ready ? 'connected' : 'disconnected' },
      meta: {},
    },
    { status: ready ? 200 : 503, headers: { 'x-request-id': requestId } },
  );
});
