import { AppError } from '../errors/app-error';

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

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

export function enforceRateLimit(key: string, options: RateLimitOptions = AUTH_RATE_LIMIT, now = Date.now()): void {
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

/** Best-effort client identifier, mirroring `req.ip` in the Express app. */
export function clientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]!.trim();
  return request.headers.get('x-real-ip')?.trim() || 'local';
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
