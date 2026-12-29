import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { AuditLog } from '../../src/server/modules/audit/audit-log.model';
import { Department } from '../../src/server/modules/departments/department.model';
import { Session } from '../../src/server/modules/auth/session.model';
import { PatientProfile } from '../../src/server/modules/patients/patient-profile.model';
import { User } from '../../src/server/modules/users/user.model';
import { Invitation } from '../../src/server/modules/users/invitation.model';
import { DoctorProfile } from '../../src/server/modules/doctors/doctor-profile.model';
import { DoctorSchedule } from '../../src/server/modules/schedules/doctor-schedule.model';
import { DoctorSlot } from '../../src/server/modules/schedules/doctor-slot.model';
import { Appointment } from '../../src/server/modules/appointments/appointment.model';
import { Bill } from '../../src/server/modules/billing/bill.model';
import { QueueCounter } from '../../src/server/modules/appointments/queue-counter.model';
import { ScheduleException } from '../../src/server/modules/schedules/schedule-exception.model';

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

/**
 * Next's dev server uses a project-wide lock (`.next/dev/lock`). A leftover or
 * developer-run `next dev` (commonly on the default port 3000) holds it, which
 * makes the suite's own server refuse to start and every test fail with
 * "server did not become ready". Before booting, when that lock is present,
 * stop any Node dev listener on the test port or the default dev port 3000 so
 * the suite owns its build cache, then clear the lock.
 */
function stopForeignDevServers(): void {
  const lockPath = path.join(WEB_DIR, '.next', 'dev', 'lock');
  if (!existsSync(lockPath)) return;
  process.stdout.write('[api:test] leftover Next dev lock detected; clearing\n');

  const killPid = (pid: string): void => {
    try {
      execSync(`taskkill /pid ${pid} /f`, { stdio: 'ignore' });
      process.stdout.write(`[api:test] stopped leftover Next dev server PID ${pid}\n`);
    } catch {
      // already exited
    }
  };

  if (process.platform === 'win32') {
    try {
      const netstat = execSync('netstat -ano', { encoding: 'utf8' });
      const ports = new Set([String(PORT), '3000']);
      for (const line of netstat.split(/\r?\n/)) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 5 || parts[3] !== 'LISTENING') continue;
        const local = parts[1];
        const pid = parts[parts.length - 1];
        if (!local || !ports.has(local.slice(local.lastIndexOf(':') + 1))) continue;
        let image = '';
        try {
          image = execSync(`tasklist /fi "PID eq ${pid}" /fo csv /nh`, { encoding: 'utf8' });
        } catch {
          continue;
        }
        if (/node\.exe/i.test(image)) {
          process.stdout.write(`[api:test] stopping leftover dev server PID ${pid}\n`);
          killPid(pid);
        }
      }
    } catch {
      // fall through and clear the lock below
    }
  }

  try {
    rmSync(lockPath, { force: true });
  } catch {
    // If another process still holds it, the spawn will fail loudly.
  }
}

const MONGODB_URI = 'mongodb://127.0.0.1:27017/careflow_integration?replicaSet=rs0';
const MONGODB_DB = 'careflow_integration';
const COOKIE_NAME = 'careflow_refresh';

const ADMIN_EMAIL = 'admin.integration@example.test';
const ADMIN_PASSWORD = 'IntegrationAdmin!2345';
const PATIENT_EMAIL = 'patient.integration@example.test';
const PATIENT_PASSWORD = 'IntegrationPatient!2345';
const DOCTOR_PASSWORD = 'NewDoctor!2345';
const RECEPTIONIST_PASSWORD = 'NewReceptionist!2345';

let invitedDoctorToken = '';
let invitedDoctorEmail = '';
let invitedReceptionistToken = '';
let invitedThirdToken = '';
let secondAdminId = '';

/**
 * The auth rate limiter shares one fixed window (20 requests / 15 minutes) per
 * client across register, login, refresh, forgot-password and
 * accept-invitation. The Prompt 3 block runs after the earlier tests have
 * consumed most of that window, so its rate-limited calls present their own
 * client address (Next.js preserves an incoming x-forwarded-for header) and
 * therefore their own bucket.
 */
const PROMPT3_CLIENT = { 'x-forwarded-for': '203.0.113.50, 10.0.0.1' };

/** Prompt 4: doctor profile management fixtures created through the API. */
let cardiologyId = '';
let neurologyId = '';
let doctorProfileId = '';
let secondProfileId = '';
let doctorUserId = '';
let secondDoctorUserId = '';

/** Prompt 5: patient profile fixtures captured from the registration flow. */
let registeredPatientNumber = '';
let patientProfileId = '';

/** Prompt 7: weekly schedule fixtures and clients (fresh rate-limit bucket). */
const PROMPT7_CLIENT = { 'x-forwarded-for': '203.0.113.70, 10.0.0.1' };
let doctorToken = '';
let receptionistToken = '';
let scheduleId = '';
let scheduleIdWednesday = '';
let doctorScheduleId = '';
let otherScheduleId = '';
let replacementScheduleId = '';

/** Prompt 8: schedule exception fixtures (hospital timezone Asia/Dhaka = UTC+06:00). */
let fullDayExceptionId = '';
let rangeExceptionId = '';
let offsetExceptionId = '';
let doctorExceptionId = '';
let otherExceptionId = '';

/**
 * Prompt 9: slot generation fixtures. All dates are hospital-local (UTC+06:00):
 * 2027-06-14 is a Monday, 2027-06-15 Tuesday, 2027-06-16 Wednesday,
 * 2027-06-18 Friday, 2027-06-19 Saturday, 2027-06-20 Sunday.
 */
let slotScheduleId = '';
let saturdayScheduleId = '';
let sundayScheduleId = '';
let tuesdayExceptionId = '';
let wednesdayExceptionId = '';
let boundaryExceptionId = '';
let bookedSlotStartsAt = '';
let bookedAppointmentId = '';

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
  const headers: Record<string, string> = {
    'x-forwarded-for': '203.0.113.1, 10.0.0.1',
    ...(options.headers ?? {}),
  };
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
    // The Invitation collection is new in Prompt 3: create (never sync/drop)
    // its indexes before the server starts so Mongoose's automatic index
    // creation cannot race with the tests below.
    Invitation.createIndexes(),
    // Prompt 4: same treatment for the (already existing) DoctorProfile
    // collection, which the test suite did not touch before.
    DoctorProfile.createIndexes(),
    // Prompt 7: DoctorSchedule is new — pre-create its lookup index and the
    // partial unique index (one ACTIVE schedule per doctor/weekday) before the
    // server starts. createIndexes(), never syncIndexes().
    DoctorSchedule.createIndexes(),
    // Prompt 8: same treatment for the ScheduleException collection.
    ScheduleException.createIndexes(),
    // Prompt 9: DoctorSlot carries the unique { doctorId, startsAt } index
    // that makes slot generation idempotent. createIndexes(), never syncIndexes().
    DoctorSlot.createIndexes(),
  ]);

  await User.create({
    fullName: 'Integration Admin',
    email: ADMIN_EMAIL,
    passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 12),
    role: 'admin',
    status: 'active',
  });

  stopForeignDevServers();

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
      TRUSTED_PROXY_HOPS: '1',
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

  const doctorIndexes = await DoctorProfile.collection.indexes();
  const doctorUserIndex = doctorIndexes.find((index) => index.key && (index.key as any).userId === 1);
  const doctorCodeIndex = doctorIndexes.find((index) => index.key && (index.key as any).doctorCode === 1);
  assert.ok(doctorUserIndex?.unique, 'DoctorProfile.userId must be uniquely indexed');
  assert.ok(doctorCodeIndex?.unique, 'DoctorProfile.doctorCode must be uniquely indexed');

  const scheduleIndexes = await DoctorSchedule.collection.indexes();
  const scheduleLookup = scheduleIndexes.find((index) => index.key && (index.key as any).isActive === 1 && (index.key as any).weekday === 1);
  assert.ok(scheduleLookup, 'DoctorSchedule must be indexed by { doctorId, weekday, isActive }');
  const scheduleActiveUnique = scheduleIndexes.find((index) => index.unique && index.key && (index.key as any).doctorId === 1 && (index.key as any).weekday === 1);
  assert.ok(scheduleActiveUnique, 'DoctorSchedule must allow only one ACTIVE schedule per doctor/weekday');
  assert.equal((scheduleActiveUnique as any)?.partialFilterExpression?.isActive, true, 'the uniqueness must be partial (active rows only)');

  const exceptionIndexes = await ScheduleException.collection.indexes();
  const exceptionLookup = exceptionIndexes.find((index) => index.key && (index.key as any).doctorId === 1 && (index.key as any).startsAt === 1 && (index.key as any).endsAt === 1);
  assert.ok(exceptionLookup, 'ScheduleException must be indexed by { doctorId, startsAt, endsAt }');

  const slotIndexes = await DoctorSlot.collection.indexes();
  const slotUnique = slotIndexes.find((index) => index.unique && index.key && (index.key as any).doctorId === 1 && (index.key as any).startsAt === 1 && (index.key as any).status === undefined);
  assert.ok(slotUnique, 'DoctorSlot must uniquely index { doctorId, startsAt }');
  assert.equal(slotUnique?.name, 'uniq_doctor_slot_start', 'the unique index keeps the architecture name');
  const slotLookup = slotIndexes.find((index) => index.key && (index.key as any).doctorId === 1 && (index.key as any).startsAt === 1 && (index.key as any).status === 1);
  assert.ok(slotLookup, 'DoctorSlot must be indexed by { doctorId, startsAt, status }');
});

test('security: auth endpoints are rate limited (429 after the window is exhausted)', async () => {
  const headers = { 'x-forwarded-for': '198.51.100.77, 10.0.0.1' };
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
// ---------------------------------------------------------------------------
// Prompt 3: staff invitations and user management
// ---------------------------------------------------------------------------

test('users: unauthenticated access is rejected with 401', async () => {
  const result = await call('GET', '/api/v1/users');
  assert.equal(result.status, 401);
  assert.equal(result.body.error.code, 'UNAUTHENTICATED');
});

test('users: non-admin access is rejected with 403', async () => {
  const result = await call('GET', '/api/v1/users', { headers: { authorization: `Bearer ${patientToken}` } });
  assert.equal(result.status, 403);
  assert.equal(result.body.error.code, 'FORBIDDEN');
});

test('users: invalid role or status filters return 400', async () => {
  const badRole = await call('GET', '/api/v1/users?role=nope', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(badRole.status, 400);
  assert.equal(badRole.body.error.code, 'VALIDATION_ERROR');
  const badStatus = await call('GET', '/api/v1/users?status=bogus', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(badStatus.status, 400);
  assert.equal(badStatus.body.error.code, 'VALIDATION_ERROR');
});

test('users: admin lists users (admin, patient, role-attempt patient)', async () => {
  const result = await call('GET', '/api/v1/users?limit=100', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(result.status, 200);
  assert.ok(Array.isArray(result.body.data.items));
  // The seeded admin plus the two patient accounts created by the register tests.
  assert.equal(result.body.data.items.length, 3, 'admin and patient accounts exist');
  assert.equal(result.body.data.pagination.total, 3);
  const emails = result.body.data.items.map((item: { email: string }) => item.email);
  assert.ok(emails.includes(ADMIN_EMAIL));
  assert.ok(emails.includes(PATIENT_EMAIL));
  // Safe public shape: a stable id for the UI (React keys, status toggles) and
  // never any account metadata or credentials.
  for (const item of result.body.data.items as Array<{ id?: string }>) {
    assert.ok(item.id, 'each user item exposes a stable id');
  }
  const serialized = JSON.stringify(result.body);
  for (const forbidden of ['passwordHash', 'lastLoginAt', 'emailVerifiedAt', 'refreshToken', 'accessToken', 'tokenHash']) {
    assert.ok(!serialized.includes(forbidden), `${forbidden} must never be serialized`);
  }
});

test('users: duplicate email is rejected with 409', async () => {
  const result = await call('POST', '/api/v1/users', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fullName: 'Duplicate Invite', email: ADMIN_EMAIL, role: 'doctor' },
  });
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'DUPLICATE_RESOURCE');
});

test('users: invalid roles are rejected with 422', async () => {
  for (const role of ['admin', 'patient']) {
    const result = await call('POST', '/api/v1/users', {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { fullName: 'Bad Role User', email: `bad.${role}@example.test`, role },
    });
    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'VALIDATION_ERROR');
  }
});

test('users: patient cannot invite', async () => {
  const result = await call('POST', '/api/v1/users', {
    headers: { authorization: `Bearer ${patientToken}` },
    body: { fullName: 'Patient Invite', email: 'patient.invite@example.test', role: 'doctor' },
  });
  assert.equal(result.status, 403);
  assert.equal(result.body.error.code, 'FORBIDDEN');
});

test('users: admin invites a Doctor (invited state, hashed single-use token)', async () => {
  const result = await call('POST', '/api/v1/users', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fullName: 'Dr. New Doctor', email: 'new.doctor@example.test', role: 'doctor' },
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.data.user.role, 'doctor');
  assert.equal(result.body.data.user.status, 'invited');
  assert.ok(result.body.data.invitation.previewToken, 'development preview must expose the raw token');
  invitedDoctorToken = result.body.data.invitation.previewToken;
  invitedDoctorEmail = 'new.doctor@example.test';

  const hash = createHash('sha256').update(invitedDoctorToken).digest('hex');
  const invitation = await Invitation.findOne({ tokenHash: hash }).lean();
  assert.ok(invitation, 'invitation must be stored with its sha-256 hash');
  assert.equal(invitation?.usedAt, undefined);
  assert.ok(invitation?.expiresAt.getTime() > Date.now());

  const user = await User.findOne({ email: invitedDoctorEmail }).lean();
  assert.equal(user?.status, 'invited');
  assert.equal(user?.role, 'doctor');
});

test('users: invited account cannot log in before acceptance', async () => {
  const result = await call('POST', '/api/v1/auth/login', {
    headers: PROMPT3_CLIENT,
    body: { identifier: invitedDoctorEmail, password: DOCTOR_PASSWORD },
  });
  assert.equal(result.status, 401);
  assert.equal(result.body.error.code, 'INVALID_CREDENTIALS');
});

test('users: admin invites a Receptionist', async () => {
  const result = await call('POST', '/api/v1/users', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fullName: 'Fr. New Receptionist', email: 'new.receptionist@example.test', role: 'receptionist' },
  });
  assert.equal(result.status, 201);
  invitedReceptionistToken = result.body.data.invitation.previewToken;
});

test('users: admin invites a Third User', async () => {
  const result = await call('POST', '/api/v1/users', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fullName: 'Dr. Third User', email: 'third.user@example.test', role: 'doctor' },
  });
  assert.equal(result.status, 201);
  invitedThirdToken = result.body.data.invitation.previewToken;
});

