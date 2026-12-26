import mongoose from 'mongoose';
import { AppError } from '@/server/errors/app-error';
import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { createDoctor, listDoctors } from '@/server/modules/doctors/doctor.service';
import { createDoctorSchema } from '@/server/modules/doctors/doctor.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

/**
 * GET  /api/v1/doctors — listing by policy: anonymous and non-admin callers see
 *                        only available doctors (active profile, active linked
 *                        user, at least one active department); Admin may pass
 *                        ?includeInactive=true for the management list.
 * POST /api/v1/doctors — Admin only; creates a profile linked to a Doctor user.
 */
export const GET = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = request.headers.get('authorization') ? await authenticate(request) : null;
  const isAdmin = auth?.role === 'admin';

  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 20));
  const includeInactive = isAdmin && url.searchParams.get('includeInactive') === 'true';
  const searchParam = url.searchParams.get('search');
  const departmentParam = url.searchParams.get('departmentId');
  if (departmentParam && !mongoose.isValidObjectId(departmentParam)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid department identifier.');
  }

  const result = await listDoctors({
    search: searchParam && searchParam.trim() ? searchParam.trim() : undefined,
    departmentId: departmentParam || undefined,
    isAdmin,
    includeInactive,
    page,
    limit,
  });
  return successResponse(200, result, requestId);
});

export const POST = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin');
  const input = parseBody(createDoctorSchema, await readJsonBody(request));
  const doctor = await createDoctor(input, auth.userId, requestId);
  return successResponse(201, { doctor }, requestId);
});
