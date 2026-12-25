import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTestEnv } from './helpers/test-env';
import { assertAllowedOrigin } from '../src/server/security/origin';
import { AppError } from '../src/server/errors/app-error';

applyTestEnv();

function requestWithOrigin(origin?: string): Request {
  return new Request('http://localhost:3000/api/v1/auth/login', {
    method: 'POST',
    headers: origin ? { origin } : {},
  });
}

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

test('requests without an Origin header are allowed', () => {
  assert.equal(catchError(() => assertAllowedOrigin(requestWithOrigin())), undefined);
});

test('the configured APP_ORIGIN is allowed', () => {
  assert.equal(catchError(() => assertAllowedOrigin(requestWithOrigin('http://localhost:3000'))), undefined);
});

test('the request origin itself is allowed (same-origin monolith)', () => {
  const request = new Request('http://127.0.0.1:3000/api/v1/auth/login', {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:3000', host: '127.0.0.1:3000' },
  });
  assert.equal(catchError(() => assertAllowedOrigin(request)), undefined);
});

test('a foreign origin is rejected with 403 FORBIDDEN', () => {
  const error = catchError(() => assertAllowedOrigin(requestWithOrigin('https://evil.example')));
  assert.ok(error instanceof AppError, 'expected an AppError');
  assert.equal(error.statusCode, 403);
  assert.equal(error.code, 'FORBIDDEN');
  assert.equal(error.message, 'This request origin is not allowed.');
});
