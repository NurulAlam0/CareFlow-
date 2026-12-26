import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { bookAppointment, listAppointments } from '@/server/modules/appointments/appointment.service';
import { bookAppointmentSchema } from '@/server/modules/appointments/appointment.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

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
  const result = await listAppointments(auth, { status, fromDate, toDate, page, limit });
  return successResponse(200, result, requestId);
});

export const POST = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'patient', 'receptionist');
  const input = parseBody(bookAppointmentSchema, await readJsonBody(request));
  const result = await bookAppointment(auth, input, requestId);
  return successResponse(201, result, requestId);
});
