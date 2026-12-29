import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import {
  createConsultationRecord,
  getAppointmentConsultation,
  updateConsultationRecord,
} from '@/server/modules/consultation-records/consultation-record.service';
import {
  createConsultationRecordSchema,
  updateConsultationRecordSchema,
} from '@/server/modules/consultation-records/consultation-record.validation';

/**
 * Consultation history for one appointment (Prompt 34G).
 * GET  — record + history shaped for the caller's role (patients receive
 *        only doctor-approved summary/instructions of finalized records).
 * POST — create the draft record (assigned doctor only).
 * PATCH— edit/finalize the draft, or explicitly mark the consultation
 *        completed (assigned doctor only; finalized records are immutable).
 */
export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const result = await getAppointmentConsultation(auth, params.id);
  return successResponse(200, result, requestId);
});

export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(createConsultationRecordSchema, await readJsonBody(request));
  const result = await createConsultationRecord(auth, params.id, input, requestId);
  return successResponse(201, result, requestId);
});

export const PATCH = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const input = parseBody(updateConsultationRecordSchema, await readJsonBody(request));
  const result = await updateConsultationRecord(auth, params.id, input, requestId);
  return successResponse(200, result, requestId);
});
