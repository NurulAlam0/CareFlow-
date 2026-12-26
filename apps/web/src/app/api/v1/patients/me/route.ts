import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { getOwnProfile, updateOwnProfile } from '@/server/modules/patients/patient.service';
import { updatePatientProfileSchema } from '@/server/modules/patients/patient.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

/**
 * GET  /api/v1/patients/me — the authenticated patient's own profile.
 * PATCH /api/v1/patients/me — the authenticated patient updates their own
 *                             profile fields. Both resolve identity from the
 *                             verified access token (server session), never
 *                             from client-supplied ids; only `patient` callers
 *                             are accepted, so no endpoint exists here for
 *                             reading or editing another patient's profile.
 */
export const GET = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'patient');
  const result = await getOwnProfile(auth.userId);
  return successResponse(200, result, requestId);
});

export const PATCH = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'patient');
  const input = parseBody(updatePatientProfileSchema, await readJsonBody(request));
  const result = await updateOwnProfile(auth.userId, input, requestId);
  return successResponse(200, result, requestId);
});
