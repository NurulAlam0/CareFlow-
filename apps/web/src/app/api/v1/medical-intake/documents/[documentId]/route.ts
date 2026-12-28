import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { authenticate } from '@/server/auth/authenticate';
import { downloadMedicalDocument, removeMedicalDocument } from '@/server/modules/medical-intake/medical-intake.service';

export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const { buffer, document } = await downloadMedicalDocument(auth, params.documentId);
  return new Response(buffer as unknown as BodyInit, {
    status: 200,
    headers: {
      'content-type': document.mimeType,
      'content-disposition': `attachment; filename="${encodeURIComponent(document.originalName)}"`,
      'content-length': String(buffer.length),
      'cache-control': 'no-store',
      'x-request-id': requestId,
    },
  });
});

export const DELETE = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  await removeMedicalDocument(auth, params.documentId, requestId);
  return successResponse(200, { removed: true }, requestId);
});
