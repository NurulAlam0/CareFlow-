import test from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../src/server/errors/app-error';
import { AUTH_RATE_LIMIT, clientKey, enforceRateLimit, resetRateLimits } from '../src/server/security/rate-limit';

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

test('clientKey prefers the first forwarded hop', () => {
  const forwarded = new Request('http://localhost:3000/api/v1/auth/login', {
    headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
  });
  assert.equal(clientKey(forwarded), '203.0.113.9');

  const plain = new Request('http://localhost:3000/api/v1/auth/login');
  assert.equal(clientKey(plain), 'local');
});
