import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { AppError } from '@/server/errors/app-error';
import { authenticate } from '@/server/auth/authenticate';
import { uploadMedicalDocument } from '@/server/modules/medical-intake/medical-intake.service';

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);

  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.includes('multipart/form-data')) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'This endpoint expects a multipart/form-data payload.');
  }

  const form = await request.formData();
  const file = form.get('file');
  const category = form.get('category');

  if (!(file instanceof File) || typeof category !== 'string') {
    throw new AppError(422, 'VALIDATION_ERROR', 'A file and category are required.');
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const result = await uploadMedicalDocument(auth, params.appointmentId, file, buffer, category, requestId);
  return successResponse(201, result, requestId);
});
