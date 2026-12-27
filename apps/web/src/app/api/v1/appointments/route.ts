import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { bookAppointment, listAppointments } from '@/server/modules/appointments/appointment.service';
import { bookAppointmentSchema, cancelAppointmentSchema } from '@/server/modules/appointments/appointment.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';
import mongoose from 'mongoose';
import { AppError } from '@/server/errors/app-error';

/**
 * POST /api/v1/appointments — atomic booking (architecture §6.2).
 *
 * Anonymous callers → 401; only Patients (booking for themselves, identity
 * from the session) and Receptionists (booking for a named existing patient)
 * may book, every other role → 403. The body carries the `slotId` plus an
 * optional `patientId`/`reason`, validated strictly (422). The service then
 * reserves the slot, assigns the daily serial and creates the appointment in
 * ONE transaction — success and failure are always all-or-nothing.
 */
export const GET = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 20));
  const status = url.searchParams.get('status') || undefined;
  const fromDate = url.searchParams.get('fromDate') || undefined;
  const toDate = url.searchParams.get('toDate') || undefined;
  const patientId = url.searchParams.get('patientId') || undefined;
  const doctorId = url.searchParams.get('doctorId') || undefined;
  if (patientId && !mongoose.isValidObjectId(patientId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid patient identifier.');
  }
  if (doctorId && !mongoose.isValidObjectId(doctorId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid doctor identifier.');
  }
  const result = await listAppointments(auth, { status, fromDate, toDate, patientId, doctorId, page, limit });
  return successResponse(200, result, requestId);
});

export const POST = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'patient', 'receptionist');
  const input = parseBody(bookAppointmentSchema, await readJsonBody(request));
  const result = await bookAppointment(auth, input, requestId);
  return successResponse(201, result, requestId);
});
