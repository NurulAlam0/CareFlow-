import { randomUUID } from 'node:crypto';
import { assertAllowedOrigin } from '../security/origin';
import { errorResponse } from './response';

/** Same acceptance rule as the Express `request-id` middleware. */
const REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{8,100}$/;

function resolveRequestId(request: Request): string {
  const supplied = request.headers.get('x-request-id');
  return supplied && REQUEST_ID_PATTERN.test(supplied) ? supplied : randomUUID();
}

type RouteParams = Record<string, string>;

export type RouteContext = {
  /** Next.js passes `params` as a Promise for dynamic segments and an object otherwise. */
  params?: Promise<RouteParams> | RouteParams;
};

export type RouteHandlerArgs = {
  request: Request;
  params: RouteParams;
  requestId: string;
};

async function resolveParams(context?: RouteContext): Promise<RouteParams> {
  const raw = context?.params;
  if (!raw) return {};
  if (typeof (raw as Promise<RouteParams>).then === 'function') return await (raw as Promise<RouteParams>);
  return raw as RouteParams;
}

/**
 * Wraps a Route Handler with the cross-cutting behaviour the Express pipeline
 * provided: request id generation/propagation, origin (CSRF) rejection and a
 * single error boundary that always answers with the CareFlow envelope.
 *
 * `skipOriginCheck` is reserved for gateway-facing payment callbacks: the
 * payment provider posts them from its own origin, and the handlers never trust
 * the payload — every notification is re-verified server-side with the gateway
 * before any status changes, so a browser CSRF origin adds nothing there.
 */
export type RouteHandlerOptions = {
  skipOriginCheck?: boolean;
};

export function routeHandler(
  handler: (args: RouteHandlerArgs) => Promise<Response>,
  options: RouteHandlerOptions = {},
) {
  return async (request: Request, context?: RouteContext): Promise<Response> => {
    const requestId = resolveRequestId(request);
    try {
      if (!options.skipOriginCheck) assertAllowedOrigin(request);
      const params = await resolveParams(context);
      return await handler({ request, params, requestId });
    } catch (error) {
      return errorResponse(error, requestId);
    }
  };
}
