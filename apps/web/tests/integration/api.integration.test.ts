import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { AuditLog } from '../../src/server/modules/audit/audit-log.model';
import { Department } from '../../src/server/modules/departments/department.model';
import { Session } from '../../src/server/modules/auth/session.model';
import { PatientProfile } from '../../src/server/modules/patients/patient-profile.model';
import { User } from '../../src/server/modules/users/user.model';

/**
 * End-to-end verification of the migrated Route Handlers.
 *
 * Boots the real Next.js server (`next dev`) on a random-ish port, points it at the
 * local replica-set MongoDB, and exercises the public HTTP surface: health, auth,
 * session rotation, department CRUD, RBAC, origin protection and rate limiting.
 */
const WEB_DIR = path.resolve(import.meta.dirname, '..', '..');
const REPO_ROOT = path.resolve(WEB_DIR, '..', '..');
const NEXT_BIN_CANDIDATES = [
  path.join(REPO_ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'),
  path.join(WEB_DIR, 'node_modules', 'next', 'dist', 'bin', 'next'),
];
const PORT = Number(process.env.TEST_SERVER_PORT ?? 3117);
const BASE = `http://127.0.0.1:${PORT}`;

const MONGODB_URI = 'mongodb://127.0.0.1:27017/careflow_integration?replicaSet=rs0';
const MONGODB_DB = 'careflow_integration';
const COOKIE_NAME = 'careflow_refresh';

const ADMIN_EMAIL = 'admin.integration@example.test';
const ADMIN_PASSWORD = 'IntegrationAdmin!2345';
const PATIENT_EMAIL = 'patient.integration@example.test';
const PATIENT_PASSWORD = 'IntegrationPatient!2345';

let server: ChildProcess | undefined;

type ApiResult = {
  status: number;
  body: any;
  setCookie: string[];
  headers: Headers;
};

async function call(
  method: string,
  pathName: string,
  options: { body?: unknown; headers?: Record<string, string> } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${BASE}${pathName}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = text;
    }
  }
  return { status: response.status, body, setCookie: response.headers.getSetCookie(), headers: response.headers };
}

function refreshCookieFrom(setCookie: string[]): string | undefined {
  const header = setCookie.find((value) => value.startsWith(`${COOKIE_NAME}=`));
  return header?.slice(`${COOKIE_NAME}=`.length).split(';')[0];
}

