/**
 * Test-fixture environment for unit tests.
 *
 * Values are non-production placeholders that satisfy the server env schema; they
 * are never real credentials. Applied before any `env.*` property is read (the
 * schema validates lazily on first access).
 */
export function applyTestEnv(): void {
  // Next.js types declare NODE_ENV readonly; the cast only affects this test fixture.
  const env = process.env as Record<string, string | undefined>;
  env.NODE_ENV ??= 'test';
  process.env.APP_ORIGIN ??= 'http://localhost:3000';
  process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/careflow_test?replicaSet=rs0';
  process.env.MONGODB_DB ??= 'careflow_test';
  process.env.JWT_ACCESS_SECRET ??= 'careflow-unit-test-access-secret-0123456789abcdef';
  process.env.JWT_ACCESS_TTL ??= '15m';
  process.env.REFRESH_TOKEN_TTL_DAYS ??= '30';
  process.env.COOKIE_NAME ??= 'careflow_refresh';
}
