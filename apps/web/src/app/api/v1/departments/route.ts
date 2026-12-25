import { authenticate } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { createDepartment, listDepartments } from '@/server/modules/departments/department.service';
import { createDepartmentSchema } from '@/server/modules/departments/department.validation';
import { parseBody, readJsonBody } from '@/server/validation/validate';

/**
 * GET  /api/v1/departments — public active list; an authenticated admin may include
 *                               inactive records with ?includeInactive=true.
 * POST /api/v1/departments — Admin only.
 */
export const GET = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = request.headers.get('authorization') ? await authenticate(request) : null;

  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 20));
  const includeInactive = auth?.role === 'admin' && url.searchParams.get('includeInactive') === 'true';
  const searchParam = url.searchParams.get('search');

  const result = await listDepartments({
    includeInactive,
    search: searchParam ? searchParam.trim() : undefined,
    page,
    limit,
  });
  return successResponse(200, result, requestId);
});

export const POST = routeHandler(async ({ request, requestId }) => {
  await connectDatabase();
  const auth = authorize(await authenticate(request), 'admin');
  const input = parseBody(createDepartmentSchema, await readJsonBody(request));
  const department = await createDepartment(input, auth.userId, requestId);
  return successResponse(201, { department }, requestId);
});