test('users: expired invitation tokens are rejected', async () => {
  const hash = createHash('sha256').update(invitedThirdToken).digest('hex');
  await Invitation.updateOne({ tokenHash: hash }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const result = await call('POST', '/api/v1/auth/accept-invitation', {
    headers: PROMPT3_CLIENT,
    body: { token: invitedThirdToken, password: DOCTOR_PASSWORD },
  });
  assert.equal(result.status, 401);
  assert.equal(result.body.error.code, 'UNAUTHENTICATED');
});

test('users: invited accounts cannot be activated by a status change', async () => {
  // The third invite's token expired above, so its account is still invited:
  // a PATCH must not move it out of `invited` (only acceptance can).
  const invitedDoc = await User.findOne({ email: 'third.user@example.test' }).lean();
  assert.ok(invitedDoc);
  assert.equal(invitedDoc?.status, 'invited');
  const result = await call('PATCH', `/api/v1/users/${String(invitedDoc?._id)}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'active' },
  });
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'VALIDATION_ERROR');
});

test('users: concurrent invitation acceptance admits exactly one', async () => {
  const body = { token: invitedReceptionistToken, password: RECEPTIONIST_PASSWORD };
  const [first, second] = await Promise.all([
    call('POST', '/api/v1/auth/accept-invitation', { headers: PROMPT3_CLIENT, body }),
    call('POST', '/api/v1/auth/accept-invitation', { headers: PROMPT3_CLIENT, body }),
  ]);
  const statuses = [first.status, second.status].sort();
  assert.deepEqual(statuses, [200, 401], 'exactly one concurrent acceptance must succeed');
});

test('users: accepted invitation activates the account and sets the password', async () => {
  const accept = await call('POST', '/api/v1/auth/accept-invitation', {
    headers: PROMPT3_CLIENT,
    body: { token: invitedDoctorToken, password: DOCTOR_PASSWORD },
  });
  assert.equal(accept.status, 200);
  assert.equal(accept.body.data.user.email, invitedDoctorEmail);
  assert.equal(accept.body.data.user.status, 'active');

  // Reuse of the token is rejected.
  const reuse = await call('POST', '/api/v1/auth/accept-invitation', {
    headers: PROMPT3_CLIENT,
    body: { token: invitedDoctorToken, password: DOCTOR_PASSWORD },
  });
  assert.equal(reuse.status, 401);
  assert.equal(reuse.body.error.code, 'UNAUTHENTICATED');

  // An invalid token is rejected.
  const invalid = await call('POST', '/api/v1/auth/accept-invitation', {
    headers: PROMPT3_CLIENT,
    body: { token: 'not-a-real-token', password: DOCTOR_PASSWORD },
  });
  assert.equal(invalid.status, 401);
  assert.equal(invalid.body.error.code, 'UNAUTHENTICATED');

  // The new doctor can log in with the accepted password.
  const login = await call('POST', '/api/v1/auth/login', {
    headers: PROMPT3_CLIENT,
    body: { identifier: invitedDoctorEmail, password: DOCTOR_PASSWORD },
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.data.user.role, 'doctor');
  assert.ok(refreshCookieFrom(login.setCookie), 'doctor session cookie must be set');
});

test('users: suspend revokes sessions and reactivation does not restore them', async () => {
  // Login as the accepted doctor to obtain a session cookie.
  const login = await call('POST', '/api/v1/auth/login', {
    headers: PROMPT3_CLIENT,
    body: { identifier: invitedDoctorEmail, password: DOCTOR_PASSWORD },
  });
  assert.equal(login.status, 200);
  const cookie = refreshCookieFrom(login.setCookie);
  assert.ok(cookie, 'doctor session cookie must exist');

  const doctorUser = await User.findOne({ email: invitedDoctorEmail }).lean();
  assert.ok(doctorUser);
  const userId = String(doctorUser?._id);
  const suspend = await call('PATCH', `/api/v1/users/${userId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'suspended' },
  });
  assert.equal(suspend.status, 200);
  assert.equal(suspend.body.data.user.status, 'suspended');

  // The existing refresh cookie must no longer work.
  const refreshAfterSuspend = await call('POST', '/api/v1/auth/refresh', { headers: { ...PROMPT3_CLIENT, cookie: `${COOKIE_NAME}=${cookie}` } });
  assert.equal(refreshAfterSuspend.status, 401);
  assert.equal(refreshAfterSuspend.body.error.code, 'UNAUTHENTICATED');

  // Reactivate; the old (revoked) session must stay revoked.
  const reactivate = await call('PATCH', `/api/v1/users/${userId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'active' },
  });
  assert.equal(reactivate.status, 200);
  assert.equal(reactivate.body.data.user.status, 'active');

  const refreshAfterReactivate = await call('POST', '/api/v1/auth/refresh', { headers: { ...PROMPT3_CLIENT, cookie: `${COOKIE_NAME}=${cookie}` } });
  assert.equal(refreshAfterReactivate.status, 401);
});

test('users: self-suspension is rejected', async () => {
  // Create a second admin so the seeded admin is not the last active one;
  // self-suspension is then rejected with 403 (last-admin protection only
  // fires when the target is the sole active admin).
  const user = await User.create({
    fullName: 'Second Admin',
    email: 'second.admin@example.test',
    passwordHash: await bcrypt.hash('Whatever!2345', 12),
    role: 'admin',
    status: 'active',
  });
  secondAdminId = String(user._id);
  const adminDoc = await User.findOne({ email: ADMIN_EMAIL }).lean();
  assert.ok(adminDoc);
  const result = await call('PATCH', `/api/v1/users/${String(adminDoc?._id)}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'suspended' },
  });
  assert.equal(result.status, 403);
  assert.equal(result.body.error.code, 'FORBIDDEN');
});

test('users: status cannot stay the same', async () => {
  const adminDoc = await User.findOne({ email: ADMIN_EMAIL }).lean();
  assert.ok(adminDoc);
  const result = await call('PATCH', `/api/v1/users/${String(adminDoc?._id)}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'active' },
  });
  assert.equal(result.status, 400);
  assert.equal(result.body.error.code, 'VALIDATION_ERROR');
});

test('users: role escalation in PATCH body is rejected with 422', async () => {
  const adminDoc = await User.findOne({ email: ADMIN_EMAIL }).lean();
  assert.ok(adminDoc);
  const result = await call('PATCH', `/api/v1/users/${String(adminDoc?._id)}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'suspended', role: 'admin' },
  });
  assert.equal(result.status, 422);
  assert.equal(result.body.error.code, 'VALIDATION_ERROR');
});

test('users: invalid identifiers return 400', async () => {
  const result = await call('GET', '/api/v1/users/not-an-object-id', {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(result.status, 400);
  assert.equal(result.body.error.code, 'VALIDATION_ERROR');
});

test('users: GET /api/v1/users/:id returns safe user details (no password hash)', async () => {
  const adminDoc = await User.findOne({ email: ADMIN_EMAIL }).lean();
  assert.ok(adminDoc);
  const asPatient = await call('GET', `/api/v1/users/${String(adminDoc?._id)}`, { headers: { authorization: `Bearer ${patientToken}` } });
  assert.equal(asPatient.status, 403);
  const asAdmin = await call('GET', `/api/v1/users/${String(adminDoc?._id)}`, { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(asAdmin.status, 200);
  assert.equal(asAdmin.body.data.user.email, ADMIN_EMAIL);
  assert.equal(asAdmin.body.data.user.passwordHash, undefined, 'password hash must never be serialized');
});

test('users: last active admin account is protected', async () => {
  // The second admin was created by the self-suspension test above.
  assert.ok(secondAdminId, 'a second active admin must exist');
  const adminDoc = await User.findOne({ email: ADMIN_EMAIL }).lean();
  assert.ok(adminDoc);

  // Suspend the second admin (allowed while the seeded admin remains active).
  const suspendSecond = await call('PATCH', `/api/v1/users/${secondAdminId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'suspended' },
  });
  assert.equal(suspendSecond.status, 200);

  // Now the seeded admin is the last active admin: suspending it is rejected.
  const lastAdmin = await call('PATCH', `/api/v1/users/${String(adminDoc?._id)}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'suspended' },
  });
  assert.equal(lastAdmin.status, 409);
  assert.equal(lastAdmin.body.error.code, 'LAST_ADMIN_PROTECTED');
});

test('users: audit logging for invitations and status changes', async () => {
  const invited = await Invitation.findOne({ email: invitedDoctorEmail }).lean();
  assert.ok(invited);
  const inviteAudit = await AuditLog.find({ action: 'user.invited', resourceId: String(invited?.userId) }).lean();
  assert.ok(inviteAudit.length >= 1, 'user.invited must be audited');
  const statusAudits = await AuditLog.find({ action: 'user.status.updated', resourceId: String(invited?.userId) }).lean();
  assert.ok(statusAudits.length >= 1, 'user.status.updated must be audited');
  const acceptAudit = await AuditLog.find({ action: 'user.invitation.accepted', resourceId: String(invited?.userId) }).lean();
  assert.ok(acceptAudit.length >= 1, 'user.invitation.accepted must be audited');
});
// ---------------------------------------------------------------------------
// Prompt 4: doctor profile management
// ---------------------------------------------------------------------------

test('doctors: anonymous listing works and starts empty', async () => {
  const result = await call('GET', '/api/v1/doctors');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.items, []);
  assert.equal(result.body.data.pagination.total, 0);
});

test('doctors: non-admin callers cannot create or update profiles', async () => {
  const create = await call('POST', '/api/v1/doctors', {
    headers: { authorization: `Bearer ${patientToken}` },
    body: { userId: 'aaaaaaaaaaaaaaaaaaaaaaaa', departmentIds: ['bbbbbbbbbbbbbbbbbbbbbbbb'], specialty: 'Nope', consultationFeeMinor: 100 },
  });
  assert.equal(create.status, 403);
  assert.equal(create.body.error.code, 'FORBIDDEN');

  const update = await call('PATCH', '/api/v1/doctors/aaaaaaaaaaaaaaaaaaaaaaaa', {
    headers: { authorization: `Bearer ${patientToken}` },
    body: { isActive: false },
  });
  assert.equal(update.status, 403);
  assert.equal(update.body.error.code, 'FORBIDDEN');
});

test('doctors: admin creates the departments used by doctor profiles', async () => {
  const cardiology = await call('POST', '/api/v1/departments', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { name: 'Cardiology' },
  });
  assert.equal(cardiology.status, 201);
  cardiologyId = String(cardiology.body.data.department._id);

  const neurology = await call('POST', '/api/v1/departments', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { name: 'Neurology' },
  });
  assert.equal(neurology.status, 201);
  neurologyId = String(neurology.body.data.department._id);
});

test('doctors: admin creates a doctor profile linked to a Doctor user', async () => {
  const doctorUser = await User.findOne({ email: 'new.doctor@example.test' }).lean();
  assert.ok(doctorUser, 'the invited-then-accepted doctor from Prompt 3 must exist');
  doctorUserId = String(doctorUser?._id);

  const result = await call('POST', '/api/v1/doctors', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: {
      userId: doctorUserId,
      departmentIds: [cardiologyId],
      specialty: 'Cardiology',
      qualifications: ['MBBS', 'MD (Cardiology)'],
      consultationFeeMinor: 50000,
      bio: 'Experienced cardiologist.',
    },
  });
  assert.equal(result.status, 201);
  const doctor = result.body.data.doctor;
  doctorProfileId = doctor._id;
  assert.match(doctor.doctorCode, /^DOC-\d{4}-[0-9A-F]{10}$/);
  assert.equal(doctor.isActive, true);
  assert.equal(doctor.user.id, doctorUserId);
  assert.equal(doctor.user.fullName, 'Dr. New Doctor');
  assert.equal(doctor.user.email, 'new.doctor@example.test');
  assert.equal(doctor.user.role, 'doctor');
  assert.equal(doctor.user.status, 'active');
  assert.equal(doctor.departmentIds[0].name, 'Cardiology');
  assert.equal(doctor.departmentIds[0].isActive, true);
  assert.equal(doctor.consultationFeeMinor, 50000);
  assert.deepEqual(doctor.qualifications, ['MBBS', 'MD (Cardiology)']);
  assert.equal(doctor.passwordHash, undefined);
});

test('doctors: linking a non-doctor user is rejected', async () => {
  const patient = await User.findOne({ email: PATIENT_EMAIL }).lean();
  assert.ok(patient);
  const result = await call('POST', '/api/v1/doctors', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { userId: String(patient?._id), departmentIds: [cardiologyId], specialty: 'Cardiology', consultationFeeMinor: 100 },
  });
  assert.equal(result.status, 422);
  assert.equal(result.body.error.code, 'VALIDATION_ERROR');
});

test('doctors: unknown or malformed departments are rejected', async () => {
  const unknown = await call('POST', '/api/v1/doctors', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { userId: doctorUserId, departmentIds: ['ffffffffffffffffffffffff'], specialty: 'Cardiology', consultationFeeMinor: 100 },
  });
  assert.equal(unknown.status, 422);
  assert.equal(unknown.body.error.code, 'VALIDATION_ERROR');

  const malformed = await call('POST', '/api/v1/doctors', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { userId: doctorUserId, departmentIds: ['not-an-object-id'], specialty: 'Cardiology', consultationFeeMinor: 100 },
  });
  assert.equal(malformed.status, 422);
  assert.equal(malformed.body.error.code, 'VALIDATION_ERROR');
});

test('doctors: invalid consultation fees are rejected', async () => {
  for (const fee of [-1, 1.5]) {
    const result = await call('POST', '/api/v1/doctors', {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { userId: doctorUserId, departmentIds: [cardiologyId], specialty: 'Cardiology', consultationFeeMinor: fee },
    });
    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'VALIDATION_ERROR');
  }
});

test('doctors: a second profile for the same user is rejected', async () => {
  const result = await call('POST', '/api/v1/doctors', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { userId: doctorUserId, departmentIds: [cardiologyId], specialty: 'Cardiology', consultationFeeMinor: 100 },
  });
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'DUPLICATE_RESOURCE');
});

test('doctors: a profile can be created for an invited Doctor user', async () => {
  const invited = await User.findOne({ email: 'third.user@example.test' }).lean();
  assert.ok(invited, 'the still-invited doctor from Prompt 3 must exist');
  secondDoctorUserId = String(invited?._id);

  const result = await call('POST', '/api/v1/doctors', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { userId: secondDoctorUserId, departmentIds: [neurologyId], specialty: 'Neurology', consultationFeeMinor: 70000 },
  });
  assert.equal(result.status, 201);
  secondProfileId = result.body.data.doctor._id;
  assert.notEqual(secondProfileId, doctorProfileId);
  assert.equal(result.body.data.doctor.user.status, 'invited');
});

test('doctors: admin list supports pagination, search and department filters', async () => {
  const page1 = await call('GET', '/api/v1/doctors?includeInactive=true&limit=1&page=1', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(page1.status, 200);
  assert.equal(page1.body.data.items.length, 1);
  assert.equal(page1.body.data.pagination.total, 2);
  assert.equal(page1.body.data.pagination.pages, 2);

  const search = await call('GET', '/api/v1/doctors?includeInactive=true&search=Third', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(search.status, 200);
  assert.equal(search.body.data.items.length, 1);
  assert.equal(search.body.data.items[0]._id, secondProfileId);

  const noMatch = await call('GET', '/api/v1/doctors?includeInactive=true&search=nobody-here', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(noMatch.body.data.items.length, 0);

  const byDepartment = await call('GET', `/api/v1/doctors?includeInactive=true&departmentId=${cardiologyId}`, { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(byDepartment.body.data.items.length, 1);
  assert.equal(byDepartment.body.data.items[0]._id, doctorProfileId);

  const malformed = await call('GET', '/api/v1/doctors?departmentId=not-an-id', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error.code, 'VALIDATION_ERROR');
});

test('doctors: invalid detail identifiers return 400', async () => {
  const result = await call('GET', '/api/v1/doctors/not-an-object-id', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(result.status, 400);
  assert.equal(result.body.error.code, 'VALIDATION_ERROR');
});

test('doctors: patient-facing listing shows only available doctors', async () => {
  // The invited (non-active) doctor user's profile must not appear for patients,
  // even when the caller asks for includeInactive=true (admin-only flag).
  const asPatient = await call('GET', '/api/v1/doctors?includeInactive=true', { headers: { authorization: `Bearer ${patientToken}` } });
  assert.equal(asPatient.status, 200);
  const patientIds = asPatient.body.data.items.map((item: { _id: string }) => item._id);
  assert.deepEqual(patientIds, [doctorProfileId], 'only the active doctor with an active user and an active department is available');
  assert.equal(asPatient.body.data.items[0].user.email, undefined, 'patient-facing responses must not expose user email');
  assert.equal(asPatient.body.data.items[0].user.status, undefined, 'patient-facing responses must not expose account status');

  const anonymous = await call('GET', '/api/v1/doctors');
  assert.equal(anonymous.status, 200);
  assert.deepEqual(anonymous.body.data.items.map((item: { _id: string }) => item._id), [doctorProfileId]);

  const anonymousDetail = await call('GET', `/api/v1/doctors/${doctorProfileId}`);
  assert.equal(anonymousDetail.status, 200);
  assert.equal(anonymousDetail.body.data.doctor.user.email, undefined);

  const admin = await call('GET', '/api/v1/doctors?includeInactive=true', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(admin.body.data.items.length, 2, 'the admin management list includes the invited user profile');
  assert.equal(admin.body.data.items[0].user.email !== undefined, true, 'admin responses include the linked account details');
});

test('doctors: deactivated profiles disappear from patient-facing views', async () => {
  const deactivate = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: false },
  });
  assert.equal(deactivate.status, 200);
  assert.equal(deactivate.body.data.doctor.isActive, false);

  const asPatient = await call('GET', '/api/v1/doctors', { headers: { authorization: `Bearer ${patientToken}` } });
  assert.ok(!asPatient.body.data.items.some((item: { _id: string }) => item._id === doctorProfileId));

  const detail = await call('GET', `/api/v1/doctors/${doctorProfileId}`, { headers: { authorization: `Bearer ${patientToken}` } });
  assert.equal(detail.status, 404);
  assert.equal(detail.body.error.code, 'NOT_FOUND');

  const adminDetail = await call('GET', `/api/v1/doctors/${doctorProfileId}`, { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(adminDetail.status, 200, 'admins still manage deactivated profiles');

  const reactivate = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: true },
  });
  assert.equal(reactivate.status, 200);
  assert.equal(reactivate.body.data.doctor.isActive, true);
});

test('doctors: suspended linked users disappear from patient-facing views', async () => {
  const suspend = await call('PATCH', `/api/v1/users/${doctorUserId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'suspended' },
  });
  assert.equal(suspend.status, 200);

  const asPatient = await call('GET', '/api/v1/doctors', { headers: { authorization: `Bearer ${patientToken}` } });
  assert.ok(!asPatient.body.data.items.some((item: { _id: string }) => item._id === doctorProfileId));

  const admin = await call('GET', '/api/v1/doctors?includeInactive=true', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.ok(admin.body.data.items.some((item: { _id: string }) => item._id === doctorProfileId), 'admins still manage the profile');

  const reactivate = await call('PATCH', `/api/v1/users/${doctorUserId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'active' },
  });
  assert.equal(reactivate.status, 200);
});

test('doctors: inactive departments remove doctors from patient-facing views', async () => {
  const deactivate = await call('PATCH', `/api/v1/departments/${cardiologyId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: false },
  });
  assert.equal(deactivate.status, 200);

  const asPatient = await call('GET', '/api/v1/doctors', { headers: { authorization: `Bearer ${patientToken}` } });
  assert.ok(!asPatient.body.data.items.some((item: { _id: string }) => item._id === doctorProfileId));

  const admin = await call('GET', '/api/v1/doctors?includeInactive=true', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.ok(admin.body.data.items.some((item: { _id: string }) => item._id === doctorProfileId), 'admins still manage the profile');

  const reactivate = await call('PATCH', `/api/v1/departments/${cardiologyId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: true },
  });
  assert.equal(reactivate.status, 200);
});

test('doctors: admin updates profile fields', async () => {
  const update = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: {
      specialty: 'Interventional Cardiology',
      consultationFeeMinor: 75000,
      bio: 'Updated bio.',
      qualifications: ['MBBS', 'MD', 'DM (Cardiology)'],
    },
  });
  assert.equal(update.status, 200);
  assert.equal(update.body.data.doctor.specialty, 'Interventional Cardiology');
  assert.equal(update.body.data.doctor.consultationFeeMinor, 75000);
  assert.equal(update.body.data.doctor.bio, 'Updated bio.');
  assert.deepEqual(update.body.data.doctor.qualifications, ['MBBS', 'MD', 'DM (Cardiology)']);

  const asPatient = await call('GET', `/api/v1/doctors/${doctorProfileId}`, { headers: { authorization: `Bearer ${patientToken}` } });
  assert.equal(asPatient.status, 200);
  assert.equal(asPatient.body.data.doctor.specialty, 'Interventional Cardiology');
  assert.equal(asPatient.body.data.doctor.consultationFeeMinor, 75000);
});