async function waitForServer(timeoutMs = 180_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/api/health/live`);
      if (response.status === 200) return;
      lastError = new Error(`status ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Next.js server did not become ready: ${String(lastError)}`);
}

function stopServer(): void {
  if (!server?.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    server.kill('SIGTERM');
  }
}

let adminToken = '';
let patientToken = '';
let createdDepartmentId = '';
let inactiveDepartmentId = '';

before(async () => {
  const nextBin = NEXT_BIN_CANDIDATES.find((candidate) => existsSync(candidate));
  assert.ok(nextBin, `next binary not found in any of: ${NEXT_BIN_CANDIDATES.join(', ')}`);

  // Reset the database and rebuild schema indexes BEFORE the server starts, so the
  // index assertions below cannot race with Mongoose's automatic index creation.
  // syncIndexes() (not createIndexes()) also drops any stale index left behind by a
  // previous run whose options no longer match the schema.
  await mongoose.connect(MONGODB_URI, { dbName: MONGODB_DB });
  await mongoose.connection.dropDatabase();
  await Promise.all([
    User.syncIndexes(),
    Session.syncIndexes(),
    Department.syncIndexes(),
    PatientProfile.syncIndexes(),
  ]);

  await User.create({
    fullName: 'Integration Admin',
    email: ADMIN_EMAIL,
    passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 12),
    role: 'admin',
    status: 'active',
  });

  server = spawn(process.execPath, [nextBin, 'dev', '--port', String(PORT)], {
    cwd: WEB_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      APP_ORIGIN: BASE,
      MONGODB_URI,
      MONGODB_DB,
      JWT_ACCESS_SECRET: 'careflow-integration-test-secret-0123456789abcdef',
      JWT_ACCESS_TTL: '15m',
      REFRESH_TOKEN_TTL_DAYS: '30',
      COOKIE_NAME,
      COOKIE_SECURE: 'false',
      COOKIE_SAME_SITE: 'lax',
      LOG_LEVEL: 'info',
      NEXT_TELEMETRY_DISABLED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (chunk: Buffer) => process.stdout.write(`[next] ${chunk.toString()}`));
  server.stderr?.on('data', (chunk: Buffer) => process.stderr.write(`[next:err] ${chunk.toString()}`));
  server.on('error', (error) => process.stderr.write(`[next:spawn] ${error.message}\n`));
  server.on('exit', (code, signal) => process.stderr.write(`[next:exit] code=${code} signal=${signal}\n`));

  await waitForServer();
});

after(async () => {
  stopServer();
  try {
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  } catch (error) {
    console.error('integration teardown: could not drop test database', error);
  }
  try {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  } catch {
    // ignore: the connection may already be closing
  }
});

test('health: /api/health/live responds200', async () => {
  const result = await call('GET', '/api/health/live');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { success: true, data: { status: 'live' }, meta: {} });
});

test('health: /api/health/ready reports a connected database', async () => {
  const result = await call('GET', '/api/health/ready');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    success: true,
    data: { status: 'ready', database: 'connected' },
    meta: {},
  });
});

test('health: legacy Express paths /health/live and /health/ready still respond', async () => {
  const live = await call('GET', '/health/live');
  assert.equal(live.status, 200);
  assert.deepEqual(live.body, { success: true, data: { status: 'live' }, meta: {} });

  const ready = await call('GET', '/health/ready');
  assert.equal(ready.status, 200);
  assert.equal(ready.body.success, true);
  assert.equal(ready.body.data.status, 'ready');
});

test('register: creates a patient account and returns a session cookie', async () => {
  const result = await call('POST', '/api/v1/auth/register', {
    body: { fullName: 'Integration Patient', email: PATIENT_EMAIL, password: PATIENT_PASSWORD },
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.success, true);
  assert.equal(result.body.data.user.role, 'patient');
  assert.equal(result.body.data.user.status, 'active');
  assert.match(result.body.data.user.patientNumber ?? '', /^PAT-\d{4}-[A-F0-9]{10}$/);
  assert.ok(typeof result.body.data.accessToken === 'string');

  const cookie = refreshCookieFrom(result.setCookie);
  assert.ok(cookie, 'refresh cookie must be set');
  const cookieHeader = result.setCookie.find((value) => value.startsWith(`${COOKIE_NAME}=`))!;
  assert.match(cookieHeader, /HttpOnly/i);
  assert.match(cookieHeader, /Path=\/api\/v1\/auth/i);
});

test('register: ignores a client-supplied staff role', async () => {
  const result = await call('POST', '/api/v1/auth/register', {
    body: {
      fullName: 'Role Escalation Attempt',
      email: 'role.escalation@example.test',
      password: PATIENT_PASSWORD,
      role: 'admin',
    },
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.data.user.role, 'patient');
});

test('register: duplicate email is rejected with 409', async () => {
  const result = await call('POST', '/api/v1/auth/register', {
    body: { fullName: 'Duplicate Patient', email: PATIENT_EMAIL, password: PATIENT_PASSWORD },
  });
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'DUPLICATE_RESOURCE');
});

test('register: validation failures return 422 with field errors', async () => {
  const missingContact = await call('POST', '/api/v1/auth/register', {
    body: { fullName: 'No Contact', password: PATIENT_PASSWORD },
  });
  assert.equal(missingContact.status, 422);
  assert.equal(missingContact.body.error.code, 'VALIDATION_ERROR');
  assert.ok(missingContact.body.error.fieldErrors.email, 'a contact method is required');

  const missingPassword = await call('POST', '/api/v1/auth/register', {
    body: { fullName: 'No Password', email: 'no.password@example.test' },
  });
  assert.equal(missingPassword.status, 422);
  assert.ok(missingPassword.body.error.fieldErrors.password, 'a password is required');
});

test('login: rejects a wrong password with 401', async () => {
  const result = await call('POST', '/api/v1/auth/login', {
    body: { identifier: PATIENT_EMAIL, password: 'definitely-not-the-password' },
  });
  assert.equal(result.status, 401);
  assert.equal(result.body.error.code, 'INVALID_CREDENTIALS');
});

test('login: returns an access token that authorizes /me', async () => {
  const result = await call('POST', '/api/v1/auth/login', {
    body: { identifier: PATIENT_EMAIL, password: PATIENT_PASSWORD },
  });
  assert.equal(result.status, 200);
  patientToken = result.body.data.accessToken;
  assert.ok(patientToken);

  const me = await call('GET', '/api/v1/auth/me', { headers: { authorization: `Bearer ${patientToken}` } });
  assert.equal(me.status, 200);
  assert.equal(me.body.data.user.email, PATIENT_EMAIL);
  assert.equal(me.body.data.user.role, 'patient');
  assert.equal(me.body.data.user.passwordHash, undefined, 'password hash must never be serialized');
});

test('login: admin account created by the seed workflow can authenticate', async () => {
  const result = await call('POST', '/api/v1/auth/login', {
    body: { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  assert.equal(result.status, 200);
  adminToken = result.body.data.accessToken;
  assert.equal(result.body.data.user.role, 'admin');
});

test('me: missing or malformed bearer tokens are rejected with 401', async () => {
  const anonymous = await call('GET', '/api/v1/auth/me');
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.body.error.code, 'UNAUTHENTICATED');

  const garbage = await call('GET', '/api/v1/auth/me', { headers: { authorization: 'Bearer not-a-jwt' } });
  assert.equal(garbage.status, 401);
  assert.equal(garbage.body.error.code, 'UNAUTHENTICATED');
});

test('refresh: rotates the refresh token', async () => {
  const login = await call('POST', '/api/v1/auth/login', {
    body: { identifier: PATIENT_EMAIL, password: PATIENT_PASSWORD },
  });
  const firstCookie = refreshCookieFrom(login.setCookie)!;
  assert.ok(firstCookie);

  const refreshed = await call('POST', '/api/v1/auth/refresh', { headers: { cookie: `${COOKIE_NAME}=${firstCookie}` } });
  assert.equal(refreshed.status, 200);
  assert.ok(refreshed.body.data.accessToken);
  const secondCookie = refreshCookieFrom(refreshed.setCookie)!;
  assert.ok(secondCookie);
  assert.notEqual(secondCookie, firstCookie, 'refresh token must rotate');

  // The rotated-out token must no longer be usable (single-use refresh tokens).
  const replay = await call('POST', '/api/v1/auth/refresh', { headers: { cookie: `${COOKIE_NAME}=${firstCookie}` } });
  assert.equal(replay.status, 401);
  assert.equal(replay.body.error.code, 'UNAUTHENTICATED');

  // Keep a valid cookie for the logout test below.
  rotatedCookie = secondCookie;
});

let rotatedCookie = '';

test('logout: revokes the session and clears the cookie', async () => {
  assert.ok(rotatedCookie);
  const logout = await call('POST', '/api/v1/auth/logout', { headers: { cookie: `${COOKIE_NAME}=${rotatedCookie}` } });
  assert.equal(logout.status, 200);
  assert.equal(logout.body.data.message, 'Signed out successfully.');

  const afterLogout = refreshCookieFrom(logout.setCookie);
  assert.equal(afterLogout, '', 'cookie must be cleared');

  const replay = await call('POST', '/api/v1/auth/refresh', { headers: { cookie: `${COOKIE_NAME}=${rotatedCookie}` } });
  assert.equal(replay.status, 401);
});

test('departments: public listing works without authentication', async () => {
  const result = await call('GET', '/api/v1/departments');
  assert.equal(result.status, 200);
  assert.ok(Array.isArray(result.body.data.items));
  assert.equal(typeof result.body.data.pagination.page, 'number');
  assert.equal(typeof result.body.data.pagination.total, 'number');
});

test('departments: creating without a session is rejected with 401', async () => {
  const result = await call('POST', '/api/v1/departments', { body: { name: 'Anonymous Department' } });
  assert.equal(result.status, 401);
  assert.equal(result.body.error.code, 'UNAUTHENTICATED');
});

test('departments: creating as a patient is rejected with 403', async () => {
  const result = await call('POST', '/api/v1/departments', {
    headers: { authorization: `Bearer ${patientToken}` },
    body: { name: 'Patient Department' },
  });
  assert.equal(result.status, 403);
  assert.equal(result.body.error.code, 'FORBIDDEN');
});

test('departments: admin can create a department (with audit log)', async () => {
  const result = await call('POST', '/api/v1/departments', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { name: 'General Medicine', description: 'Core internal medicine department' },
  });
  assert.equal(result.status, 201);
  const department = result.body.data.department;
  createdDepartmentId = String(department._id);
  assert.equal(department.name, 'General Medicine');
  assert.equal(department.slug, 'general-medicine');
  assert.equal(department.isActive, true);

  const audits = await AuditLog.find({ action: 'department.created', resourceId: createdDepartmentId }).lean();
  assert.equal(audits.length, 1, 'department creation must be audited in the same transaction');
  assert.equal(audits[0]?.summary?.name, 'General Medicine');
});

test('departments: duplicate names are rejected with 409 (unique slug)', async () => {
  const result = await call('POST', '/api/v1/departments', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { name: 'General Medicine' },
  });
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'DUPLICATE_RESOURCE');
});

test('departments: admin can update name and active status', async () => {
  const update = await call('PATCH', `/api/v1/departments/${createdDepartmentId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { name: 'General Medicine & Care', isActive: false },
  });
  assert.equal(update.status, 200);
  assert.equal(update.body.data.department.name, 'General Medicine & Care');
  assert.equal(update.body.data.department.slug, 'general-medicine-care');
  assert.equal(update.body.data.department.isActive, false);

  const audits = await AuditLog.find({ action: 'department.updated', resourceId: createdDepartmentId }).lean();
  assert.equal(audits.length, 1, 'department update must be audited');
});

