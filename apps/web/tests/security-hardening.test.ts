import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { getRefreshCookieOptions } from '../src/server/modules/auth/auth-cookies';
import { parseServerEnv } from '../src/server/config/env';
import { buildContentSecurityPolicy, parseCspExtraImageOrigins } from '../src/server/security/content-security-policy';
import { getSecurityHeaders } from '../src/server/security/security-headers';

const validEnvironment = {
  APP_ORIGIN: 'http://localhost:3000',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/careflow_test',
  JWT_ACCESS_SECRET: 'not-a-real-test-secret-with-more-than-32-characters',
};

function productionEnvironment(overrides: Record<string, string | undefined> = {}) {
  return {
    ...validEnvironment,
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://careflow.example',
    MEDICAL_UPLOAD_DIR: join(tmpdir(), 'careflow-private-medical-volume'),
    MEDICAL_UPLOAD_STORAGE_DURABLE: 'true',
    RATE_LIMIT_SINGLE_INSTANCE: 'true',
    RATE_LIMIT_EXTERNAL_SHARED: 'false',
    ...overrides,
  };
}

test('production refresh cookies are Secure and retain restrictive attributes and TTL', () => {
  const parsed = parseServerEnv(productionEnvironment());
  assert.equal(parsed.COOKIE_SECURE, true);
  const cookie = getRefreshCookieOptions(parsed, parsed.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60);
  assert.equal(cookie.secure, true);
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, 'lax');
  assert.equal(cookie.path, '/api/v1/auth');
  assert.equal(cookie.maxAge, 30 * 24 * 60 * 60);
});

test('production rejects an explicit insecure cookie override', () => {
  assert.throws(
    () => parseServerEnv(productionEnvironment({ COOKIE_SECURE: 'false' })),
    /COOKIE_SECURE/,
  );
});

test('development keeps HTTP-compatible cookies unless Secure was explicitly enabled', () => {
  const parsed = parseServerEnv(validEnvironment);
  assert.equal(parsed.COOKIE_SECURE, false);
  const cookie = getRefreshCookieOptions(parsed, 600);
  assert.equal(cookie.secure, false);
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, 'lax');
  assert.equal(cookie.path, '/api/v1/auth');
  assert.equal(cookie.maxAge, 600);
});

test('SameSite=None is rejected when Secure cookies are disabled', () => {
  assert.throws(
    () => parseServerEnv({ ...validEnvironment, COOKIE_SAME_SITE: 'none' }),
    /COOKIE_SAME_SITE/,
  );
});

test('production environment requires HTTPS, private durable storage and a declared limiter mode', () => {
  assert.throws(
    () => parseServerEnv(productionEnvironment({ APP_ORIGIN: 'http://careflow.example' })),
    /APP_ORIGIN/,
  );
  assert.throws(
    () => parseServerEnv(productionEnvironment({ MEDICAL_UPLOAD_DIR: join(process.cwd(), 'public', 'medical') })),
    /MEDICAL_UPLOAD_DIR/,
  );
  assert.throws(
    () => parseServerEnv(productionEnvironment({ MEDICAL_UPLOAD_STORAGE_DURABLE: 'false' })),
    /MEDICAL_UPLOAD_STORAGE_DURABLE/,
  );
  assert.throws(
    () => parseServerEnv(productionEnvironment({ RATE_LIMIT_SINGLE_INSTANCE: 'false' })),
    /RATE_LIMIT_SINGLE_INSTANCE/,
  );
  assert.throws(
    () => parseServerEnv(productionEnvironment({ SSLCOMMERZ_SANDBOX: 'false' })),
    /SSLCOMMERZ_SANDBOX/,
  );
});

test('extra CSP image origins must be exact HTTPS origins', () => {
  assert.deepEqual(
    parseCspExtraImageOrigins('https://profiles.example,https://images.example:8443'),
    ['https://profiles.example', 'https://images.example:8443'],
  );
  assert.throws(() => parseCspExtraImageOrigins('http://profiles.example'));
  assert.throws(() => parseCspExtraImageOrigins('https://profiles.example/path'));
  assert.throws(() => parseCspExtraImageOrigins('https://*.example'));
});

test('production CSP uses a nonce and narrow service allowlists', () => {
  const policy = buildContentSecurityPolicy('dGVzdC1ub25jZQ==', true, ['https://profiles.example']);
  assert.match(policy, /script-src 'self' 'nonce-dGVzdC1ub25jZQ==' 'strict-dynamic'/);
  assert.match(policy, /style-src-attr 'unsafe-inline'/);
  assert.match(policy, /https:\/\/sandbox\.sslcommerz\.com/);
  assert.match(policy, /https:\/\/\*\.zoom\.us/);
  assert.match(policy, /https:\/\/profiles\.example/);
  assert.match(policy, /upgrade-insecure-requests/);
  assert.doesNotMatch(policy, /script-src[^;]*'unsafe-inline'|'unsafe-eval'|default-src \*/);
});

test('non-production CSP does not force HTTPS upgrades', () => {
  assert.doesNotMatch(buildContentSecurityPolicy('nonce', false), /upgrade-insecure-requests/);
});

test('security headers include HSTS only in production', () => {
  const development = getSecurityHeaders(false);
  const production = getSecurityHeaders(true);
  assert.ok(development.some((header) => header.key === 'X-Content-Type-Options' && header.value === 'nosniff'));
  assert.equal(development.some((header) => header.key === 'Strict-Transport-Security'), false);
  assert.ok(production.some((header) => header.key === 'Strict-Transport-Security'));
  assert.ok(production.some((header) => header.key === 'X-Frame-Options' && header.value === 'DENY'));
});
