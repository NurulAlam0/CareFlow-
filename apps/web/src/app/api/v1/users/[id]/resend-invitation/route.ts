import mongoose from 'mongoose';
import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { resendInvitation } from '@/server/modules/users/user.service';

/** POST /api/v1/users/:id/resend-invitation — Admin only; fresh single-use link. */
export const POST = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin');
  const id = params.id;
  if (!id || !mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid user identifier.');
  const result = await resendInvitation(id, auth.userId, requestId);
  return successResponse(200, result, requestId);
});
