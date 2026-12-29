import { AppError } from '../errors/app-error';
import { isIP } from 'node:net';

/**
 * Fixed-window in-memory rate limiter.
 *
 * Replaces `express-rate-limit` now that the API runs inside the Next.js process:
 * one shared store per process, the same 20 requests / 15 minutes window that the
 * Express `authLimiter` applied (shared across register, login, refresh and
 * forgot-password), keyed by client IP.
 */
export type RateLimitOptions = { windowMs: number; limit: number };

export const AUTH_RATE_LIMIT: RateLimitOptions = { windowMs: 15 * 60 * 1000, limit: 20 };
const MAX_TRUSTED_PROXY_HOPS = 10;

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

export function enforceRateLimit(key: string, options: RateLimitOptions = AUTH_RATE_LIMIT, now = Date.now()): void {
  assertRateLimitDeploymentMode();
  const bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + options.windowMs });
    prune(now);
    return;
  }

  bucket.count += 1;
  if (bucket.count > options.limit) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment and try again.');
  }
}

/** Resolves an address only when the ingress proxy chain is explicitly trusted. */
export function clientKey(request: Request, trustedProxyHops = configuredTrustedProxyHops()): string {
  if (!Number.isInteger(trustedProxyHops) || trustedProxyHops < 0 || trustedProxyHops > MAX_TRUSTED_PROXY_HOPS) {
    throw new AppError(503, 'RATE_LIMIT_CONFIGURATION_INVALID', 'Trusted proxy configuration is invalid.');
  }
  if (trustedProxyHops === 0) return 'untrusted:global';

  const forwarded = request.headers.get('x-forwarded-for');
  if (!forwarded) throw new AppError(400, 'INVALID_FORWARDED_FOR', 'The trusted proxy did not provide a client address.');
  const addresses = forwarded.split(',').map((address) => address.trim());
  if (
    addresses.length !== trustedProxyHops + 1
    || addresses.some((address) => address.length === 0 || isIP(address) === 0)
  ) {
    throw new AppError(400, 'INVALID_FORWARDED_FOR', 'The trusted proxy address chain is invalid.');
  }
  return `ip:${addresses[0]}`;
}

function configuredTrustedProxyHops(): number {
  const raw = process.env.TRUSTED_PROXY_HOPS ?? '0';
  if (!/^(0|[1-9]\d*)$/.test(raw)) {
    throw new AppError(503, 'RATE_LIMIT_CONFIGURATION_INVALID', 'Trusted proxy configuration is invalid.');
  }
  const hops = Number(raw);
  if (hops > MAX_TRUSTED_PROXY_HOPS) {
    throw new AppError(503, 'RATE_LIMIT_CONFIGURATION_INVALID', 'Trusted proxy configuration is invalid.');
  }
  return hops;
}

function assertRateLimitDeploymentMode(): void {
  if (process.env.NODE_ENV !== 'production') return;
  const singleInstance = process.env.RATE_LIMIT_SINGLE_INSTANCE === 'true';
  const externallyShared = process.env.RATE_LIMIT_EXTERNAL_SHARED === 'true';
  if (singleInstance === externallyShared) {
    throw new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'Authentication rate limiting is not configured for this deployment.');
  }
}

/** Keeps the store bounded when it accumulates stale windows (tests, long-lived dev servers). */
function prune(now: number): void {
  if (buckets.size < 1000) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export function resetRateLimits(): void {
  buckets.clear();
}
