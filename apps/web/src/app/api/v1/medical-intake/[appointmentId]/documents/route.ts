import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { AppError } from '@/server/errors/app-error';
import { authenticate } from '@/server/auth/authenticate';
import { uploadMedicalDocument } from '@/server/modules/medical-intake/medical-intake.service';
import {
  assertMultipartContentLength,
  getMaxFileSizeBytes,
  readBoundedMultipartBody,
} from '@/lib/upload-storage';

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);

  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.includes('multipart/form-data')) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'This endpoint expects a multipart/form-data payload.');
  }

  assertMultipartContentLength(request.headers.get('content-length'));
  const body = await readBoundedMultipartBody(request.body);
  let form: FormData;
  try {
    const boundedBody = new Uint8Array(body.byteLength);
    boundedBody.set(body);
    form = await new Response(boundedBody, {
      headers: { 'content-type': contentType },
    }).formData();
  } catch {
    throw new AppError(422, 'VALIDATION_ERROR', 'A valid multipart/form-data payload is required.');
  }

  const file = form.get('file');
  const category = form.get('category');

  if (!(file instanceof File) || typeof category !== 'string') {
    throw new AppError(422, 'VALIDATION_ERROR', 'A file and category are required.');
  }

  if (file.size > getMaxFileSizeBytes()) {
    throw new AppError(422, 'VALIDATION_ERROR', 'The file exceeds the permitted size.');
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const result = await uploadMedicalDocument(auth, params.appointmentId, file, buffer, category, requestId);
  return successResponse(201, result, requestId);
});