test('doctors: the user link and doctor code cannot be rewritten', async () => {
  const relink = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { userId: secondDoctorUserId },
  });
  assert.equal(relink.status, 422);
  assert.equal(relink.body.error.code, 'VALIDATION_ERROR');

  const recode = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { doctorCode: 'DOC-2000-0000000000' },
  });
  assert.equal(recode.status, 422);
  assert.equal(recode.body.error.code, 'VALIDATION_ERROR');
});

test('doctors: responses never expose authentication material', async () => {
  const results = await Promise.all([
    call('GET', '/api/v1/doctors?includeInactive=true', { headers: { authorization: `Bearer ${adminToken}` } }),
    call('GET', `/api/v1/doctors/${doctorProfileId}`, { headers: { authorization: `Bearer ${adminToken}` } }),
    call('GET', '/api/v1/doctors', { headers: { authorization: `Bearer ${patientToken}` } }),
    call('GET', `/api/v1/doctors/${doctorProfileId}`, { headers: { authorization: `Bearer ${patientToken}` } }),
  ]);
  for (const result of results) {
    assert.equal(result.status, 200);
    const serialized = JSON.stringify(result.body);
    assert.ok(!serialized.includes('passwordHash'), 'password hash must never be serialized');
    assert.ok(!serialized.includes('refreshToken'), 'refresh tokens must never be serialized');
    assert.ok(!serialized.includes('accessToken'), 'access tokens must never be serialized');
    assert.ok(!serialized.includes('tokenHash'), 'token hashes must never be serialized');
  }
});

test('doctors: profile changes are audited', async () => {
  const created = await AuditLog.find({ action: 'doctor.created', resourceId: { $in: [doctorProfileId, secondProfileId] } }).lean();
  assert.equal(created.length, 2, 'both profile creations must be audited');

  const updated = await AuditLog.find({ action: 'doctor.updated', resourceId: doctorProfileId }).lean();
  assert.ok(updated.length >= 1, 'profile updates must be audited');
  assert.ok(updated.some((entry) => Array.isArray(entry.summary?.changedFields)), 'updates record the changed fields');
});
// ---------------------------------------------------------------------------
// Prompt 5: patient profile management
// ---------------------------------------------------------------------------

test('patients/me: unauthenticated access is rejected', async () => {
  const get = await call('GET', '/api/v1/patients/me');
  assert.equal(get.status, 401);
  assert.equal(get.body.error.code, 'UNAUTHENTICATED');

  const patch = await call('PATCH', '/api/v1/patients/me', { body: { bloodGroup: 'A+' } });
  assert.equal(patch.status, 401);
  assert.equal(patch.body.error.code, 'UNAUTHENTICATED');
});

test('patients/me: non-patient roles are rejected', async () => {
  const get = await call('GET', '/api/v1/patients/me', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(get.status, 403);
  assert.equal(get.body.error.code, 'FORBIDDEN');

  const patch = await call('PATCH', '/api/v1/patients/me', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { bloodGroup: 'A+' },
  });
  assert.equal(patch.status, 403);
  assert.equal(patch.body.error.code, 'FORBIDDEN');
});

test('patients/me: patient views their own registration-created profile', async () => {
  const result = await call('GET', '/api/v1/patients/me', { headers: { authorization: `Bearer ${patientToken}` } });
  assert.equal(result.status, 200);
  const { user, profile } = result.body.data;
  assert.equal(user.email, PATIENT_EMAIL);
  assert.equal(user.fullName, 'Integration Patient');
  assert.equal(user.role, 'patient');
  assert.match(profile.patientNumber, /^PAT-\d{4}-[0-9A-F]{10}$/);
  registeredPatientNumber = profile.patientNumber;

  // Registration only creates userId + patientNumber: everything else is empty.
  assert.equal(profile.dateOfBirth, null);
  assert.equal(profile.gender, null);
  assert.equal(profile.bloodGroup, null);
  assert.equal(profile.address, null);
  assert.equal(profile.emergencyContact, null);

  const profileDoc = await PatientProfile.findOne({ userId: user.id }).lean();
  assert.ok(profileDoc, 'the registration transaction must have created the profile');
  patientProfileId = String(profileDoc?._id);
  assert.equal(String(profileDoc?.userId), user.id);
});

test('patients/me: patient updates permitted profile fields', async () => {
  const result = await call('PATCH', '/api/v1/patients/me', {
    headers: { authorization: `Bearer ${patientToken}` },
    body: {
      dateOfBirth: '1990-05-14',
      gender: 'female',
      bloodGroup: 'A+',
      address: { line1: '12 Lake View Road', city: 'Dhaka', postalCode: '1207' },
      emergencyContact: { name: 'Rahim Uddin', relationship: 'Spouse', phone: '+8801711111111' },
    },
  });
  assert.equal(result.status, 200);
  const { user, profile } = result.body.data;
  assert.match(profile.dateOfBirth, /^1990-05-14T/);
  assert.equal(profile.gender, 'female');
  assert.equal(profile.bloodGroup, 'A+');
  assert.deepEqual(profile.address, { line1: '12 Lake View Road', city: 'Dhaka', postalCode: '1207' });
  assert.equal(profile.emergencyContact.name, 'Rahim Uddin');
  assert.equal(profile.emergencyContact.relationship, 'Spouse');
  assert.equal(profile.emergencyContact.phone, '+8801711111111');
  assert.equal(profile.patientNumber, registeredPatientNumber, 'the registration-created patient number must not change');
  assert.equal(user.email, PATIENT_EMAIL);

  // The linked User account is untouched by profile updates.
  const userDoc = await User.findOne({ email: PATIENT_EMAIL }).lean();
  assert.equal(userDoc?.fullName, 'Integration Patient');
  assert.equal(userDoc?.role, 'patient');
  assert.equal(userDoc?.status, 'active');

  // A follow-up read returns the persisted values.
  const reread = await call('GET', '/api/v1/patients/me', { headers: { authorization: `Bearer ${patientToken}` } });
  assert.equal(reread.status, 200);
  assert.equal(reread.body.data.profile.bloodGroup, 'A+');
  assert.equal(reread.body.data.profile.address.city, 'Dhaka');
});

test('patients/me: protected fields cannot be modified', async () => {
  const other = await User.findOne({ email: 'role.escalation@example.test' }).lean();
  assert.ok(other);
  const result = await call('PATCH', '/api/v1/patients/me', {
    headers: { authorization: `Bearer ${patientToken}` },
    body: {
      patientNumber: 'PAT-1999-AAAAAAAAAA',
      userId: String(other?._id),
      role: 'admin',
      status: 'suspended',
      fullName: 'Hijacked Name',
    },
  });
  assert.equal(result.status, 422);
  assert.equal(result.body.error.code, 'VALIDATION_ERROR');

  // Nothing changed: same profile, same account.
  const me = await call('GET', '/api/v1/patients/me', { headers: { authorization: `Bearer ${patientToken}` } });
  assert.equal(me.body.data.profile.patientNumber, registeredPatientNumber);
  assert.equal(me.body.data.user.role, 'patient');
  assert.equal(me.body.data.user.status, 'active');
  assert.equal(me.body.data.user.fullName, 'Integration Patient');

  const userDoc = await User.findOne({ email: PATIENT_EMAIL }).lean();
  const profileDoc = await PatientProfile.findById(patientProfileId).lean();
  assert.equal(String(profileDoc?.userId), String(userDoc?._id), 'the profile link must be unchanged');
});

test('patients/me: invalid profile data is rejected', async () => {
  const cases: Array<Record<string, unknown>> = [
    { dateOfBirth: 'not-a-date' },
    { dateOfBirth: '2031-01-01' }, // future date of birth
    { gender: 'alien' },
    { bloodGroup: 'ABCDEF' }, // longer than the schema allows
    { address: { line1: 'x'.repeat(201) } },
    { address: { line1: 'Valid line', hacked: true } }, // unknown nested key
    { emergencyContact: { phone: '+880'.repeat(20) } },
  ];
  for (const body of cases) {
    const result = await call('PATCH', '/api/v1/patients/me', { headers: { authorization: `Bearer ${patientToken}` }, body });
    assert.equal(result.status, 422, `expected 422 for ${JSON.stringify(body).slice(0, 60)}`);
    assert.equal(result.body.error.code, 'VALIDATION_ERROR');
  }

  const empty = await call('PATCH', '/api/v1/patients/me', { headers: { authorization: `Bearer ${patientToken}` }, body: {} });
  assert.equal(empty.status, 422, 'an empty update must be rejected');
  assert.equal(empty.body.error.code, 'VALIDATION_ERROR');
});

test('patients/me: another identity cannot be supplied by the client', async () => {
  const other = await User.findOne({ email: 'role.escalation@example.test' }).lean();
  assert.ok(other);

  // A foreign userId in the body must be rejected outright.
  const inject = await call('PATCH', '/api/v1/patients/me', {
    headers: { authorization: `Bearer ${patientToken}` },
    body: { userId: String(other?._id), bloodGroup: 'B+' },
  });
  assert.equal(inject.status, 422);
  assert.equal(inject.body.error.code, 'VALIDATION_ERROR');

  // Each patient only ever sees their own profile, resolved from the token.
  const login = await call('POST', '/api/v1/auth/login', {
    headers: PROMPT3_CLIENT,
    body: { identifier: 'role.escalation@example.test', password: PATIENT_PASSWORD },
  });
  assert.equal(login.status, 200);
  const otherToken = login.body.data.accessToken;
  const otherMe = await call('GET', '/api/v1/patients/me', { headers: { authorization: `Bearer ${otherToken}` } });
  assert.equal(otherMe.status, 200);
  assert.equal(otherMe.body.data.user.email, 'role.escalation@example.test');
  assert.notEqual(otherMe.body.data.profile.patientNumber, registeredPatientNumber);

  const myMe = await call('GET', '/api/v1/patients/me', { headers: { authorization: `Bearer ${patientToken}` } });
  assert.equal(myMe.body.data.user.email, PATIENT_EMAIL);
  assert.equal(myMe.body.data.profile.patientNumber, registeredPatientNumber);
});

test('patients/me: a missing profile is handled safely', async () => {
  const orphan = await User.create({
    fullName: 'Orphan Profile Patient',
    email: 'orphan.profile@example.test',
    passwordHash: await bcrypt.hash('OrphanProfile!2345', 12),
    role: 'patient',
    status: 'active',
  });

  const login = await call('POST', '/api/v1/auth/login', {
    headers: PROMPT3_CLIENT,
    body: { identifier: 'orphan.profile@example.test', password: 'OrphanProfile!2345' },
  });
  assert.equal(login.status, 200);
  const token = login.body.data.accessToken;

  const get = await call('GET', '/api/v1/patients/me', { headers: { authorization: `Bearer ${token}` } });
  assert.equal(get.status, 200);
  assert.equal(get.body.data.profile, null, 'a profile-less account reports a safe empty profile');

  const patch = await call('PATCH', '/api/v1/patients/me', {
    headers: { authorization: `Bearer ${token}` },
    body: { bloodGroup: 'O+' },
  });
  assert.equal(patch.status, 404);
  assert.equal(patch.body.error.code, 'NOT_FOUND');

  // No profile record was fabricated for the account.
  const count = await PatientProfile.countDocuments({ userId: orphan._id });
  assert.equal(count, 0);
});

test('patients/me: registration-created data remains intact', async () => {
  const userDoc = await User.findOne({ email: PATIENT_EMAIL }).lean();
  const profileDoc = await PatientProfile.findOne({ userId: userDoc?._id }).lean();
  assert.ok(userDoc && profileDoc);
  assert.equal(userDoc?.fullName, 'Integration Patient');
  assert.equal(userDoc?.role, 'patient');
  assert.equal(userDoc?.status, 'active');
  assert.equal(profileDoc?.patientNumber, registeredPatientNumber);
  assert.equal(String(profileDoc?.userId), String(userDoc?._id));

  // Exactly one profile per user: no duplicates were created.
  const count = await PatientProfile.countDocuments({ userId: userDoc?._id });
  assert.equal(count, 1);
});

test('patients/me: sensitive fields are never returned', async () => {
  const get = await call('GET', '/api/v1/patients/me', { headers: { authorization: `Bearer ${patientToken}` } });
  const patch = await call('PATCH', '/api/v1/patients/me', {
    headers: { authorization: `Bearer ${patientToken}` },
    body: { bloodGroup: 'A+' },
  });
  for (const result of [get, patch]) {
    assert.equal(result.status, 200);
    const serialized = JSON.stringify(result.body);
    for (const forbidden of ['passwordHash', 'refreshToken', 'accessToken', 'tokenHash', 'lastLoginAt', 'emailVerifiedAt']) {
      assert.ok(!serialized.includes(forbidden), `${forbidden} must never be serialized`);
    }
  }
});

test('patients/me: profile changes are audited', async () => {
  const audits = await AuditLog.find({ action: 'patient.profile.updated', resourceId: patientProfileId }).lean();
  assert.ok(audits.length >= 1, 'profile updates must be audited');
  assert.ok(
    audits.some((entry) => Array.isArray(entry.summary?.changedFields) && entry.summary.changedFields.includes('bloodGroup')),
    'the audit records which fields changed',
  );
});
// ---------------------------------------------------------------------------
// Prompt 7: weekly doctor schedules
// ---------------------------------------------------------------------------

test('schedules: unauthenticated and non-privileged callers cannot write schedules', async () => {
  const body = { weekday: 4, startTime: '09:00', endTime: '17:00', slotMinutes: 20 };

  const anonymousPost = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, { body });
  assert.equal(anonymousPost.status, 401);
  assert.equal(anonymousPost.body.error.code, 'UNAUTHENTICATED');

  const patientPost = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${patientToken}` },
    body,
  });
  assert.equal(patientPost.status, 403);
  assert.equal(patientPost.body.error.code, 'FORBIDDEN');

  const anonymousPatch = await call('PATCH', '/api/v1/schedules/aaaaaaaaaaaaaaaaaaaaaaaa', { body: { isActive: false } });
  assert.equal(anonymousPatch.status, 401);
  assert.equal(anonymousPatch.body.error.code, 'UNAUTHENTICATED');

  const patientPatch = await call('PATCH', '/api/v1/schedules/aaaaaaaaaaaaaaaaaaaaaaaa', {
    headers: { authorization: `Bearer ${patientToken}` },
    body: { isActive: false },
  });
  assert.equal(patientPatch.status, 403);
  assert.equal(patientPatch.body.error.code, 'FORBIDDEN');

  const receptionistLogin = await call('POST', '/api/v1/auth/login', {
    headers: PROMPT7_CLIENT,
    body: { identifier: 'new.receptionist@example.test', password: RECEPTIONIST_PASSWORD },
  });
  assert.equal(receptionistLogin.status, 200, 'the accepted receptionist invitation from Prompt 3 must be able to log in');
  receptionistToken = receptionistLogin.body.data.accessToken;

  const receptionistPost = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${receptionistToken}` },
    body,
  });
  assert.equal(receptionistPost.status, 403);
  assert.equal(receptionistPost.body.error.code, 'FORBIDDEN');

  const receptionistPatch = await call('PATCH', '/api/v1/schedules/aaaaaaaaaaaaaaaaaaaaaaaa', {
    headers: { authorization: `Bearer ${receptionistToken}` },
    body: { isActive: false },
  });
  assert.equal(receptionistPatch.status, 403);
  assert.equal(receptionistPatch.body.error.code, 'FORBIDDEN');
});

test('schedules: admin creates a weekly schedule for a doctor', async () => {
  const result = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: {
      weekday: 1,
      startTime: '09:00',
      endTime: '17:00',
      slotMinutes: 20,
      breaks: [{ startTime: '13:00', endTime: '13:30' }],
    },
  });
  assert.equal(result.status, 201);
  const schedule = result.body.data.schedule;
  scheduleId = schedule._id;
  assert.equal(schedule.doctorId, doctorProfileId);
  assert.equal(schedule.weekday, 1);
  assert.equal(schedule.startTime, '09:00');
  assert.equal(schedule.endTime, '17:00');
  assert.equal(schedule.slotMinutes, 20);
  assert.deepEqual(schedule.breaks, [{ startTime: '13:00', endTime: '13:30' }]);
  assert.equal(schedule.isActive, true);

  const list = await call('GET', `/api/v1/doctors/${doctorProfileId}/schedules`, { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(list.status, 200);
  assert.equal(list.body.data.items.length, 1);
  assert.equal(list.body.data.items[0]._id, scheduleId);
});

