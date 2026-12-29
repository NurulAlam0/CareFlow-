import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../src/server/errors/app-error';
import { AUTH_RATE_LIMIT, clientKey, enforceRateLimit, resetRateLimits } from '../src/server/security/rate-limit';

const testEnv = process.env as Record<string, string | undefined>;
const originalNodeEnv = testEnv.NODE_ENV;
testEnv.NODE_ENV = 'test';

after(() => {
  if (originalNodeEnv === undefined) delete testEnv.NODE_ENV;
  else testEnv.NODE_ENV = originalNodeEnv;
});

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

test('auth rate limit allows exactly the configured number of requests per window', () => {
  resetRateLimits();
  const key = 'unit-test-window';
  const now = 1_000_000;
  for (let attempt = 1; attempt <= AUTH_RATE_LIMIT.limit; attempt += 1) {
    assert.equal(catchError(() => enforceRateLimit(key, AUTH_RATE_LIMIT, now)), undefined, `request ${attempt} should pass`);
  }
  const error = catchError(() => enforceRateLimit(key, AUTH_RATE_LIMIT, now));
  assert.ok(error instanceof AppError, 'expected an AppError');
  assert.equal(error.statusCode, 429);
  assert.equal(error.code, 'RATE_LIMITED');
  resetRateLimits();
});

test('rate limit window resets after expiry', () => {
  resetRateLimits();
  const key = 'unit-test-expiry';
  const now = 5_000_000;
  for (let attempt = 0; attempt < AUTH_RATE_LIMIT.limit; attempt += 1) {
    enforceRateLimit(key, AUTH_RATE_LIMIT, now);
  }
  assert.ok(catchError(() => enforceRateLimit(key, AUTH_RATE_LIMIT, now)) instanceof AppError);
  // Same key, after the window elapsed: allowed again.
  assert.equal(catchError(() => enforceRateLimit(key, AUTH_RATE_LIMIT, now + AUTH_RATE_LIMIT.windowMs + 1)), undefined);
  resetRateLimits();
});

test('rate limit keys are independent per client', () => {
  resetRateLimits();
  const now = 9_000_000;
  for (let attempt = 0; attempt < AUTH_RATE_LIMIT.limit; attempt += 1) {
    enforceRateLimit('client-a', AUTH_RATE_LIMIT, now);
  }
  assert.ok(catchError(() => enforceRateLimit('client-a', AUTH_RATE_LIMIT, now)) instanceof AppError);
  assert.equal(catchError(() => enforceRateLimit('client-b', AUTH_RATE_LIMIT, now)), undefined);
  resetRateLimits();
});

test('untrusted forwarded headers do not create client-controlled rate-limit buckets', () => {
  const forwarded = new Request('http://localhost:3000/api/v1/auth/login', {
    headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
  });
  const spoofed = new Request('http://localhost:3000/api/v1/auth/login', {
    headers: { 'x-forwarded-for': '198.51.100.77' },
  });
  assert.equal(clientKey(forwarded, 0), 'untrusted:global');
  assert.equal(clientKey(spoofed, 0), 'untrusted:global');

  const plain = new Request('http://localhost:3000/api/v1/auth/login');
  assert.equal(clientKey(plain, 0), 'untrusted:global');
});

test('trusted proxy chains are parsed only when the configured hop count matches', () => {
  const request = new Request('http://localhost:3000/api/v1/auth/login', {
    headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
  });
  assert.equal(clientKey(request, 1), 'ip:203.0.113.9');

  const forgedExtraHop = new Request('http://localhost:3000/api/v1/auth/login', {
    headers: { 'x-forwarded-for': '198.51.100.77, 203.0.113.9, 10.0.0.1' },
  });
  assert.throws(() => clientKey(forgedExtraHop, 1), (error: any) => error.statusCode === 400);

  const invalidAddress = new Request('http://localhost:3000/api/v1/auth/login', {
    headers: { 'x-forwarded-for': 'not-an-ip, 10.0.0.1' },
  });
  assert.throws(() => clientKey(invalidAddress, 1), (error: any) => error.statusCode === 400);
});

test('rate limit still applies across different spoofed forwarded addresses', () => {
  resetRateLimits();
  const first = new Request('http://localhost:3000', { headers: { 'x-forwarded-for': '203.0.113.9' } });
  const second = new Request('http://localhost:3000', { headers: { 'x-forwarded-for': '198.51.100.77' } });
  const firstKey = clientKey(first, 0);
  const secondKey = clientKey(second, 0);
  const options = { windowMs: 60_000, limit: 2 };

  enforceRateLimit(firstKey, options, 1000);
  enforceRateLimit(firstKey, options, 1000);
  const error = catchError(() => enforceRateLimit(secondKey, options, 1000));
  assert.ok(error instanceof AppError);
  assert.equal(error.statusCode, 429);
  resetRateLimits();
});

test('production rate limiting fails closed unless one deployment mode is declared', () => {
  const env = process.env as Record<string, string | undefined>;
  const previous = {
    nodeEnv: env.NODE_ENV,
    single: env.RATE_LIMIT_SINGLE_INSTANCE,
    shared: env.RATE_LIMIT_EXTERNAL_SHARED,
  };
  try {
    env.NODE_ENV = 'production';
    env.RATE_LIMIT_SINGLE_INSTANCE = 'false';
    env.RATE_LIMIT_EXTERNAL_SHARED = 'false';
    const unavailable = catchError(() => enforceRateLimit('production-unconfigured'));
    assert.ok(unavailable instanceof AppError);
    assert.equal((unavailable as AppError).statusCode, 503);

    env.RATE_LIMIT_SINGLE_INSTANCE = 'true';
    assert.equal(catchError(() => enforceRateLimit('production-single-instance')), undefined);
  } finally {
    if (previous.nodeEnv === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = previous.nodeEnv;
    if (previous.single === undefined) delete env.RATE_LIMIT_SINGLE_INSTANCE;
    else env.RATE_LIMIT_SINGLE_INSTANCE = previous.single;
    if (previous.shared === undefined) delete env.RATE_LIMIT_EXTERNAL_SHARED;
    else env.RATE_LIMIT_EXTERNAL_SHARED = previous.shared;
    resetRateLimits();
  }
});