test('departments: patients cannot update departments', async () => {
  const result = await call('PATCH', `/api/v1/departments/${createdDepartmentId}`, {
    headers: { authorization: `Bearer ${patientToken}` },
    body: { name: 'Hijacked Name' },
  });
  assert.equal(result.status, 403);
  assert.equal(result.body.error.code, 'FORBIDDEN');
});

test('departments: inactive records are hidden from the public list', async () => {
  const adminCreate = await call('POST', '/api/v1/departments', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { name: 'Temporarily Closed Wing', isActive: false },
  });
  assert.equal(adminCreate.status, 201);
  inactiveDepartmentId = String(adminCreate.body.data.department._id);
  assert.equal(adminCreate.body.data.department.isActive, false);

  const anonymous = await call('GET', '/api/v1/departments?limit=100');
  assert.equal(anonymous.status, 200);
  const publicIds = anonymous.body.data.items.map((item: { _id: string }) => String(item._id));
  assert.ok(!publicIds.includes(inactiveDepartmentId), 'inactive department must not be public');
  assert.ok(!publicIds.includes(createdDepartmentId), 'inactive department must not be public');

  const asAdmin = await call('GET', '/api/v1/departments?limit=100&includeInactive=true', {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(asAdmin.status, 200);
  const adminIds = asAdmin.body.data.items.map((item: { _id: string }) => String(item._id));
  assert.ok(adminIds.includes(inactiveDepartmentId));

  const asPatient = await call('GET', '/api/v1/departments?limit=100&includeInactive=true', {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(asPatient.status, 200);
  const patientIds = asPatient.body.data.items.map((item: { _id: string }) => String(item._id));
  assert.ok(!patientIds.includes(inactiveDepartmentId), 'patients must not see inactive departments');
});

test('departments: invalid identifiers return 400', async () => {
  const result = await call('PATCH', '/api/v1/departments/not-an-object-id', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { name: 'Whatever' },
  });
  assert.equal(result.status, 400);
  assert.equal(result.body.error.code, 'VALIDATION_ERROR');
});

test('auth: forgot-password stays an explicit 501 (not faked)', async () => {
  const result = await call('POST', '/api/v1/auth/forgot-password', { body: { identifier: PATIENT_EMAIL } });
  assert.equal(result.status, 501);
  assert.equal(result.body.error.code, 'PASSWORD_RESET_NOT_CONFIGURED');
});

test('security: a foreign Origin header is rejected with 403', async () => {
  const result = await call('POST', '/api/v1/auth/login', {
    headers: { origin: 'https://evil.example' },
    body: { identifier: PATIENT_EMAIL, password: PATIENT_PASSWORD },
  });
  assert.equal(result.status, 403);
  assert.equal(result.body.error.code, 'FORBIDDEN');
});

test('security: model unique indexes are intact', async () => {
  const userIndexes = await User.collection.indexes();
  const userEmail = userIndexes.find((index) => index.key && (index.key as any).email === 1);
  const userPhone = userIndexes.find((index) => index.key && (index.key as any).phone === 1);
  assert.ok(userEmail?.unique, 'User.email must be uniquely indexed');
  assert.ok(userPhone?.unique, 'User.phone must be uniquely indexed');

  const sessionIndexes = await Session.collection.indexes();
  const tokenIndex = sessionIndexes.find((index) => index.key && (index.key as any).refreshTokenHash === 1);
  assert.ok(tokenIndex?.unique, 'Session.refreshTokenHash must be uniquely indexed');

  const departmentIndexes = await Department.collection.indexes();
  const slugIndex = departmentIndexes.find((index) => index.key && (index.key as any).slug === 1);
  assert.ok(slugIndex?.unique, 'Department.slug must be uniquely indexed');
});

test('security: auth endpoints are rate limited (429 after the window is exhausted)', async () => {
  const headers = { 'x-forwarded-for': '198.51.100.77' };
  let limited = 0;
  let allowed = 0;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const result = await call('POST', '/api/v1/auth/forgot-password', { headers, body: { identifier: PATIENT_EMAIL } });
    if (result.status === 429) {
      limited += 1;
      assert.equal(result.body.error.code, 'RATE_LIMITED');
    } else {
      allowed += 1;
      assert.equal(result.status, 501, 'unlimited requests still answer with the honest 501');
    }
  }
  assert.ok(allowed >= 5, `expected some requests to pass before throttling, got ${allowed}`);
  assert.ok(limited > 0, 'expected the rate limiter to engage');
});