test('schedules: duplicate active schedules for the same doctor/day are rejected', async () => {
  const duplicate = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { weekday: 1, startTime: '10:00', endTime: '14:00', slotMinutes: 15 },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'DUPLICATE_RESOURCE');

  const otherDay = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { weekday: 3, startTime: '09:00', endTime: '15:00', slotMinutes: 30 },
  });
  assert.equal(otherDay.status, 201);
  scheduleIdWednesday = otherDay.body.data.schedule._id;
  assert.equal(otherDay.body.data.schedule.weekday, 3);
});

test('schedules: invalid weekdays, times, slots and breaks are rejected', async () => {
  const base = { weekday: 4, startTime: '09:00', endTime: '17:00', slotMinutes: 20 };
  const cases: Array<Record<string, unknown>> = [
    { ...base, weekday: 7 },
    { ...base, weekday: -1 },
    { ...base, weekday: 1.5 },
    { ...base, startTime: '9:00' },
    { ...base, endTime: '24:00' },
    { ...base, startTime: '17:00', endTime: '09:00' },
    { ...base, slotMinutes: 0 },
    { ...base, slotMinutes: -20 },
    { ...base, slotMinutes: 15.5 },
    { ...base, breaks: [{ startTime: '12:00', endTime: '11:00' }] },
    { ...base, breaks: [{ startTime: '08:00', endTime: '10:00' }] },
    { ...base, breaks: [{ startTime: '16:00', endTime: '18:00' }] },
    { ...base, breaks: [{ startTime: '10:00', endTime: '11:00' }, { startTime: '10:30', endTime: '11:30' }] },
    { ...base, unknownField: true },
  ];
  for (const body of cases) {
    const result = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body,
    });
    assert.equal(result.status, 422, `expected 422 for ${JSON.stringify(body).slice(0, 70)}`);
    assert.equal(result.body.error.code, 'VALIDATION_ERROR');
  }
});

test('schedules: invalid or inactive doctor profiles are rejected', async () => {
  const body = { weekday: 6, startTime: '09:00', endTime: '13:00', slotMinutes: 20 };

  const missing = await call('POST', '/api/v1/doctors/ffffffffffffffffffffffff/schedules', {
    headers: { authorization: `Bearer ${adminToken}` },
    body,
  });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'NOT_FOUND');

  const malformed = await call('POST', '/api/v1/doctors/not-an-id/schedules', {
    headers: { authorization: `Bearer ${adminToken}` },
    body,
  });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error.code, 'VALIDATION_ERROR');

  const deactivate = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: false },
  });
  assert.equal(deactivate.status, 200);

  const whileInactive = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body,
  });
  assert.equal(whileInactive.status, 422, 'inactive doctor profiles cannot receive schedules');
  assert.equal(whileInactive.body.error.code, 'VALIDATION_ERROR');

  // The inactive doctor also disappears from patient-facing schedule reads.
  const patientRead = await call('GET', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(patientRead.status, 404);
  assert.equal(patientRead.body.error.code, 'NOT_FOUND');

  const adminRead = await call('GET', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminRead.status, 200, 'admins still see inactive doctors schedules');

  const reactivate = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: true },
  });
  assert.equal(reactivate.status, 200);
});

test('schedules: the owning doctor can manage only their own schedule', async () => {
  const login = await call('POST', '/api/v1/auth/login', {
    headers: PROMPT7_CLIENT,
    body: { identifier: 'new.doctor@example.test', password: DOCTOR_PASSWORD },
  });
  assert.equal(login.status, 200, 'the accepted doctor invitation from Prompt 3 must be able to log in');
  doctorToken = login.body.data.accessToken;

  const ownList = await call('GET', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${doctorToken}` },
  });
  assert.equal(ownList.status, 200);

  const ownCreate = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${doctorToken}` },
    body: { weekday: 5, startTime: '10:00', endTime: '14:00', slotMinutes: 30 },
  });
  assert.equal(ownCreate.status, 201);
  doctorScheduleId = ownCreate.body.data.schedule._id;
  assert.equal(ownCreate.body.data.schedule.weekday, 5);

  // Admin prepares a schedule on another doctor for the cross-doctor checks.
  const otherCreate = await call('POST', `/api/v1/doctors/${secondProfileId}/schedules`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { weekday: 1, startTime: '09:00', endTime: '12:00', slotMinutes: 20 },
  });
  assert.equal(otherCreate.status, 201);
  otherScheduleId = otherCreate.body.data.schedule._id;

  const crossCreate = await call('POST', `/api/v1/doctors/${secondProfileId}/schedules`, {
    headers: { authorization: `Bearer ${doctorToken}` },
    body: { weekday: 2, startTime: '09:00', endTime: '12:00', slotMinutes: 20 },
  });
  assert.equal(crossCreate.status, 403, 'a doctor must not schedule another doctor');
  assert.equal(crossCreate.body.error.code, 'FORBIDDEN');

  const crossUpdate = await call('PATCH', `/api/v1/schedules/${otherScheduleId}`, {
    headers: { authorization: `Bearer ${doctorToken}` },
    body: { slotMinutes: 45 },
  });
  assert.equal(crossUpdate.status, 403, 'a doctor must not update another doctors schedule');
  assert.equal(crossUpdate.body.error.code, 'FORBIDDEN');

  const ownUpdate = await call('PATCH', `/api/v1/schedules/${doctorScheduleId}`, {
    headers: { authorization: `Bearer ${doctorToken}` },
    body: { slotMinutes: 25 },
  });
  assert.equal(ownUpdate.status, 200);
  assert.equal(ownUpdate.body.data.schedule.slotMinutes, 25);

  // Reading an available doctor's schedule is allowed for any caller.
  const patientRead = await call('GET', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(patientRead.status, 200);
  assert.ok(patientRead.body.data.items.every((item: { isActive: boolean }) => item.isActive));
});

test('schedules: admin updates a schedule and protected fields stay fixed', async () => {
  const update = await call('PATCH', `/api/v1/schedules/${scheduleId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: {
      weekday: 2,
      startTime: '10:00',
      endTime: '16:00',
      slotMinutes: 15,
      breaks: [{ startTime: '12:00', endTime: '13:00' }],
    },
  });
  assert.equal(update.status, 200);
  const schedule = update.body.data.schedule;
  assert.equal(schedule.weekday, 2);
  assert.equal(schedule.startTime, '10:00');
  assert.equal(schedule.endTime, '16:00');
  assert.equal(schedule.slotMinutes, 15);
  assert.deepEqual(schedule.breaks, [{ startTime: '12:00', endTime: '13:00' }]);
  assert.equal(schedule.doctorId, doctorProfileId, 'the linked doctor must never change');

  const relink = await call('PATCH', `/api/v1/schedules/${scheduleId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { doctorId: secondDoctorUserId },
  });
  assert.equal(relink.status, 422, 'doctorId is not writable through PATCH');
  assert.equal(relink.body.error.code, 'VALIDATION_ERROR');

  const empty = await call('PATCH', `/api/v1/schedules/${scheduleId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: {},
  });
  assert.equal(empty.status, 422);
  assert.equal(empty.body.error.code, 'VALIDATION_ERROR');

  const conflict = await call('PATCH', `/api/v1/schedules/${scheduleId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { weekday: 5 },
  });
  assert.equal(conflict.status, 409, 'moving a schedule onto an occupied weekday is rejected');
  assert.equal(conflict.body.error.code, 'DUPLICATE_RESOURCE');

  const malformed = await call('PATCH', '/api/v1/schedules/not-an-id', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { slotMinutes: 20 },
  });
  assert.equal(malformed.status, 400);

  const missing = await call('PATCH', '/api/v1/schedules/ffffffffffffffffffffffff', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { slotMinutes: 20 },
  });
  assert.equal(missing.status, 404);
});

test('schedules: deactivation allows a replacement schedule for the same day', async () => {
  const deactivate = await call('PATCH', `/api/v1/schedules/${scheduleId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: false },
  });
  assert.equal(deactivate.status, 200);
  assert.equal(deactivate.body.data.schedule.isActive, false);

  const replacement = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { weekday: 2, startTime: '09:00', endTime: '12:00', slotMinutes: 15 },
  });
  assert.equal(replacement.status, 201, 'an inactive row for the same day must not block a replacement');
  replacementScheduleId = replacement.body.data.schedule._id;

  const duplicate = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { weekday: 2, startTime: '13:00', endTime: '17:00', slotMinutes: 20 },
  });
  assert.equal(duplicate.status, 409);

  const adminList = await call('GET', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminList.status, 200);
  const adminIds = adminList.body.data.items.map((item: { _id: string }) => item._id);
  assert.equal(adminIds.length, 4, 'the admin list includes the inactive schedule');
  assert.ok(adminIds.includes(scheduleId));

  const patientList = await call('GET', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(patientList.status, 200);
  const patientIds = patientList.body.data.items.map((item: { _id: string }) => item._id);
  assert.equal(patientIds.length, 3, 'patient-facing reads only contain active schedules');
  assert.ok(!patientIds.includes(scheduleId));
  assert.ok(patientList.body.data.items.every((item: { isActive: boolean }) => item.isActive));

  const anonymousList = await call('GET', `/api/v1/doctors/${doctorProfileId}/schedules`);
  assert.equal(anonymousList.status, 200);
  assert.equal(anonymousList.body.data.items.length, 3);

  const doctorList = await call('GET', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${doctorToken}` },
  });
  assert.equal(doctorList.status, 200);
  assert.equal(doctorList.body.data.items.length, 3);

  const serialized = JSON.stringify(patientList.body);
  assert.ok(!serialized.includes('passwordHash'), 'schedule responses must not carry account material');
  assert.ok(!serialized.includes('refreshToken'), 'schedule responses must not carry session material');
});

test('schedules: schedule changes are audited', async () => {
  const created = await AuditLog.find({
    action: 'schedule.created',
    resourceId: { $in: [scheduleId, scheduleIdWednesday, doctorScheduleId, otherScheduleId, replacementScheduleId] },
  }).lean();
  assert.equal(created.length, 5, 'every schedule creation must be audited');

  const adminUpdates = await AuditLog.find({ action: 'schedule.updated', resourceId: scheduleId }).lean();
  assert.ok(adminUpdates.length >= 2, 'the time change and the deactivation must be audited');
  assert.ok(
    adminUpdates.some((entry) => Array.isArray(entry.summary?.changedFields) && entry.summary.changedFields.includes('weekday')),
    'the audit records which fields changed',
  );

  const doctorUpdates = await AuditLog.find({ action: 'schedule.updated', resourceId: doctorScheduleId }).lean();
  assert.ok(doctorUpdates.length >= 1, 'doctor self-service updates must be audited');
  assert.equal(String(doctorUpdates[0]?.actorUserId), doctorUserId, 'the audit attributes the change to the doctor');
});

// ---------------------------------------------------------------------------
// Prompt 8: schedule exceptions (leave / blocked times)
// ---------------------------------------------------------------------------

test('blocked-times: unauthenticated and non-privileged callers cannot manage exceptions', async () => {
  const body = { type: 'leave', reason: 'Blocked by policy', fullDay: true, date: '2027-09-01' };
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaa';

  const anonymousPost = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, { body });
  assert.equal(anonymousPost.status, 401);
  assert.equal(anonymousPost.body.error.code, 'UNAUTHENTICATED');

  const patientPost = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${patientToken}` },
    body,
  });
  assert.equal(patientPost.status, 403);
  assert.equal(patientPost.body.error.code, 'FORBIDDEN');

  const receptionistPost = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${receptionistToken}` },
    body,
  });
  assert.equal(receptionistPost.status, 403);
  assert.equal(receptionistPost.body.error.code, 'FORBIDDEN');

  const anonymousPatch = await call('PATCH', `/api/v1/blocked-times/${id}`, { body: { reason: 'nope' } });
  assert.equal(anonymousPatch.status, 401);
  assert.equal(anonymousPatch.body.error.code, 'UNAUTHENTICATED');

  const patientPatch = await call('PATCH', `/api/v1/blocked-times/${id}`, {
    headers: { authorization: `Bearer ${patientToken}` },
    body: { reason: 'nope' },
  });
  assert.equal(patientPatch.status, 403);
  assert.equal(patientPatch.body.error.code, 'FORBIDDEN');

  const receptionistPatch = await call('PATCH', `/api/v1/blocked-times/${id}`, {
    headers: { authorization: `Bearer ${receptionistToken}` },
    body: { reason: 'nope' },
  });
  assert.equal(receptionistPatch.status, 403);
  assert.equal(receptionistPatch.body.error.code, 'FORBIDDEN');

  const anonymousDelete = await call('DELETE', `/api/v1/blocked-times/${id}`);
  assert.equal(anonymousDelete.status, 401);
  assert.equal(anonymousDelete.body.error.code, 'UNAUTHENTICATED');

  const patientDelete = await call('DELETE', `/api/v1/blocked-times/${id}`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(patientDelete.status, 403);
  assert.equal(patientDelete.body.error.code, 'FORBIDDEN');

  const receptionistDelete = await call('DELETE', `/api/v1/blocked-times/${id}`, {
    headers: { authorization: `Bearer ${receptionistToken}` },
  });
  assert.equal(receptionistDelete.status, 403);
  assert.equal(receptionistDelete.body.error.code, 'FORBIDDEN');
});

test('blocked-times: admin adds a full-day leave stored as a UTC hospital-day range', async () => {
  const result = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { type: 'leave', reason: 'Annual leave', fullDay: true, date: '2027-06-11' },
  });
  assert.equal(result.status, 201);
  const item = result.body.data.blockedTime;
  fullDayExceptionId = item._id;
  assert.equal(item.doctorId, doctorProfileId);
  assert.equal(item.type, 'leave');
  assert.equal(item.reason, 'Annual leave');
  // Hospital day 2027-06-11 (Asia/Dhaka, UTC+06:00) spans
  // 2027-06-10T18:00Z .. 2027-06-11T18:00Z — stored as UTC BSON Dates.
  assert.equal(new Date(item.startsAt).toISOString(), '2027-06-10T18:00:00.000Z');
  assert.equal(new Date(item.endsAt).toISOString(), '2027-06-11T18:00:00.000Z');
  assert.ok(item.createdAt, 'the exception carries a createdAt timestamp');
  assert.ok(item.updatedAt, 'the exception carries an updatedAt timestamp');

  const list = await call('GET', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(list.status, 200);
  assert.equal(list.body.data.items.length, 1);
  assert.equal(list.body.data.items[0]._id, fullDayExceptionId);
});

