import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { listPatientsForStaff } from '@/server/modules/patients/patient.service';

/**
 * GET /api/v1/patients — staff patient directory (Admin + Receptionist).
 *
 * Search covers the linked account (name, email, phone) and the profile's
 * patient number; pagination follows the shared envelope convention. Doctors
 * and Patients never see this list — they resolve patients only through their
 * own appointments/profile.
 */
export const GET = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin', 'receptionist');
  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 20));
  const search = url.searchParams.get('search')?.trim() || undefined;
  const result = await listPatientsForStaff(auth, { search, page, limit });
  return successResponse(200, result, requestId);
});
