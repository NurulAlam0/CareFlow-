// Server-only module. Persistent atomic quotas and a bounded TTS cache.
// Quota state lives in MongoDB: it survives restarts and cannot be bypassed by
// parallel requests because each claim is a conditional single-document update.
// Cache keys are hashes — no raw user data is ever cached.
import { AppError } from '../../errors/app-error';
import { aiEnv } from './ai.config';
import { AIDailyQuota } from './ai.models';
import { createHash } from 'node:crypto';

export type QuotaCollection = {
  findOneAndUpdate: (
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options: Record<string, unknown>,
  ) => Promise<{ count?: number } | null>;
};

const MAX_CACHE_SIZE = 256;
const cache = new Map<string, { value: unknown; expiresAt: number }>();

export function utcDateString(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * Atomically claim one quota slot for (userId, date).
 *
 * The bucket is created idempotently, then the conditional increment only
 * succeeds while `count < limit`. MongoDB serializes single-document writes, so
 * concurrent claims cannot both consume the last slot. The limit of 0 always
 * exhausts immediately, which safely disables AI by quota as well.
 */
export async function reserveQuota(
  userId: string | null,
  limit: number,
  deps: { collection?: QuotaCollection; now?: number } = {},
): Promise<void> {
  const collection = deps.collection ?? AIDailyQuota;
  const today = utcDateString(deps.now);

  await collection.findOneAndUpdate(
    { userId, date: today },
    { $setOnInsert: { count: 0 } },
    { upsert: true, new: true },
  );

  const updated = await collection.findOneAndUpdate(
    { userId, date: today, count: { $lt: limit } },
    { $inc: { count: 1 } },
    { new: true },
  );

  if (!updated) {
    throw new AppError(429, 'QUOTA_EXCEEDED', 'Daily AI quota exceeded. Try again later.');
  }
}

/** SHA-256 cache key — caller supplies only non-sensitive scoped parts. */
export function cacheKey(parts: string[]): string {
  return createHash('sha256').update(parts.join('\0')).digest('hex');
}

export function cacheGet<Value>(key: string): Value | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return undefined;
  }
  return entry.value as Value;
}

export function cacheSet<Value>(key: string, value: Value, ttlMs: number): void {
  if (cache.size >= MAX_CACHE_SIZE && !cache.has(key)) {
    const now = Date.now();
    let evicted = false;
    for (const [candidate, entry] of cache) {
      if (now > entry.expiresAt) {
        cache.delete(candidate);
        evicted = true;
        break;
      }
    }
    if (!evicted) {
      const first = cache.keys().next().value;
      if (first !== undefined) cache.delete(first);
    }
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function cacheClear(): void {
  cache.clear();
}