test('blocked-times: custom ranges and naive input use the hospital timezone', async () => {
  const explicit = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: {
      type: 'unavailable',
      reason: 'Conference',
      startsAt: '2027-07-01T09:00:00+06:00',
      endsAt: '2027-07-01T17:00:00+06:00',
    },
  });
  assert.equal(explicit.status, 201);
  rangeExceptionId = explicit.body.data.blockedTime._id;
  assert.equal(new Date(explicit.body.data.blockedTime.startsAt).toISOString(), '2027-07-01T03:00:00.000Z');
  assert.equal(new Date(explicit.body.data.blockedTime.endsAt).toISOString(), '2027-07-01T11:00:00.000Z');

  // Naive wall-clock input must be interpreted in the hospital timezone,
  // never in the server's (or browser's) local zone.
  const naive = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { type: 'unavailable', reason: 'Equipment maintenance', startsAt: '2027-07-02T14:30', endsAt: '2027-07-02T15:30' },
  });
  assert.equal(naive.status, 201);
  offsetExceptionId = naive.body.data.blockedTime._id;
  assert.equal(new Date(naive.body.data.blockedTime.startsAt).toISOString(), '2027-07-02T08:30:00.000Z');
  assert.equal(new Date(naive.body.data.blockedTime.endsAt).toISOString(), '2027-07-02T09:30:00.000Z');

  const adminList = await call('GET', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminList.status, 200);
  assert.deepEqual(
    adminList.body.data.items.map((entry: { _id: string }) => entry._id),
    [fullDayExceptionId, rangeExceptionId, offsetExceptionId],
    'exceptions are listed in chronological order',
  );

  // Availability reads are permitted for everyone (needed by booking later).
  const patientList = await call('GET', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(patientList.status, 200);
  assert.equal(patientList.body.data.items.length, 3);

  const receptionistList = await call('GET', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${receptionistToken}` },
  });
  assert.equal(receptionistList.status, 200);
  assert.equal(receptionistList.body.data.items.length, 3);

  const anonymousList = await call('GET', `/api/v1/doctors/${doctorProfileId}/blocked-times`);
  assert.equal(anonymousList.status, 200);
  assert.equal(anonymousList.body.data.items.length, 3);

  const serialized = JSON.stringify(patientList.body);
  assert.ok(!serialized.includes('passwordHash'), 'exception responses must not carry account material');
  assert.ok(!serialized.includes('refreshToken'), 'exception responses must not carry session material');
});

test('blocked-times: invalid doctors, dates, times and types are rejected', async () => {
  const valid = { type: 'leave', reason: 'Probe', fullDay: true, date: '2027-06-11' };
  const cases: Array<Record<string, unknown>> = [
    { type: 'leave', reason: 'Probe' }, // neither a full day nor a range
    { type: 'leave', reason: 'Probe', fullDay: true }, // full day without a date
    { ...valid, startsAt: '2027-06-11T09:00' }, // full day and range conflict
    { type: 'leave', reason: 'Probe', date: '2027-06-11' }, // date without fullDay
    { type: 'leave', reason: 'Probe', startsAt: '2027-07-05T09:00' }, // range without end
    { type: 'leave', reason: 'Probe', endsAt: '2027-07-05T17:00' }, // range without start
    { type: 'leave', reason: 'Probe', startsAt: '2027-07-05T09:00', endsAt: '2027-07-05T09:00' }, // empty period
    { type: 'leave', reason: 'Probe', startsAt: '2027-07-05T17:00', endsAt: '2027-07-05T09:00' }, // reversed period
    { type: 'vacation', reason: 'Probe', fullDay: true, date: '2027-06-11' }, // unknown exception type
    { ...valid, reason: '   ' }, // missing reason
    { ...valid, unknownField: true }, // unknown key
    { ...valid, date: '2027-02-31' }, // impossible calendar date
    { ...valid, date: '06/11/2027' }, // wrong date format
    { type: 'leave', reason: 'Probe', fullDay: true, date: '2027-13-01' }, // impossible month
    { type: 'leave', reason: 'Probe', startsAt: 'not-a-date', endsAt: '2027-07-05T17:00' }, // garbage input
  ];
  for (const body of cases) {
    const result = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body,
    });
    assert.equal(result.status, 422, `expected 422 for ${JSON.stringify(body).slice(0, 70)}`);
    assert.equal(result.body.error.code, 'VALIDATION_ERROR');
  }

  const missingDoctor = await call('POST', '/api/v1/doctors/ffffffffffffffffffffffff/blocked-times', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: valid,
  });
  assert.equal(missingDoctor.status, 404);
  assert.equal(missingDoctor.body.error.code, 'NOT_FOUND');

  const malformedDoctor = await call('POST', '/api/v1/doctors/not-an-id/blocked-times', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: valid,
  });
  assert.equal(malformedDoctor.status, 400);
  assert.equal(malformedDoctor.body.error.code, 'VALIDATION_ERROR');

  const malformedGet = await call('GET', '/api/v1/doctors/not-an-id/blocked-times');
  assert.equal(malformedGet.status, 400);
  const missingGet = await call('GET', '/api/v1/doctors/ffffffffffffffffffffffff/blocked-times');
  assert.equal(missingGet.status, 404);

  const patchCases: Array<Record<string, unknown>> = [
    {}, // at least one field required
    { doctorId: 'ffffffffffffffffffffffff' }, // doctorId is never writable
    { type: 'vacation' }, // invalid type
    { startsAt: '2027-07-05T09:00' }, // incomplete range
    { fullDay: true }, // full day without a date
    { fullDay: false }, // dropping full day without a replacement range
  ];
  for (const body of patchCases) {
    const result = await call('PATCH', `/api/v1/blocked-times/${fullDayExceptionId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body,
    });
    assert.equal(result.status, 422, `expected 422 for PATCH ${JSON.stringify(body)}`);
    assert.equal(result.body.error.code, 'VALIDATION_ERROR');
  }
});

test('blocked-times: inactive doctor profiles cannot receive exceptions', async () => {
  const deactivate = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: false },
  });
  assert.equal(deactivate.status, 200);

  const whileInactive = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { type: 'leave', reason: 'Probe', fullDay: true, date: '2027-06-12' },
  });
  assert.equal(whileInactive.status, 422, 'inactive doctor profiles cannot receive exceptions');
  assert.equal(whileInactive.body.error.code, 'VALIDATION_ERROR');

  // The inactive doctor also disappears from patient-facing availability reads.
  const patientRead = await call('GET', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(patientRead.status, 404);
  assert.equal(patientRead.body.error.code, 'NOT_FOUND');

  const adminRead = await call('GET', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminRead.status, 200, 'admins still see the exceptions of inactive doctors');
  assert.equal(adminRead.body.data.items.length, 3);

  const reactivate = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: true },
  });
  assert.equal(reactivate.status, 200);
});

test('blocked-times: the owning doctor manages only their own exceptions', async () => {
  assert.ok(doctorToken, 'the doctor session from the weekly-schedule tests must still be valid');

  const ownCreate = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${doctorToken}` },
    body: { type: 'leave', reason: 'Personal leave', fullDay: true, date: '2027-08-15' },
  });
  assert.equal(ownCreate.status, 201);
  doctorExceptionId = ownCreate.body.data.blockedTime._id;
  assert.equal(ownCreate.body.data.blockedTime.doctorId, doctorProfileId);

  const otherCreate = await call('POST', `/api/v1/doctors/${secondProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { type: 'unavailable', reason: 'Panel interview', startsAt: '2027-08-20T10:00', endsAt: '2027-08-20T12:00' },
  });
  assert.equal(otherCreate.status, 201);
  otherExceptionId = otherCreate.body.data.blockedTime._id;

  const crossPost = await call('POST', `/api/v1/doctors/${secondProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${doctorToken}` },
    body: { type: 'leave', reason: 'Hijack attempt', fullDay: true, date: '2027-08-21' },
  });
  assert.equal(crossPost.status, 403, 'a doctor must not manage another doctors exceptions');
  assert.equal(crossPost.body.error.code, 'FORBIDDEN');

  const crossPatch = await call('PATCH', `/api/v1/blocked-times/${otherExceptionId}`, {
    headers: { authorization: `Bearer ${doctorToken}` },
    body: { reason: 'Hijacked' },
  });
  assert.equal(crossPatch.status, 403);
  assert.equal(crossPatch.body.error.code, 'FORBIDDEN');

  const crossDelete = await call('DELETE', `/api/v1/blocked-times/${otherExceptionId}`, {
    headers: { authorization: `Bearer ${doctorToken}` },
  });
  assert.equal(crossDelete.status, 403);
  assert.equal(crossDelete.body.error.code, 'FORBIDDEN');

  const untouched = await call('GET', `/api/v1/doctors/${secondProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(untouched.status, 200);
  assert.equal(untouched.body.data.items.length, 1, 'the rejected writes must leave the record intact');
  assert.equal(untouched.body.data.items[0].reason, 'Panel interview');

  const ownList = await call('GET', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${doctorToken}` },
  });
  assert.equal(ownList.status, 200);
  assert.equal(ownList.body.data.items.length, 4, 'a doctor may read their own exceptions');
  assert.ok(ownList.body.data.items.some((entry: { _id: string }) => entry._id === doctorExceptionId));

  const ownPatch = await call('PATCH', `/api/v1/blocked-times/${doctorExceptionId}`, {
    headers: { authorization: `Bearer ${doctorToken}` },
    body: { reason: 'Personal leave (approved)' },
  });
  assert.equal(ownPatch.status, 200);
  assert.equal(ownPatch.body.data.blockedTime.reason, 'Personal leave (approved)');

  const ownDelete = await call('DELETE', `/api/v1/blocked-times/${doctorExceptionId}`, {
    headers: { authorization: `Bearer ${doctorToken}` },
  });
  assert.equal(ownDelete.status, 200);
  assert.equal(ownDelete.body.data.deleted, true);

  const afterDelete = await call('GET', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(afterDelete.status, 200);
  const remainingIds = afterDelete.body.data.items.map((entry: { _id: string }) => entry._id);
  assert.equal(remainingIds.length, 3);
  assert.ok(!remainingIds.includes(doctorExceptionId));
});

test('blocked-times: admin updates and removes exceptions', async () => {
  const reasonOnly = await call('PATCH', `/api/v1/blocked-times/${rangeExceptionId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { reason: 'Conference (updated)' },
  });
  assert.equal(reasonOnly.status, 200);
  assert.equal(reasonOnly.body.data.blockedTime.reason, 'Conference (updated)');
  assert.equal(
    new Date(reasonOnly.body.data.blockedTime.startsAt).toISOString(),
    '2027-07-01T03:00:00.000Z',
    'a reason-only update keeps the stored period',
  );

  const timeChange = await call('PATCH', `/api/v1/blocked-times/${rangeExceptionId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { startsAt: '2027-07-01T10:00:00+06:00', endsAt: '2027-07-01T18:00:00+06:00' },
  });
  assert.equal(timeChange.status, 200);
  assert.equal(new Date(timeChange.body.data.blockedTime.startsAt).toISOString(), '2027-07-01T04:00:00.000Z');
  assert.equal(new Date(timeChange.body.data.blockedTime.endsAt).toISOString(), '2027-07-01T12:00:00.000Z');
  assert.equal(timeChange.body.data.blockedTime.reason, 'Conference (updated)', 'unset fields are preserved');

  // A full-day block can be converted into an explicit time range.
  const convert = await call('PATCH', `/api/v1/blocked-times/${fullDayExceptionId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fullDay: false, startsAt: '2027-06-11T09:00', endsAt: '2027-06-11T17:00' },
  });
  assert.equal(convert.status, 200);
  assert.equal(new Date(convert.body.data.blockedTime.startsAt).toISOString(), '2027-06-11T03:00:00.000Z');
  assert.equal(new Date(convert.body.data.blockedTime.endsAt).toISOString(), '2027-06-11T11:00:00.000Z');

  const malformedId = await call('PATCH', '/api/v1/blocked-times/not-an-id', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { reason: 'x' },
  });
  assert.equal(malformedId.status, 400);

  const missingId = await call('PATCH', '/api/v1/blocked-times/ffffffffffffffffffffffff', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { reason: 'x' },
  });
  assert.equal(missingId.status, 404);

  const remove = await call('DELETE', `/api/v1/blocked-times/${offsetExceptionId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(remove.status, 200);
  assert.equal(remove.body.data.deleted, true);

  const removeAgain = await call('DELETE', `/api/v1/blocked-times/${offsetExceptionId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(removeAgain.status, 404, 'a deleted exception cannot be deleted twice');

  const malformedDelete = await call('DELETE', '/api/v1/blocked-times/not-an-id', {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(malformedDelete.status, 400);

  const missingDelete = await call('DELETE', '/api/v1/blocked-times/ffffffffffffffffffffffff', {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(missingDelete.status, 404);

  const list = await call('GET', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(list.status, 200);
  assert.deepEqual(
    list.body.data.items.map((entry: { _id: string }) => entry._id),
    [fullDayExceptionId, rangeExceptionId],
    'only the two surviving exceptions remain',
  );
});

test('blocked-times: exception create/update/delete actions are audited', async () => {
  const allIds = [fullDayExceptionId, rangeExceptionId, offsetExceptionId, doctorExceptionId, otherExceptionId];
  assert.ok(allIds.every((id) => id), 'every exception fixture must have been created');

  const created = await AuditLog.find({
    action: 'scheduleException.created',
    resourceId: { $in: allIds },
  }).lean();
  assert.equal(created.length, 5, 'every exception creation must be audited');

  const fullDayAudit = created.find((entry) => entry.resourceId === fullDayExceptionId);
  assert.ok(fullDayAudit, 'the full-day leave creation is audited');
  assert.notEqual(String(fullDayAudit.actorUserId), doctorUserId, 'the admin action is attributed to the admin');
  assert.equal(String(fullDayAudit.resourceType), 'scheduleException');
  // The audit keeps the UTC instant of the hospital-local day.
  assert.equal(new Date(fullDayAudit.summary.startsAt as Date).toISOString(), '2027-06-10T18:00:00.000Z');
  assert.equal(new Date(fullDayAudit.summary.endsAt as Date).toISOString(), '2027-06-11T18:00:00.000Z');

  const rangeUpdates = await AuditLog.find({ action: 'scheduleException.updated', resourceId: rangeExceptionId }).lean();
  assert.ok(rangeUpdates.length >= 2, 'the reason change and the time change must be audited');
  assert.ok(
    rangeUpdates.some((entry) => Array.isArray(entry.summary?.changedFields) && entry.summary.changedFields.includes('reason')),
    'the reason-only update records its changed fields',
  );
  assert.ok(
    rangeUpdates.some((entry) => Array.isArray(entry.summary?.changedFields) && entry.summary.changedFields.includes('startsAt')),
    'the time change records its changed fields',
  );

  const doctorUpdates = await AuditLog.find({ action: 'scheduleException.updated', resourceId: doctorExceptionId }).lean();
  assert.ok(doctorUpdates.length >= 1, 'doctor self-service updates must be audited');
  assert.equal(String(doctorUpdates[0]?.actorUserId), doctorUserId, 'the audit attributes the change to the doctor');

  const deleted = await AuditLog.find({
    action: 'scheduleException.deleted',
    resourceId: { $in: [doctorExceptionId, offsetExceptionId] },
  }).lean();
  assert.equal(deleted.length, 2, 'both deletions are audited with a copy of the removed period');
  assert.ok(deleted.every((entry) => entry.summary?.type && entry.summary?.reason), 'the deletion copy keeps type and reason');
  const doctorDelete = deleted.find((entry) => entry.resourceId === doctorExceptionId);
  assert.equal(String(doctorDelete?.actorUserId), doctorUserId, 'the doctors own deletion is attributed to the doctor');
});

// ---------------------------------------------------------------------------
// Prompt 9: automatic doctor slot generation
// ---------------------------------------------------------------------------

test('slots: only admins and the owning doctor can trigger generation', async () => {
  const body = { fromDate: '2027-06-14', toDate: '2027-06-14' };

  const anonymous = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, { body });
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.body.error.code, 'UNAUTHENTICATED');

  const patient = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${patientToken}` },
    body,
  });
  assert.equal(patient.status, 403);
  assert.equal(patient.body.error.code, 'FORBIDDEN');

  const receptionist = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${receptionistToken}` },
    body,
  });
  assert.equal(receptionist.status, 403);
  assert.equal(receptionist.body.error.code, 'FORBIDDEN');

  const crossDoctor = await call('POST', `/api/v1/doctors/${secondProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${doctorToken}` },
    body,
  });
  assert.equal(crossDoctor.status, 403, 'a doctor must not generate slots for another doctor');
  assert.equal(crossDoctor.body.error.code, 'FORBIDDEN');

  const malformedDoctor = await call('POST', '/api/v1/doctors/not-an-id/slots/generate', {
    headers: { authorization: `Bearer ${adminToken}` },
    body,
  });
  assert.equal(malformedDoctor.status, 400);
  assert.equal(malformedDoctor.body.error.code, 'VALIDATION_ERROR');

  const missingDoctor = await call('POST', '/api/v1/doctors/ffffffffffffffffffffffff/slots/generate', {
    headers: { authorization: `Bearer ${adminToken}` },
    body,
  });
  assert.equal(missingDoctor.status, 404);
  assert.equal(missingDoctor.body.error.code, 'NOT_FOUND');
});

test('slots: admin generates slots from the weekly schedule with break and timezone rules', async () => {
  // 2027-06-14 is a Monday — anchor for all weekday assertions below.
  assert.equal(new Date(Date.UTC(2027, 5, 14)).getUTCDay(), 1, '2027-06-14 must be a Monday');

  const schedule = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: {
      weekday: 1,
      startTime: '09:00',
      endTime: '11:00',
      slotMinutes: 30,
      breaks: [{ startTime: '10:00', endTime: '10:30' }],
    },
  });
  assert.equal(schedule.status, 201);
  slotScheduleId = schedule.body.data.schedule._id;

  const result = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-06-14', toDate: '2027-06-14' },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.generation, {
    fromDate: '2027-06-14',
    toDate: '2027-06-14',
    generated: 3,
    existing: 0,
    blocked: 1, // the 10:00–10:30 break
    removed: 0,
  });

  // Hospital day 2027-06-14 (UTC+06:00) = 2027-06-13T18:00Z .. 2027-06-14T18:00Z.
  const mondaySlots = await DoctorSlot.find({
    doctorId: doctorProfileId,
    startsAt: { $gte: new Date('2027-06-13T18:00:00.000Z'), $lt: new Date('2027-06-14T18:00:00.000Z') },
  }).sort({ startsAt: 1 }).lean();
  assert.equal(mondaySlots.length, 3, '09:00–11:00 in 30-minute slots minus the break');
  assert.deepEqual(
    mondaySlots.map((slot) => slot.startsAt.toISOString()),
    ['2027-06-14T03:00:00.000Z', '2027-06-14T03:30:00.000Z', '2027-06-14T04:30:00.000Z'],
    '09:00/09:30/10:30 hospital time stored as UTC',
  );
  assert.deepEqual(
    mondaySlots.map((slot) => slot.endsAt.toISOString()),
    ['2027-06-14T03:30:00.000Z', '2027-06-14T04:00:00.000Z', '2027-06-14T05:00:00.000Z'],
  );
  assert.ok(mondaySlots.every((slot) => slot.status === 'AVAILABLE'), 'fresh slots start AVAILABLE');
  assert.ok(mondaySlots.every((slot) => slot.appointmentId == null), 'fresh slots carry no appointment');
  assert.ok(!mondaySlots.some((slot) => slot.startsAt.toISOString() === '2027-06-14T04:00:00.000Z'), 'the break slot is not created');
});

test('slots: repeated generation is idempotent and never resets a booked slot', async () => {
  const rerun = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-06-14', toDate: '2027-06-14' },
  });
  assert.equal(rerun.status, 200);
  assert.deepEqual(rerun.body.data.generation, {
    fromDate: '2027-06-14',
    toDate: '2027-06-14',
    generated: 0,
    existing: 3,
    blocked: 1,
    removed: 0,
  }, 'a second run over the same window must not create duplicates');

  const countAfterRerun = await DoctorSlot.countDocuments({
    doctorId: doctorProfileId,
    startsAt: { $gte: new Date('2027-06-13T18:00:00.000Z'), $lt: new Date('2027-06-14T18:00:00.000Z') },
  });
  assert.equal(countAfterRerun, 3);

  // Simulate a booking on the first slot (the real booking flow is Phase 2).
  const firstStart = new Date('2027-06-14T03:00:00.000Z');
  const appointmentId = new mongoose.Types.ObjectId();
  bookedSlotStartsAt = firstStart.toISOString();
  bookedAppointmentId = String(appointmentId);
  await DoctorSlot.updateOne(
    { doctorId: doctorProfileId, startsAt: firstStart },
    { $set: { status: 'BOOKED', appointmentId } },
  );

  const afterBooking = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-06-14', toDate: '2027-06-14' },
  });
  assert.equal(afterBooking.status, 200);
  assert.equal(afterBooking.body.data.generation.generated, 0);
  assert.equal(afterBooking.body.data.generation.existing, 3, 'the booked slot still counts as existing');

  const booked = await DoctorSlot.findOne({ doctorId: doctorProfileId, startsAt: firstStart }).lean();
  assert.ok(booked, 'the booked slot must survive regeneration');
  assert.equal(booked.status, 'BOOKED', 'generation must never reset BOOKED to AVAILABLE');
  assert.equal(String(booked.appointmentId), bookedAppointmentId, 'generation must never touch appointmentId');
});

test('slots: full-day and partial blocked times exclude the covered slots', async () => {
  const fullDay = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { type: 'leave', reason: 'Hospital conference', fullDay: true, date: '2027-06-15' },
  });
  assert.equal(fullDay.status, 201);
  tuesdayExceptionId = fullDay.body.data.blockedTime._id;

  // Tuesday 2027-06-15 has a 09:00–12:00 / 15-minute schedule (12 slots),
  // but the whole hospital-local day is blocked.
  const fullDayRun = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-06-15', toDate: '2027-06-15' },
  });
  assert.equal(fullDayRun.status, 200);
  assert.deepEqual(fullDayRun.body.data.generation, {
    fromDate: '2027-06-15',
    toDate: '2027-06-15',
    generated: 0,
    existing: 0,
    blocked: 12,
    removed: 0,
  });
  const tuesdayCount = await DoctorSlot.countDocuments({
    doctorId: doctorProfileId,
    startsAt: { $gte: new Date('2027-06-14T18:00:00.000Z'), $lt: new Date('2027-06-15T18:00:00.000Z') },
  });
  assert.equal(tuesdayCount, 0, 'a full-day exception prevents every slot that day');

  const partial = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { type: 'unavailable', reason: 'Equipment maintenance', startsAt: '2027-06-16T11:00', endsAt: '2027-06-16T12:30' },
  });
  assert.equal(partial.status, 201);
  wednesdayExceptionId = partial.body.data.blockedTime._id;

  // Wednesday 2027-06-16: 09:00–15:00 in 30-minute slots = 12 candidates;
  // 11:00, 11:30 and 12:00 overlap the 11:00–12:30 exception.
  const partialRun = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-06-16', toDate: '2027-06-16' },
  });
  assert.equal(partialRun.status, 200);
  assert.deepEqual(partialRun.body.data.generation, {
    fromDate: '2027-06-16',
    toDate: '2027-06-16',
    generated: 9,
    existing: 0,
    blocked: 3,
    removed: 0,
  });

  const wednesdaySlots = await DoctorSlot.find({
    doctorId: doctorProfileId,
    startsAt: { $gte: new Date('2027-06-15T18:00:00.000Z'), $lt: new Date('2027-06-16T18:00:00.000Z') },
  }).sort({ startsAt: 1 }).lean();
  assert.deepEqual(
    wednesdaySlots.map((slot) => slot.startsAt.toISOString()),
    [
      '2027-06-16T03:00:00.000Z', // 09:00
      '2027-06-16T03:30:00.000Z', // 09:30
      '2027-06-16T04:00:00.000Z', // 10:00
      '2027-06-16T04:30:00.000Z', // 10:30
      // 11:00 / 11:30 / 12:00 excluded by the exception
      '2027-06-16T06:30:00.000Z', // 12:30 — starts exactly when the exception ends
      '2027-06-16T07:00:00.000Z',
      '2027-06-16T07:30:00.000Z',
      '2027-06-16T08:00:00.000Z',
      '2027-06-16T08:30:00.000Z',
    ],
    'only slots clear of the exception are materialized',
  );
});

test('slots: schedule changes reconcile stale slots but preserve booked ones', async () => {
  // Shorten Monday's window from 09:00 to 10:00 (break stays inside).
  const update = await call('PATCH', `/api/v1/schedules/${slotScheduleId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { startTime: '10:00' },
  });
  assert.equal(update.status, 200);
  assert.equal(update.body.data.schedule.startTime, '10:00');

  const rerun = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-06-14', toDate: '2027-06-14' },
  });
  assert.equal(rerun.status, 200);
  assert.deepEqual(rerun.body.data.generation, {
    fromDate: '2027-06-14',
    toDate: '2027-06-14',
    generated: 0,
    existing: 1, // 10:30–11:00 survives
    blocked: 1, // 10:00–10:30 break
    removed: 1, // the stale 09:30 slot is reconciled away
  }, 'stale unbooked slots are removed after the schedule changes');

  const remaining = await DoctorSlot.find({
    doctorId: doctorProfileId,
    startsAt: { $gte: new Date('2027-06-13T18:00:00.000Z'), $lt: new Date('2027-06-14T18:00:00.000Z') },
  }).sort({ startsAt: 1 }).lean();
  assert.deepEqual(
    remaining.map((slot) => `${slot.startsAt.toISOString()} ${slot.status}`),
    [`${bookedSlotStartsAt} BOOKED`, '2027-06-14T04:30:00.000Z AVAILABLE'],
    'the booked slot is never deleted; only the stale unbooked one is',
  );
  assert.equal(String(remaining[0].appointmentId), bookedAppointmentId, 'the appointment reference survives reconciliation');

  const rerunAgain = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-06-14', toDate: '2027-06-14' },
  });
  assert.equal(rerunAgain.status, 200);
  assert.deepEqual(rerunAgain.body.data.generation, {
    fromDate: '2027-06-14',
    toDate: '2027-06-14',
    generated: 0,
    existing: 1,
    blocked: 1,
    removed: 0,
  }, 'reconciliation itself is idempotent');
});

