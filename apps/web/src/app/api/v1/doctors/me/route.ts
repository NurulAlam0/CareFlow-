import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { getOwnDoctorProfile } from '@/server/modules/doctors/doctor.service';

/**
 * GET /api/v1/doctors/me — the signed-in doctor's own profile (Doctor role).
 * Static segment wins over `/doctors/[id]`, so `me` can never be parsed as an
 * identifier. Identity comes from the session, never from the query.
 */
export const GET = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'doctor');
  const doctor = await getOwnDoctorProfile(auth.userId);
  return successResponse(200, { doctor }, requestId);
});
