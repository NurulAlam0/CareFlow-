import { authenticate } from '@/server/auth/authenticate';
import { connectDatabase } from '@/server/config/db';
import { routeHandler } from '@/server/http/route-handler';
import { successResponse } from '@/server/http/response';
import { listAppointmentPayments } from '@/server/modules/payments/payment-status.service';

/**
 * GET /api/v1/payments/appointment/:appointmentId
 *
 * Read-only, role-scoped payment status for the Appointment Details workspace.
 * Returns only the safe DTO (no gateway session keys, checkout URLs, raw
 * diagnostics or idempotency keys).
 */
export const GET = routeHandler(async ({ request, params, requestId }) => {
  await connectDatabase();
  const auth = await authenticate(request);
  const payments = await listAppointmentPayments(auth, params.appointmentId);
  return successResponse(200, { payments }, requestId);
});