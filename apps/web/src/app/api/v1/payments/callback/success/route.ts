import { routeHandler } from '@/server/http/route-handler';
import { handleCallbackRequest } from '@/server/modules/payments/payment-callback';

/**
 * SSLCommerz success callback (browser redirect and/or gateway POST).
 *
 * The browser is NOT proof of payment: the request is processed through the
 * shared verification service, which re-validates with the gateway before any
 * status change. Duplicate deliveries are idempotent.
 */
export const GET = routeHandler(
  ({ request, requestId }) => handleCallbackRequest(request, 'callback', requestId),
  { skipOriginCheck: true },
);
export const POST = routeHandler(
  ({ request, requestId }) => handleCallbackRequest(request, 'callback', requestId),
  { skipOriginCheck: true },
);