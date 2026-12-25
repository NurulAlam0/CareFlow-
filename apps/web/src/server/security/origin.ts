import { env } from '../config/env';
import { AppError } from '../errors/app-error';

/**
 * Origin check (CSRF hardening) ported from the Express `require-origin` middleware.
 *
 * The monolith serves UI and API from one origin, so the effective allow list is
 * `APP_ORIGIN` plus the request's own host (protocol-agnostic). Requests without an
 * Origin header stay available to non-browser clients, exactly as before.
 */
export function assertAllowedOrigin(request: Request): void {
  const origin = request.headers.get('origin');
  if (!origin) return;

  const allowed = new Set<string>([env.APP_ORIGIN]);
  const host = request.headers.get('host');
  if (host) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }

  if (!allowed.has(origin)) {
    throw new AppError(403, 'FORBIDDEN', 'This request origin is not allowed.');
  }
}