test('slots: removing an exception restores the previously blocked slots', async () => {
  const remove = await call('DELETE', `/api/v1/blocked-times/${wednesdayExceptionId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(remove.status, 200);

  const rerun = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-06-16', toDate: '2027-06-16' },
  });
  assert.equal(rerun.status, 200);
  assert.deepEqual(rerun.body.data.generation, {
    fromDate: '2027-06-16',
    toDate: '2027-06-16',
    generated: 3, // the three slots the exception had blocked
    existing: 9,
    blocked: 0,
    removed: 0,
  }, 'slots blocked only by an exception come back once it is removed');

  const count = await DoctorSlot.countDocuments({
    doctorId: doctorProfileId,
    startsAt: { $gte: new Date('2027-06-15T18:00:00.000Z'), $lt: new Date('2027-06-16T18:00:00.000Z') },
  });
  assert.equal(count, 12, 'the full working day is materialized again');
});

test('slots: an overnight exception blocks slots on both sides of the date boundary', async () => {
  assert.equal(new Date(Date.UTC(2027, 5, 19)).getUTCDay(), 6, '2027-06-19 must be a Saturday');
  assert.equal(new Date(Date.UTC(2027, 5, 20)).getUTCDay(), 0, '2027-06-20 must be a Sunday');

  const saturday = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { weekday: 6, startTime: '20:00', endTime: '23:00', slotMinutes: 60 },
  });
  assert.equal(saturday.status, 201);
  saturdayScheduleId = saturday.body.data.schedule._id;

  const sunday = await call('POST', `/api/v1/doctors/${doctorProfileId}/schedules`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { weekday: 0, startTime: '05:00', endTime: '08:00', slotMinutes: 60 },
  });
  assert.equal(sunday.status, 201);
  sundayScheduleId = sunday.body.data.schedule._id;

  // Cross-midnight block: 2027-06-19T22:00 → 2027-06-20T06:00 hospital time.
  const exception = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { type: 'unavailable', reason: 'Overnight maintenance', startsAt: '2027-06-19T22:00', endsAt: '2027-06-20T06:00' },
  });
  assert.equal(exception.status, 201);
  boundaryExceptionId = exception.body.data.blockedTime._id;
  assert.equal(new Date(exception.body.data.blockedTime.startsAt).toISOString(), '2027-06-19T16:00:00.000Z');
  assert.equal(new Date(exception.body.data.blockedTime.endsAt).toISOString(), '2027-06-20T00:00:00.000Z');

  const result = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-06-19', toDate: '2027-06-20' },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.generation, {
    fromDate: '2027-06-19',
    toDate: '2027-06-20',
    generated: 4, // Sat 20:00/21:00 + Sun 06:00/07:00
    existing: 0,
    blocked: 2, // Sat 22:00 and Sun 05:00, both swallowed by the overnight block
    removed: 0,
  });

  const slots = await DoctorSlot.find({
    doctorId: doctorProfileId,
    startsAt: { $gte: new Date('2027-06-18T18:00:00.000Z'), $lt: new Date('2027-06-20T18:00:00.000Z') },
  }).sort({ startsAt: 1 }).lean();
  assert.deepEqual(
    slots.map((slot) => slot.startsAt.toISOString()),
    [
      '2027-06-19T14:00:00.000Z', // Sat 20:00
      '2027-06-19T15:00:00.000Z', // Sat 21:00 — ends exactly when the block starts
      '2027-06-20T00:00:00.000Z', // Sun 06:00 — starts exactly when the block ends
      '2027-06-20T01:00:00.000Z', // Sun 07:00
    ],
    'the block reaches across midnight without leaking slots outside it',
  );
  assert.ok(slots.every((slot) => slot.startsAt < slot.endsAt), 'every slot stays inside a single working window');
});

test('slots: invalid, excessive and unavailable requests are rejected', async () => {
  const cases: Array<Record<string, unknown>> = [
    { fromDate: '2027-06-20', toDate: '2027-06-14' }, // reversed range
    { fromDate: '2027-06-31', toDate: '2027-06-31' }, // impossible calendar date
    { fromDate: '06/14/2027', toDate: '2027-06-14' }, // wrong format
    { fromDate: '2027-06-14' }, // missing toDate
    { toDate: '2027-06-14' }, // missing fromDate
    { fromDate: '2027-06-14', toDate: '2027-06-14', unknownField: true }, // unknown key
    { fromDate: '2027-07-01', toDate: '2027-08-01' }, // 32 days: over the cap
    { fromDate: '2027-06-01', toDate: '2027-08-01' }, // 62 days: far over the cap
  ];
  for (const body of cases) {
    const result = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body,
    });
    assert.equal(result.status, 422, `expected 422 for ${JSON.stringify(body)}`);
    assert.equal(result.body.error.code, 'VALIDATION_ERROR');
  }

  // The maximum inclusive span (31 days) is accepted. July 2027 has 4 Mon×2
  // (1 break-blocked each) + 4 Tue×12 + 4 Wed×12 + 5 Fri×9 + 5 Sat×3 +
  // 4 Sun×3 = 176 candidates = 172 generated + 4 blocked.
  const maxSpan = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-07-01', toDate: '2027-07-31' },
  });
  assert.equal(maxSpan.status, 200);
  assert.deepEqual(maxSpan.body.data.generation, {
    fromDate: '2027-07-01',
    toDate: '2027-07-31',
    generated: 172,
    existing: 0,
    blocked: 4,
    removed: 0,
  });

  const deactivate = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: false },
  });
  assert.equal(deactivate.status, 200);

  const whileInactive = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-06-14', toDate: '2027-06-14' },
  });
  assert.equal(whileInactive.status, 422, 'inactive doctors cannot receive generated slots');
  assert.equal(whileInactive.body.error.code, 'VALIDATION_ERROR');

  const reactivate = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: true },
  });
  assert.equal(reactivate.status, 200);
});

test('slots: the owning doctor generates for their own profile and admin for any doctor', async () => {
  // 2027-06-18 is a Friday: 10:00–14:00 in 25-minute slots = 9 whole slots.
  const ownRun = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${doctorToken}` },
    body: { fromDate: '2027-06-18', toDate: '2027-06-18' },
  });
  assert.equal(ownRun.status, 200);
  assert.deepEqual(ownRun.body.data.generation, {
    fromDate: '2027-06-18',
    toDate: '2027-06-18',
    generated: 9,
    existing: 0,
    blocked: 0,
    removed: 0,
  });

  const fridaySlots = await DoctorSlot.find({
    doctorId: doctorProfileId,
    startsAt: { $gte: new Date('2027-06-17T18:00:00.000Z'), $lt: new Date('2027-06-18T18:00:00.000Z') },
  }).sort({ startsAt: 1 }).lean();
  assert.equal(fridaySlots.length, 9);
  assert.equal(fridaySlots[0].startsAt.toISOString(), '2027-06-18T04:00:00.000Z', '10:00 hospital time');
  assert.equal(
    fridaySlots[8].endsAt.toISOString(),
    '2027-06-18T07:45:00.000Z',
    'the partial 25-minute remainder past 14:00 is not materialized',
  );

  // Admin may generate for a different doctor (their Monday 09:00–12:00 / 20m).
  const otherDoctor = await call('POST', `/api/v1/doctors/${secondProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-06-14', toDate: '2027-06-14' },
  });
  assert.equal(otherDoctor.status, 200);
  assert.deepEqual(otherDoctor.body.data.generation, {
    fromDate: '2027-06-14',
    toDate: '2027-06-14',
    generated: 9,
    existing: 0,
    blocked: 0,
    removed: 0,
  });
});

test('slots: the unique doctor/start-time index backstops duplicate slots', async () => {
  const slot = await DoctorSlot.findOne({ doctorId: doctorProfileId }).lean();
  assert.ok(slot, 'generated slots must exist before the duplicate check');

  await assert.rejects(
    DoctorSlot.create({
      doctorId: slot.doctorId,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      status: 'AVAILABLE',
      appointmentId: null,
    }),
    (error: any) => error?.code === 11000,
    'a duplicate { doctorId, startsAt } slot must be rejected by the index',
  );

  const slotIndexes = await DoctorSlot.collection.indexes();
  const uniqueIndex = slotIndexes.find((index) => index.unique && (index.key as any).doctorId === 1 && (index.key as any).startsAt === 1);
  assert.ok(uniqueIndex, 'the unique index must exist at runtime');
  assert.equal(uniqueIndex.name, 'uniq_doctor_slot_start');
});

test('slots: generation runs are audited with their counts', async () => {
  const runs = await AuditLog.find({ action: 'slots.generated', resourceId: doctorProfileId }).lean();
  assert.ok(runs.length >= 10, `expected at least 10 audited generation runs, got ${runs.length}`);

  const firstRun = runs.find((entry) => entry.summary?.fromDate === '2027-06-14' && entry.summary?.generated === 3);
  assert.ok(firstRun, 'the first generation run is audited with its counts');
  assert.equal(firstRun.summary.blocked, 1);
  assert.equal(String(firstRun.resourceType), 'slot');

  const reconcileRun = runs.find((entry) => entry.summary?.removed === 1);
  assert.ok(reconcileRun, 'the reconciliation run reports its removed count');

  const maxSpanRun = runs.find((entry) => entry.summary?.fromDate === '2027-07-01' && entry.summary?.toDate === '2027-07-31');
  assert.ok(maxSpanRun, 'the 31-day run is audited');
  assert.equal(maxSpanRun.summary.generated, 172);
  assert.equal(maxSpanRun.summary.blocked, 4);

  assert.ok(
    runs.some((entry) => String(entry.actorUserId) === doctorUserId),
    'the doctors own generation run is attributed to the doctor',
  );
  assert.ok(
    runs.some((entry) => String(entry.actorUserId) !== doctorUserId),
    'the admin generation runs are attributed to the admin',
  );
});

// ---------------------------------------------------------------------------
// Prompt 10: available slot browsing
// ---------------------------------------------------------------------------

test('slots-browse: any authenticated caller can read availability, anonymous cannot', async () => {
  const query = `?doctorId=${doctorProfileId}&date=2027-06-16`;

  const anonymous = await call('GET', `/api/v1/slots${query}`);
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.body.error.code, 'UNAUTHENTICATED');

  for (const [label, token] of [
    ['patient', patientToken],
    ['admin', adminToken],
    ['doctor', doctorToken],
    ['receptionist', receptionistToken],
  ] as const) {
    const result = await call('GET', `/api/v1/slots${query}`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(result.status, 200, `${label} callers may browse availability`);
    assert.ok(Array.isArray(result.body.data.items), `${label} callers receive an items array`);
  }
});

test('slots-browse: department and doctor filtering feed the booking flow', async () => {
  const cardiology = await call('GET', `/api/v1/doctors?departmentId=${cardiologyId}&limit=100`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(cardiology.status, 200);
  assert.deepEqual(cardiology.body.data.items.map((item: { _id: string }) => item._id), [doctorProfileId]);

  const neurology = await call('GET', `/api/v1/doctors?departmentId=${neurologyId}&limit=100`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(neurology.status, 200);
  assert.deepEqual(neurology.body.data.items, [], 'a doctor whose account is not active is filtered out');

  const created = await call('POST', '/api/v1/departments', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { name: 'Radiology' },
  });
  assert.equal(created.status, 201);
  const emptyId = String(created.body.data.department._id);
  const noDoctors = await call('GET', `/api/v1/doctors?departmentId=${emptyId}&limit=100`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(noDoctors.status, 200);
  assert.deepEqual(noDoctors.body.data.items, [], 'a department without doctors yields an empty list');
});

test('slots-browse: only available unreserved slots are returned', async () => {
  const dayStart = new Date('2027-06-15T18:00:00.000Z');
  const dayEnd = new Date('2027-06-16T18:00:00.000Z');
  const before = await DoctorSlot.find({ doctorId: doctorProfileId, startsAt: { $gte: dayStart, $lt: dayEnd } })
    .sort({ startsAt: 1 }).lean();
  assert.equal(before.length, 12, 'the Wednesday schedule must already be materialized by Prompt 9');

  const booked = before[0]; // 09:00 — taken by an appointment
  const blocked = before[1]; // 09:30 — explicitly blocked
  const reserved = before[2]; // 10:00 — still AVAILABLE but already carrying an appointment id
  const appointmentId = new mongoose.Types.ObjectId();
  await DoctorSlot.updateOne({ _id: booked._id }, { $set: { status: 'BOOKED', appointmentId } });
  await DoctorSlot.updateOne({ _id: blocked._id }, { $set: { status: 'BLOCKED' } });
  await DoctorSlot.updateOne({ _id: reserved._id }, { $set: { appointmentId } });

  const result = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-16`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(result.status, 200);
  const starts = result.body.data.items.map((item: { startsAt: string }) => item.startsAt);
  assert.equal(starts.length, 9, 'booked, blocked and appointment-linked slots are excluded');
  assert.ok(!starts.includes(booked.startsAt.toISOString()), 'the BOOKED slot is never offered');
  assert.ok(!starts.includes(blocked.startsAt.toISOString()), 'the BLOCKED slot is never offered');
  assert.ok(!starts.includes(reserved.startsAt.toISOString()), 'an AVAILABLE row with an appointment is never offered');
  assert.deepEqual(starts, [...starts].sort(), 'slots are returned in chronological order');

  // Restore the fixture for the tests below.
  await DoctorSlot.updateOne({ _id: booked._id }, { $set: { status: 'AVAILABLE', appointmentId: null } });
  await DoctorSlot.updateOne({ _id: blocked._id }, { $set: { status: 'AVAILABLE', appointmentId: null } });
  await DoctorSlot.updateOne({ _id: reserved._id }, { $set: { appointmentId: null } });
});

