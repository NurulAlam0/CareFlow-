import { routeHandler } from '@/server/http/route-handler';
import { handleCallbackRequest } from '@/server/modules/payments/payment-callback';

/**
 * SSLCommerz failure callback (browser redirect and/or gateway POST).
 *
 * A browser-only failure without gateway evidence cannot mark the payment
 * failed; the shared verification service reconciles it against the gateway.
 */
export const GET = routeHandler(
  ({ request, requestId }) => handleCallbackRequest(request, 'callback', requestId),
  { skipOriginCheck: true },
);
export const POST = routeHandler(
  ({ request, requestId }) => handleCallbackRequest(request, 'callback', requestId),
  { skipOriginCheck: true },
);