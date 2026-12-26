import mongoose from 'mongoose';
import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { isHospitalDate } from '@/lib/hospital-timezone';
import { listAvailableSlots } from '@/server/modules/schedules/slot-browsing.service';

/**
 * GET /api/v1/slots?doctorId=<id>&date=YYYY-MM-DD — read-only availability
 * browsing for the booking flow. Any authenticated caller may read; the query
 * never generates or mutates slots, it only filters the existing `doctorSlots`
 * documents (AVAILABLE + unreserved + not in the past + clear of the current
 * schedules, breaks and schedule exceptions) inside the hospital-local day.
 */
export const GET = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  await authenticate(request);

  const url = new URL(request.url);
  const doctorId = url.searchParams.get('doctorId')?.trim();
  const date = url.searchParams.get('date')?.trim();
  if (!doctorId || !mongoose.isValidObjectId(doctorId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid doctor identifier.');
  }
  if (!date || !isHospitalDate(date)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Please supply a valid hospital-local date (YYYY-MM-DD).');
  }

  const result = await listAvailableSlots(doctorId, date);
  return successResponse(200, result, requestId);
});
