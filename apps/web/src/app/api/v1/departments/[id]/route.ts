import mongoose from 'mongoose';
import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { AppError } from '@/server/errors/app-error';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { updateDepartment } from '@/server/modules/departments/department.service';
import { updateDepartmentSchema } from '@/server/modules/departments/department.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

/** PATCH /api/v1/departments/:id — Admin only (create/update + active status changes). */
export const PATCH = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin');
  const input = parseBody(updateDepartmentSchema, await readJsonBody(request));
  const id = params.id;
  if (!id || !mongoose.isValidObjectId(id)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid department identifier.');
  }
  const department = await updateDepartment(id, input, auth.userId, requestId);
  return successResponse(200, { department }, requestId);
});