test('slots-browse: past slots are never offered', async () => {
  // This row is otherwise perfectly valid for the active Monday schedule
  // (2020-06-15 is a Monday; 10:30–11:00 sits inside the 10:00–11:00 window
  // and starts exactly when the 10:00–10:30 break ends), so only the
  // "not in the past" rule can keep it out of the response.
  assert.equal(new Date(Date.UTC(2020, 5, 15)).getUTCDay(), 1, '2020-06-15 must be a Monday');
  const past = await DoctorSlot.create({
    doctorId: doctorProfileId,
    startsAt: new Date('2020-06-15T04:30:00.000Z'),
    endsAt: new Date('2020-06-15T05:00:00.000Z'),
    status: 'AVAILABLE',
    appointmentId: null,
  });

  const result = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2020-06-15`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.items, [], 'a slot that already started must not be offered');

  await DoctorSlot.deleteOne({ _id: past._id });
});

test('slots-browse: inactive doctor, user or department yield no availability', async () => {
  const read = () => call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-16`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });

  const baseline = await read();
  assert.equal(baseline.status, 200);
  assert.equal(baseline.body.data.items.length, 12, 'everything active → the full working day is offered');

  const deactivate = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: false },
  });
  assert.equal(deactivate.status, 200);
  const inactiveProfile = await read();
  assert.equal(inactiveProfile.status, 200);
  assert.deepEqual(inactiveProfile.body.data.items, [], 'an inactive profile has no bookable slots');
  const reactivateProfile = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: true },
  });
  assert.equal(reactivateProfile.status, 200);

  const suspend = await call('PATCH', `/api/v1/users/${doctorUserId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'suspended' },
  });
  assert.equal(suspend.status, 200);
  const inactiveUser = await read();
  assert.equal(inactiveUser.status, 200);
  assert.deepEqual(inactiveUser.body.data.items, [], 'a suspended account has no bookable slots');
  const restoreUser = await call('PATCH', `/api/v1/users/${doctorUserId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'active' },
  });
  assert.equal(restoreUser.status, 200);

  const deactivateDepartment = await call('PATCH', `/api/v1/departments/${cardiologyId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: false },
  });
  assert.equal(deactivateDepartment.status, 200);
  const inactiveDepartment = await read();
  assert.equal(inactiveDepartment.status, 200);
  assert.deepEqual(inactiveDepartment.body.data.items, [], 'an inactive department has no bookable slots');
  const restoreDepartment = await call('PATCH', `/api/v1/departments/${cardiologyId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: true },
  });
  assert.equal(restoreDepartment.status, 200);
});

test('slots-browse: stale slots conflicting with schedules, breaks or exceptions are hidden', async () => {
  // Two stale-but-AVAILABLE rows on Monday: one outside the current working
  // window (09:30, before the 10:00 start) and one inside the 10:00–10:30 break.
  const outsideWindow = await DoctorSlot.create({
    doctorId: doctorProfileId,
    startsAt: new Date('2027-06-14T03:30:00.000Z'), // 09:30 Dhaka
    endsAt: new Date('2027-06-14T04:00:00.000Z'),
    status: 'AVAILABLE',
    appointmentId: null,
  });
  const insideBreak = await DoctorSlot.create({
    doctorId: doctorProfileId,
    startsAt: new Date('2027-06-14T04:00:00.000Z'), // 10:00 Dhaka — the break
    endsAt: new Date('2027-06-14T04:30:00.000Z'),
    status: 'AVAILABLE',
    appointmentId: null,
  });

  const monday = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-14`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(monday.status, 200);
  assert.deepEqual(
    monday.body.data.items.map((item: { startsAt: string }) => item.startsAt),
    ['2027-06-14T04:30:00.000Z'],
    'only the slot inside the current window and clear of the break survives (09:00 is booked)',
  );

  await DoctorSlot.deleteOne({ _id: outsideWindow._id });
  await DoctorSlot.deleteOne({ _id: insideBreak._id });

  // A new exception over the middle of Wednesday hides otherwise-valid rows
  // that are still stored as AVAILABLE (stale data).
  const exception = await call('POST', `/api/v1/doctors/${doctorProfileId}/blocked-times`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { type: 'unavailable', reason: 'Equipment maintenance', startsAt: '2027-06-16T11:00', endsAt: '2027-06-16T12:30' },
  });
  assert.equal(exception.status, 201);
  const exceptionId = String(exception.body.data.blockedTime._id);

  const wednesday = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-16`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(wednesday.status, 200);
  const starts = wednesday.body.data.items.map((item: { startsAt: string }) => item.startsAt);
  assert.equal(starts.length, 9, 'the exception-covered rows are hidden although they still exist');
  assert.ok(!starts.includes('2027-06-16T05:00:00.000Z'), '11:00 Dhaka is covered');
  assert.ok(!starts.includes('2027-06-16T05:30:00.000Z'), '11:30 Dhaka is covered');
  assert.ok(!starts.includes('2027-06-16T06:00:00.000Z'), '12:00 Dhaka is covered');
  assert.ok(starts.includes('2027-06-16T06:30:00.000Z'), '12:30 Dhaka starts when the block ends');

  const removed = await call('DELETE', `/api/v1/blocked-times/${exceptionId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(removed.status, 200);
});

test('slots-browse: hospital-timezone day boundaries decide what a date returns', async () => {
  // 2027-07-03 is a Saturday and 2027-07-04 a Sunday in the hospital calendar.
  assert.equal(new Date(Date.UTC(2027, 6, 3)).getUTCDay(), 6, '2027-07-03 must be a Saturday');
  assert.equal(new Date(Date.UTC(2027, 6, 4)).getUTCDay(), 0, '2027-07-04 must be a Sunday');

  const saturday = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-07-03`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(saturday.status, 200);
  assert.deepEqual(
    saturday.body.data.items.map((item: { startsAt: string }) => item.startsAt),
    ['2027-07-03T14:00:00.000Z', '2027-07-03T15:00:00.000Z', '2027-07-03T16:00:00.000Z'], // 20:00/21:00/22:00 Dhaka
  );

  const sunday = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-07-04`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(sunday.status, 200);
  assert.deepEqual(
    sunday.body.data.items.map((item: { startsAt: string }) => item.startsAt),
    // 05:00 Dhaka on 2027-07-04 equals 2027-07-03T23:00Z — the previous UTC
    // day: a UTC-day query would miss it, a hospital-day query must not.
    ['2027-07-03T23:00:00.000Z', '2027-07-04T00:00:00.000Z', '2027-07-04T01:00:00.000Z'],
  );

  // The overnight exception from Prompt 9 still spans
  // 2027-06-19T22:00 → 2027-06-20T06:00 Dhaka (16:00Z → 00:00Z).
  const boundarySaturday = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-19`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.deepEqual(
    boundarySaturday.body.data.items.map((item: { startsAt: string }) => item.startsAt),
    ['2027-06-19T14:00:00.000Z', '2027-06-19T15:00:00.000Z'], // 20:00/21:00, the block starts at 22:00
  );
  const boundarySunday = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-20`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.deepEqual(
    boundarySunday.body.data.items.map((item: { startsAt: string }) => item.startsAt),
    ['2027-06-20T00:00:00.000Z', '2027-06-20T01:00:00.000Z'], // 06:00/07:00, the block ends at 06:00
  );
});

test('slots-browse: invalid doctor or date queries are rejected', async () => {
  const cases: Array<[string, string]> = [
    ['/api/v1/slots?date=2027-06-16', 'missing doctorId'],
    [`/api/v1/slots?doctorId=${doctorProfileId}`, 'missing date'],
    ['/api/v1/slots?doctorId=not-an-id&date=2027-06-16', 'malformed doctorId'],
    [`/api/v1/slots?doctorId=${doctorProfileId}&date=2027-13-01`, 'impossible month'],
    [`/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-31`, 'impossible day'],
    [`/api/v1/slots?doctorId=${doctorProfileId}&date=06/14/2027`, 'wrong date format'],
    [`/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-16T00:00`, 'not a bare calendar date'],
  ];
  for (const [pathName, label] of cases) {
    const result = await call('GET', pathName, { headers: { authorization: `Bearer ${patientToken}` } });
    assert.equal(result.status, 400, `expected 400 for ${label}`);
    assert.equal(result.body.error.code, 'VALIDATION_ERROR', label);
  }

  const unknown = await call('GET', '/api/v1/slots?doctorId=ffffffffffffffffffffffff&date=2027-06-16', {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error.code, 'NOT_FOUND');
});

test('slots-browse: empty availability stays empty and the GET never generates', async () => {
  // Thursday has no weekly schedule for this doctor at all.
  const noSchedule = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-17`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(noSchedule.status, 200);
  assert.equal(noSchedule.body.data.date, '2027-06-17');
  assert.equal(noSchedule.body.data.doctor._id, doctorProfileId);
  assert.ok(noSchedule.body.data.doctor.user?.fullName, 'safe doctor details accompany the empty result');
  assert.equal(noSchedule.body.data.doctor.departmentIds[0]._id, cardiologyId);
  assert.deepEqual(noSchedule.body.data.items, []);

  // A scheduled day (Monday 2027-06-21) whose slots were never generated
  // also stays empty — browsing must not materialize anything server-side.
  const never = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-21`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(never.status, 200);
  assert.deepEqual(never.body.data.items, [], 'browsing does not generate slots');

  const count = await DoctorSlot.countDocuments({
    doctorId: doctorProfileId,
    startsAt: { $gte: new Date('2027-06-20T18:00:00.000Z'), $lt: new Date('2027-06-21T18:00:00.000Z') },
  });
  assert.equal(count, 0, 'GET /slots must never write to the doctorSlots collection');
});

test('slots-browse: responses never expose account or appointment data', async () => {
  const result = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-16`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(result.status, 200);

  const serialized = JSON.stringify(result.body);
  for (const secret of ['passwordHash', 'refreshToken', 'accessToken', 'tokenHash', 'appointmentId', 'email', '@example.test']) {
    assert.ok(!serialized.includes(secret), `"${secret}" must never appear in a slots response`);
  }

  const doctor = result.body.data.doctor;
  assert.deepEqual(
    Object.keys(doctor).sort(),
    ['_id', 'consultationFeeMinor', 'currency', 'departmentIds', 'doctorCode', 'specialty', 'user'],
    'the doctor shape carries only public booking fields',
  );
  assert.deepEqual(Object.keys(doctor.user).sort(), ['fullName', 'id'], 'no email, role or account status');
  for (const item of result.body.data.items) {
    assert.deepEqual(Object.keys(item).sort(), ['_id', 'endsAt', 'startsAt'], 'slot rows expose only times');
  }
});

﻿test('appointments: concurrent booking of the same slot admits exactly one', async () => {
  // Ensure the doctor profile is active.
  const reactivate = await call('PATCH', `/api/v1/doctors/${doctorProfileId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { isActive: true },
  });
  assert.equal(reactivate.status, 200);

  // Create a second patient directly in the database + log in to get a token.
  const secondPatientEmail = 'second.patient.integration@example.test';
  const secondPatientPassword = 'IntegrationPatient!2345';
  const secondUser = await User.create({
    fullName: 'Second Integration Patient',
    email: secondPatientEmail,
    passwordHash: await (await import('bcryptjs')).default.hash(secondPatientPassword, 12),
    role: 'patient',
    status: 'active',
  });
  await PatientProfile.create({
    userId: secondUser._id,
    patientNumber: 'P-SECOND-001',
  });
  const secondLogin = await call('POST', '/api/v1/auth/login', {
    body: { identifier: secondPatientEmail, password: secondPatientPassword },
  });
  assert.equal(secondLogin.status, 200);
  const secondPatientToken = secondLogin.body.data.accessToken;

  // Generate slots for a future Wednesday (scheduleIdWednesday exists).
  const gen = await call('POST', `/api/v1/doctors/${doctorProfileId}/slots/generate`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { fromDate: '2027-06-16', toDate: '2027-06-16' },
  });
  assert.equal(gen.status, 200);

  // Pick an available slot via the browse API.
  const slots = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-16`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(slots.status, 200);
  assert.ok(Array.isArray(slots.body.data.items) && slots.body.data.items.length > 0, 'need at least one available slot');
  const slotId = slots.body.data.items[0]._id;

  // Two concurrent bookings for the same slot.
  const [r1, r2] = await Promise.all([
    call('POST', '/api/v1/appointments', {
      headers: { authorization: `Bearer ${patientToken}` },
      body: { slotId },
    }),
    call('POST', '/api/v1/appointments', {
      headers: { authorization: `Bearer ${secondPatientToken}` },
      body: { slotId },
    }),
  ]);

  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [201, 409], 'exactly one booking must succeed and the other must conflict');

  const winner = r1.status === 201 ? r1 : r2;
  const loser = r1.status === 409 ? r1 : r2;
  assert.equal(loser.body.error.code, 'SLOT_ALREADY_BOOKED');

  const appointmentId = winner.body.data.appointment.id;
  const serialNumber = winner.body.data.appointment.serialNumber;

  // Exactly one active Appointment for this slot.
  const activeCount = await Appointment.countDocuments({ slotId, isActiveBooking: true });
  assert.equal(activeCount, 1, 'exactly one active appointment may own the slot');

  // The slot is BOOKED and linked to the successful appointment.
  const slotDoc = await DoctorSlot.findById(slotId).lean();
  assert.ok(slotDoc, 'the slot must still exist');
  assert.equal(slotDoc.status, 'BOOKED');
  assert.equal(String(slotDoc.appointmentId), appointmentId);

  // QueueCounter incremented exactly once for this doctor/date.
  const counter = await QueueCounter.findOne({ doctorId: doctorProfileId, dateKey: '2027-06-16' }).lean();
  assert.ok(counter, 'a queue counter must exist');
  assert.equal(counter.lastSerial, serialNumber);

  // Audit record written.
  const audit = await AuditLog.findOne({ action: 'appointment.created', resourceId: appointmentId }).lean();
  assert.ok(audit, 'an audit record must be written for the booking');

  // Failed booking leaves no orphan appointment.
  const totalForSlot = await Appointment.countDocuments({ slotId });
  assert.equal(totalForSlot, 1, 'no orphan appointment from the failed booking');
});

test('patients directory: staff search works and other roles are rejected', async () => {
  const anonymous = await call('GET', '/api/v1/patients');
  assert.equal(anonymous.status, 401);

  const byPatient = await call('GET', '/api/v1/patients', {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(byPatient.status, 403);
  assert.equal(byPatient.body.error.code, 'FORBIDDEN');

  const byDoctor = await call('GET', '/api/v1/patients', {
    headers: { authorization: `Bearer ${doctorToken}` },
  });
  assert.equal(byDoctor.status, 403, 'doctors resolve patients only through their own appointments');

  const byReceptionist = await call('GET', '/api/v1/patients?search=patient.integration', {
    headers: { authorization: `Bearer ${receptionistToken}` },
  });
  assert.equal(byReceptionist.status, 200);
  const match = byReceptionist.body.data.items.find((item: any) => item.email === PATIENT_EMAIL);
  assert.ok(match, 'searching by email must find the registered patient');
  assert.ok(match.patientNumber, 'the staff directory carries the patient number');

  const serialized = JSON.stringify(byReceptionist.body);
  for (const secret of ['passwordHash', 'refreshToken', 'accessToken', 'tokenHash']) {
    assert.ok(!serialized.includes(secret), `"${secret}" must never appear in the patient directory`);
  }

  const byAdmin = await call('GET', '/api/v1/patients?limit=100', {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(byAdmin.status, 200);
  assert.ok(byAdmin.body.data.pagination.total >= 2, 'both integration patients must be listed');
});

test('doctors/me: the signed-in doctor resolves only their own profile', async () => {
  const anonymous = await call('GET', '/api/v1/doctors/me');
  assert.equal(anonymous.status, 401);

  const byPatient = await call('GET', '/api/v1/doctors/me', { headers: { authorization: `Bearer ${patientToken}` } });
  assert.equal(byPatient.status, 403);

  const byAdmin = await call('GET', '/api/v1/doctors/me', { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(byAdmin.status, 403, 'the endpoint is doctor-only — never an identifier lookup');

  const own = await call('GET', '/api/v1/doctors/me', { headers: { authorization: `Bearer ${doctorToken}` } });
  assert.equal(own.status, 200);
  const doctor = own.body.data.doctor;
  assert.equal(doctor.user.email, 'new.doctor@example.test');
  assert.equal(doctor.user.role, 'doctor');
  assert.ok(doctor.doctorCode, 'the own-profile shape carries the generated doctor code');
  assert.ok(Array.isArray(doctor.departmentIds), 'the linked departments come back as safe references');
  const serialized = JSON.stringify(own.body);
  assert.ok(!serialized.includes('passwordHash'), 'never expose authentication material');
});

test('queue/me: patients see only their own live queue for the hospital day', async () => {
  const anonymous = await call('GET', '/api/v1/queue/me');
  assert.equal(anonymous.status, 401);

  const byDoctor = await call('GET', '/api/v1/queue/me', { headers: { authorization: `Bearer ${doctorToken}` } });
  assert.equal(byDoctor.status, 403, 'staff never read the patient queue endpoint');

  const today = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
  assert.ok(patientProfileId, 'the registered patient profile must exist');

  const otherProfile = await PatientProfile.findOne({ patientNumber: 'P-SECOND-001' }).lean();
  assert.ok(otherProfile, 'the second patient profile from the booking race test must exist');

  // Another patient is first in line and still waiting…
  await Appointment.create({
    slotId: new mongoose.Types.ObjectId(),
    patientId: otherProfile._id,
    doctorId: doctorProfileId,
    appointmentDate: today,
    serialNumber: 1,
    status: 'BOOKED',
    isActiveBooking: true,
    queueStatus: 'WAITING',
  });
  // …the caller is the one being seen now (serial 2)…
  await Appointment.create({
    slotId: new mongoose.Types.ObjectId(),
    patientId: new mongoose.Types.ObjectId(patientProfileId),
    doctorId: doctorProfileId,
    appointmentDate: today,
    serialNumber: 2,
    status: 'BOOKED',
    isActiveBooking: true,
    queueStatus: 'CALLED',
  });
  // …and a cancelled row must never appear in the live list.
  await Appointment.create({
    slotId: new mongoose.Types.ObjectId(),
    patientId: new mongoose.Types.ObjectId(patientProfileId),
    doctorId: doctorProfileId,
    appointmentDate: today,
    serialNumber: 3,
    status: 'CANCELLED',
    isActiveBooking: false,
    queueStatus: 'NOT_CHECKED_IN',
  });

  const mine = await call('GET', '/api/v1/queue/me', { headers: { authorization: `Bearer ${patientToken}` } });
  assert.equal(mine.status, 200);
  assert.equal(mine.body.data.date, today, 'the queue is scoped to the hospital-local day');
  assert.equal(mine.body.data.items.length, 1, 'only the caller’s own live appointment is returned');
  const row = mine.body.data.items[0];
  assert.equal(row.serialNumber, 2);
  assert.equal(row.queueStatus, 'CALLED');
  assert.equal(row.waitingAhead, 1, 'the waiting patient ahead is counted against the whole roster');
  assert.equal(row.nowServing, 2, 'the roster reports who the doctor is seeing');
  const serialized = JSON.stringify(mine.body);
  assert.ok(!serialized.includes('passwordHash'), 'queue rows carry no authentication material');
  assert.ok(!serialized.includes('@example.test'), 'queue rows carry no account email');
});

test('appointments cancel: staff cancellation releases the slot and is audited', async () => {
  // A real booking on the fixture Wednesday — the race test left slots open.
  const slots = await call('GET', `/api/v1/slots?doctorId=${doctorProfileId}&date=2027-06-16`, {
    headers: { authorization: `Bearer ${patientToken}` },
  });
  assert.equal(slots.status, 200);
  assert.ok(slots.body.data.items.length > 0, 'available slots must remain after the booking race test');
  const slotId = slots.body.data.items[0]._id;

  const booked = await call('POST', '/api/v1/appointments', {
    headers: { authorization: `Bearer ${patientToken}` },
    body: { slotId },
  });
  assert.equal(booked.status, 201);
  const appointmentId = booked.body.data.appointment.id;

  // Every unauthorized or malformed attempt is rejected before any change.
  const anonymous = await call('PATCH', `/api/v1/appointments/${appointmentId}`, { body: { status: 'CANCELLED' } });
  assert.equal(anonymous.status, 401);

  const byPatient = await call('PATCH', `/api/v1/appointments/${appointmentId}`, {
    headers: { authorization: `Bearer ${patientToken}` },
    body: { status: 'CANCELLED' },
  });
  assert.equal(byPatient.status, 403, 'patients do not cancel through the staff endpoint');

  const byDoctor = await call('PATCH', `/api/v1/appointments/${appointmentId}`, {
    headers: { authorization: `Bearer ${doctorToken}` },
    body: { status: 'CANCELLED' },
  });
  assert.equal(byDoctor.status, 403);

  const wrongStatus = await call('PATCH', `/api/v1/appointments/${appointmentId}`, {
    headers: { authorization: `Bearer ${receptionistToken}` },
    body: { status: 'BOOKED' },
  });
  assert.equal(wrongStatus.status, 422, 'the strict schema only accepts an explicit cancellation');

  const badId = await call('PATCH', '/api/v1/appointments/not-an-id', {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'CANCELLED' },
  });
  assert.equal(badId.status, 400);

  const untouched = await Appointment.findById(appointmentId).lean();
  assert.equal(untouched?.status, 'BOOKED', 'rejected attempts must not change anything');

  const cancelled = await call('PATCH', `/api/v1/appointments/${appointmentId}`, {
    headers: { authorization: `Bearer ${receptionistToken}` },
    body: { status: 'CANCELLED' },
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.data.appointment.status, 'CANCELLED');
  assert.equal(cancelled.body.data.appointment.slotReleased, true, 'the future slot returns to availability');

  const doc = await Appointment.findById(appointmentId).lean();
  assert.ok(doc);
  assert.equal(doc.status, 'CANCELLED');
  assert.equal(doc.isActiveBooking, false);

  const slotDoc = await DoctorSlot.findById(slotId).lean();
  assert.ok(slotDoc);
  assert.equal(slotDoc.status, 'AVAILABLE');
  assert.equal(slotDoc.appointmentId, null);

  const audit = await AuditLog.findOne({ action: 'appointment.cancelled', resourceId: appointmentId }).lean();
  assert.ok(audit, 'the cancellation must be audited inside the transaction');

  const again = await call('PATCH', `/api/v1/appointments/${appointmentId}`, {
    headers: { authorization: `Bearer ${receptionistToken}` },
    body: { status: 'CANCELLED' },
  });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'INVALID_TRANSITION');
});

test("analytics: admin sees hospital-wide summary", async () => {
  await Appointment.deleteMany({});
  await Bill.deleteMany({});
  await Appointment.insertMany([
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-06-16", serialNumber: 1, status: "BOOKED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-06-16", serialNumber: 2, status: "COMPLETED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-06-17", serialNumber: 1, status: "CANCELLED", isActiveBooking: false },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-06-17", serialNumber: 2, status: "NO_SHOW", isActiveBooking: false },
  ]);
  await Bill.insertMany([
    { appointmentId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), invoiceNumber: "INV-ADMIN-1", items: [], subtotalMinor: 500, discountMinor: 0, totalMinor: 500, paidAmountMinor: 500, status: "PAID", payments: [], currency: "BDT" },
    { appointmentId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), invoiceNumber: "INV-ADMIN-2", items: [], subtotalMinor: 300, discountMinor: 0, totalMinor: 300, paidAmountMinor: 0, status: "UNPAID", payments: [], currency: "BDT" },
  ]);

  const result = await call("GET", "/api/v1/analytics/admin", { headers: { authorization: "Bearer " + adminToken } });
  assert.equal(result.status, 200);
  assert.equal(result.body.data.totalAppointments, 4);
  assert.equal(result.body.data.appointmentsByStatus.BOOKED, 1);
  assert.equal(result.body.data.appointmentsByStatus.COMPLETED, 1);
  assert.equal(result.body.data.appointmentsByStatus.CANCELLED, 1);
  assert.equal(result.body.data.appointmentsByStatus.NO_SHOW, 1);
  assert.equal(result.body.data.revenueMinor, 500);
  assert.equal(result.body.data.unpaidBills, 1);
});

test("analytics: admin date filter", async () => {
  const result = await call("GET", "/api/v1/analytics/admin?date=2027-06-16", { headers: { authorization: "Bearer " + adminToken } });
  assert.equal(result.status, 200);
});

test("analytics: doctor only sees own data", async () => {
  await Appointment.deleteMany({ appointmentDate: "2027-06-16" });
  const otherDoctor = await DoctorProfile.create({
    userId: new mongoose.Types.ObjectId(),
    doctorCode: "DOC-ANALYTICS-OTHER",
    departmentIds: [cardiologyId],
    specialty: "Cardiology",
    consultationFeeMinor: 100,
    currency: "BDT",
    averageConsultationMinutes: 20,
    isActive: true,
  });
  await Appointment.create({
    slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: otherDoctor._id,
    appointmentDate: "2027-06-16", serialNumber: 1, status: "BOOKED", isActiveBooking: true,
  });

  const result = await call("GET", "/api/v1/analytics/doctor?date=2027-06-16", { headers: { authorization: "Bearer " + doctorToken } });
  assert.equal(result.status, 200);
  assert.equal(result.body.data.todayAppointments, 0, "doctor must not see other doctor appointments");
});

test("analytics: receptionist summary", async () => {
  await Appointment.deleteMany({ appointmentDate: "2027-06-16" });
  await Appointment.create({
    slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId,
    appointmentDate: "2027-06-16", serialNumber: 1, status: "BOOKED", isActiveBooking: true, queueStatus: "WAITING",
  });
  const result = await call("GET", "/api/v1/analytics/reception?date=2027-06-16", { headers: { authorization: "Bearer " + receptionistToken } });
  assert.equal(result.status, 200);
  assert.equal(result.body.data.todayBookings, 1);
  assert.equal(result.body.data.checkedIn, 1);
});

test("analytics: unauthorized roles rejected", async () => {
  const patient = await call("GET", "/api/v1/analytics/admin", { headers: { authorization: "Bearer " + patientToken } });
  assert.equal(patient.status, 403);
  const receptionistAdmin = await call("GET", "/api/v1/analytics/admin", { headers: { authorization: "Bearer " + receptionistToken } });
  assert.equal(receptionistAdmin.status, 403);
  const doctorAdmin = await call("GET", "/api/v1/analytics/admin", { headers: { authorization: "Bearer " + doctorToken } });
  assert.equal(doctorAdmin.status, 403);

  const anonymous = await call("GET", "/api/v1/analytics/admin");
  assert.equal(anonymous.status, 401);
});

test("analytics: empty database returns zeros", async () => {
  await Appointment.deleteMany({});
  await Bill.deleteMany({});
  const result = await call("GET", "/api/v1/analytics/admin?date=1990-01-01", { headers: { authorization: "Bearer " + adminToken } });
  assert.equal(result.status, 200);
  assert.equal(result.body.data.totalAppointments, 0);
  assert.equal(result.body.data.revenueMinor, 0);
  assert.equal(result.body.data.unpaidBills, 0);
});

test("analytics: admin date filter changes results", async () => {
  await Appointment.insertMany([
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-09-01", serialNumber: 1, status: "BOOKED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-09-01", serialNumber: 2, status: "COMPLETED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-09-02", serialNumber: 1, status: "BOOKED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-09-02", serialNumber: 2, status: "BOOKED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-09-02", serialNumber: 3, status: "CANCELLED", isActiveBooking: false },
  ]);

  const d1 = await call("GET", "/api/v1/analytics/admin?date=2027-09-01", { headers: { authorization: "Bearer " + adminToken } });
  assert.equal(d1.status, 200);
  assert.equal(d1.body.data.totalAppointments, 2);
  assert.equal(d1.body.data.appointmentsByStatus.BOOKED, 1);
  assert.equal(d1.body.data.appointmentsByStatus.COMPLETED, 1);

  const d2 = await call("GET", "/api/v1/analytics/admin?date=2027-09-02", { headers: { authorization: "Bearer " + adminToken } });
  assert.equal(d2.status, 200);
  assert.equal(d2.body.data.totalAppointments, 3);
  assert.equal(d2.body.data.appointmentsByStatus.BOOKED, 2);
  assert.equal(d2.body.data.appointmentsByStatus.CANCELLED, 1);

  assert.notEqual(d1.body.data.totalAppointments, d2.body.data.totalAppointments, "date filter must change results");
});

test("analytics: appointments by department with no double counting", async () => {
  const deptCardio = await Department.create({ name: "Analytics Cardiology", slug: "analytics-cardiology", isActive: true });
  const deptNeuro = await Department.create({ name: "Analytics Neurology", slug: "analytics-neurology", isActive: true });

  const doctorA = await DoctorProfile.create({
    userId: new mongoose.Types.ObjectId(),
    doctorCode: "DOC-ANALYTICS-A",
    departmentIds: [deptCardio._id],
    specialty: "Cardiology",
    consultationFeeMinor: 100,
    currency: "BDT",
    averageConsultationMinutes: 20,
    isActive: true,
  });
  const doctorB = await DoctorProfile.create({
    userId: new mongoose.Types.ObjectId(),
    doctorCode: "DOC-ANALYTICS-B",
    departmentIds: [deptNeuro._id],
    specialty: "Neurology",
    consultationFeeMinor: 100,
    currency: "BDT",
    averageConsultationMinutes: 20,
    isActive: true,
  });

  await Appointment.insertMany([
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorA._id, appointmentDate: "2027-10-01", serialNumber: 1, status: "BOOKED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorA._id, appointmentDate: "2027-10-01", serialNumber: 2, status: "COMPLETED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorB._id, appointmentDate: "2027-10-01", serialNumber: 1, status: "BOOKED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorB._id, appointmentDate: "2027-10-01", serialNumber: 2, status: "BOOKED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorB._id, appointmentDate: "2027-10-01", serialNumber: 3, status: "CANCELLED", isActiveBooking: false },
  ]);

  const result = await call("GET", "/api/v1/analytics/admin?date=2027-10-01", { headers: { authorization: "Bearer " + adminToken } });
  assert.equal(result.status, 200);
  assert.equal(result.body.data.totalAppointments, 5);

  const byDept = result.body.data.appointmentsByDepartment;
  assert.ok(Array.isArray(byDept));
  const cardio = byDept.find((d) => d.name === "Analytics Cardiology");
  const neuro = byDept.find((d) => d.name === "Analytics Neurology");
  assert.equal(cardio?.count, 2);
  assert.equal(neuro?.count, 3);

  const sum = byDept.reduce((s, d) => s + d.count, 0);
  assert.equal(sum, result.body.data.totalAppointments, "department counts must not double count multi-department doctors");
});

test("analytics: monthly trends ordered chronologically", async () => {
  await Appointment.insertMany([
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-03-05", serialNumber: 1, status: "BOOKED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-01-10", serialNumber: 1, status: "BOOKED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-02-20", serialNumber: 1, status: "COMPLETED", isActiveBooking: true },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-02-21", serialNumber: 2, status: "CANCELLED", isActiveBooking: false },
    { slotId: new mongoose.Types.ObjectId(), patientId: new mongoose.Types.ObjectId(), doctorId: doctorProfileId, appointmentDate: "2027-03-06", serialNumber: 2, status: "BOOKED", isActiveBooking: true },
  ]);

  const result = await call("GET", "/api/v1/analytics/admin", { headers: { authorization: "Bearer " + adminToken } });
  assert.equal(result.status, 200);

  const byMonth = result.body.data.appointmentsByMonth;
  assert.equal(byMonth["2027-01"], 1);
  assert.equal(byMonth["2027-02"], 2);
  assert.equal(byMonth["2027-03"], 2);

  const months = Object.keys(byMonth);
  const sorted = [...months].sort();
  assert.deepEqual(months, sorted, "monthly trend keys must be in chronological order");
});
