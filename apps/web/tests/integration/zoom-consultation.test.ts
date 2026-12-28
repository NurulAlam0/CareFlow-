import { after, afterEach, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { connectDatabase } from '../../src/server/config/db';
import { User } from '../../src/server/modules/users/user.model';
import { PatientProfile } from '../../src/server/modules/patients/patient-profile.model';
import { DoctorProfile } from '../../src/server/modules/doctors/doctor-profile.model';
import { Appointment } from '../../src/server/modules/appointments/appointment.model';
import { DoctorSlot } from '../../src/server/modules/schedules/doctor-slot.model';
import { PaymentTransaction } from '../../src/server/modules/payments/payment-transaction.model';
import { ZoomMeeting } from '../../src/server/modules/zoom/zoom-meeting.model';
import { AuditLog } from '../../src/server/modules/audit/audit-log.model';
import {
  createConsultation,
  getConsultation,
} from '../../src/server/modules/zoom/zoom-consultation.service';
import { GET as getConsultationRoute, POST as createConsultationRoute } from '../../src/app/api/v1/zoom-consultation/[appointmentId]/route';
import { POST as startConsultationRoute } from '../../src/app/api/v1/zoom-consultation/[appointmentId]/start/route';

// ---------------------------------------------------------------------------
// Server environment for this test process. `env` caches on first read, so the
// Zoom values must be set before the first `before()` hook runs. These are
// placeholders, never real credentials; all Zoom HTTP traffic is mocked below.
// ---------------------------------------------------------------------------
process.env.JWT_ACCESS_SECRET = 'test-secret-key-at-least-32-characters-long';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/careflow_zoom_test?replicaSet=rs0';
process.env.MONGODB_DB ??= 'careflow_zoom_test';
process.env.ZOOM_ACCOUNT_ID = 'zoom-test-account-id';
process.env.ZOOM_CLIENT_ID = 'zoom-test-client-id';
process.env.ZOOM_CLIENT_SECRET = 'zoom-test-client-secret';
process.env.ZOOM_DEFAULT_HOST_EMAIL = '';
process.env.ZOOM_DOCTOR_HOST_MAP = JSON.stringify({ 'ZOOM-DOC-1': 'doctor.one@zoom.test' });
// Short enough for the timeout test to finish quickly, long enough that the
// instant mocked responses never trip it.
process.env.ZOOM_REQUEST_TIMEOUT_MS = '500';

const DB_NAME = 'careflow_zoom_test';
const MINUTE = 60_000;

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

after(async () => {
  try {
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  } catch {
    // ignore
  }
  try {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  } catch {
    // ignore
  }
});

// ---------------------------------------------------------------------------
// Zoom API mock (no real credentials, no real network).
// ---------------------------------------------------------------------------
type MockMeeting = {
  id: number;
  join_url: string;
  start_url: string;
  topic: string;
  start_time: string;
  duration: number;
  timezone: string;
  status: string;
  host_email: string;
};

type ZoomMockState = {
  requests: { url: string; method: string }[];
  createCount: number;
  updateCount: number;
  deleteCount: number;
  meetings: Map<string, MockMeeting>;
  nextId: number;
  /** Never answers; only the AbortController can settle the promise. */
  hang: boolean;
  failCreate: { status: number; body: unknown } | null;
  failGet: { status: number; body: unknown } | null;
  failUpdate: { status: number; body: unknown } | null;
};

function makeZoomMock(): ZoomMockState {
  return {
    requests: [],
    createCount: 0,
    updateCount: 0,
    deleteCount: 0,
    meetings: new Map(),
    nextId: 100_000_000_001,
    hang: false,
    failCreate: null,
    failGet: null,
    failUpdate: null,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function installZoomMock(state: ZoomMockState): void {
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    state.requests.push({ url, method });

    if (state.hang) {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) return;
        const abort = () => reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      });
    }

    if (url.startsWith('https://zoom.us/oauth/token')) {
      return jsonResponse({ access_token: 'test-access-token-do-not-leak', expires_in: 3600 });
    }

    if (url.startsWith('https://api.zoom.us/v2/users/')) {
      state.createCount += 1;
      if (state.failCreate) return jsonResponse(state.failCreate.body, state.failCreate.status);
      const hostEmail = decodeURIComponent(url.split('/users/')[1].split('/meetings')[0]);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const id = state.nextId;
      state.nextId += 1;
      const meeting: MockMeeting = {
        id,
        join_url: `https://us02web.zoom.us/j/${id}?pwd=join-secret`,
        start_url: `https://us02web.zoom.us/s/${id}?zak=host-secret-token`,
        topic: String(body.topic ?? 'CareFlow consultation'),
        start_time: String(body.start_time ?? ''),
        duration: Number(body.duration ?? 30),
        timezone: String(body.timezone ?? 'Asia/Dhaka'),
        status: 'waiting',
        host_email: hostEmail,
      };
      state.meetings.set(String(id), meeting);
      return jsonResponse(meeting, 201);
    }

    if (url.startsWith('https://api.zoom.us/v2/meetings/')) {
      const id = decodeURIComponent(url.split('/meetings/')[1]);
      if (method === 'GET') {
        if (state.failGet) return jsonResponse(state.failGet.body, state.failGet.status);
        const meeting = state.meetings.get(id);
        if (!meeting) return jsonResponse({ message: 'Meeting does not exist.' }, 404);
        return jsonResponse(meeting);
      }
      if (method === 'PUT') {
        state.updateCount += 1;
        if (state.failUpdate) return jsonResponse(state.failUpdate.body, state.failUpdate.status);
        const meeting = state.meetings.get(id);
        if (!meeting) return jsonResponse({ message: 'Meeting does not exist.' }, 404);
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        if (typeof body.start_time === 'string') meeting.start_time = body.start_time;
        if (typeof body.duration === 'number') meeting.duration = body.duration;
        return new Response(null, { status: 204 });
      }
      if (method === 'DELETE') {
        state.deleteCount += 1;
        state.meetings.delete(id);
        return new Response(null, { status: 204 });
      }
    }

    return jsonResponse({ message: `Unexpected Zoom call: ${method} ${url}` }, 500);
  }) as typeof fetch;
}

// ---------------------------------------------------------------------------
// Fixtures.
// ---------------------------------------------------------------------------
let patientA: any;
let patientB: any;
let doctor: any;
let unassignedDoctor: any;
let admin: any;
let profileA: any;
let profileB: any;
let doctorProfile: any;
let otherDoctorProfile: any;
let serialNumber = 0;
let paymentCounter = 0;

function tokenFor(user: any): string {
  return jwt.sign({ role: user.role }, process.env.JWT_ACCESS_SECRET!, {
    subject: String(user._id),
    expiresIn: '15m',
    issuer: 'careflow-api',
    audience: 'careflow-web',
  });
}

function authFor(user: any): { userId: string; role: 'admin' | 'doctor' | 'receptionist' | 'patient'; status: string } {
  return { userId: String(user._id), role: user.role as 'admin' | 'doctor' | 'receptionist' | 'patient', status: user.status };
}

function soon(): Date {
  // Ten minutes ago: inside the join window (open 30 min before the slot).
  return new Date(Date.now() - 10 * MINUTE);
}

function inOneHour(): Date {
  return new Date(Date.now() + 60 * MINUTE);
}

async function seedPaidTransaction(appointment: any, patientProfile: any): Promise<void> {
  paymentCounter += 1;
  await PaymentTransaction.create({
    merchantTransactionId: `ZOOM-TXN-${paymentCounter}`,
    appointmentId: appointment._id,
    patientId: patientProfile._id,
    amountMinor: 70000,
    currency: 'BDT',
    status: 'paid',
    paidAt: new Date(),
    validatedAt: new Date(),
  });
}

async function seedAppointment(options: {
  status?: 'BOOKED' | 'CONFIRMED' | 'CANCELLED' | 'NO_SHOW' | 'COMPLETED';
  paid?: boolean;
  startsAt?: Date;
  patientProfile?: any;
  doctorProfile?: any;
} = {}): Promise<{ appointment: any; slot: any }> {
  const {
    status = 'CONFIRMED',
    paid = true,
    startsAt = inOneHour(),
    patientProfile = profileA,
    doctorProfile: assignedTo = doctorProfile,
  } = options;

  const slot = await DoctorSlot.create({
    doctorId: assignedTo._id,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 30 * MINUTE),
    status: 'BOOKED',
  });
  serialNumber += 1;
  const appointment = await Appointment.create({
    slotId: slot._id,
    patientId: patientProfile._id,
    doctorId: assignedTo._id,
    appointmentDate: '2027-06-16',
    serialNumber,
    status,
    isActiveBooking: true,
    consultationFeeMinor: 70000,
    currency: 'BDT',
  });
  if (paid) await seedPaidTransaction(appointment, patientProfile);
  return { appointment, slot };
}

async function readConsultation(user: any, appointmentId: unknown): Promise<Response> {
  return getConsultationRoute(
    new Request(`http://localhost:3000/api/v1/zoom-consultation/${appointmentId}`, {
      headers: { authorization: `Bearer ${tokenFor(user)}` },
    }),
    { params: { appointmentId: String(appointmentId) } },
  );
}

async function postCreate(user: any, appointmentId: unknown): Promise<Response> {
  return createConsultationRoute(
    new Request(`http://localhost:3000/api/v1/zoom-consultation/${appointmentId}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenFor(user)}` },
    }),
    { params: { appointmentId: String(appointmentId) } },
  );
}

async function postStart(user: any, appointmentId: unknown): Promise<Response> {
  return startConsultationRoute(
    new Request(`http://localhost:3000/api/v1/zoom-consultation/${appointmentId}/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenFor(user)}` },
    }),
    { params: { appointmentId: String(appointmentId) } },
  );
}

async function envelope(response: Response): Promise<any> {
  return response.json();
}

before(async () => {
  await connectDatabase();
  await mongoose.connection.dropDatabase();
  await Promise.all([
    User.createIndexes(),
    PatientProfile.createIndexes(),
    DoctorProfile.createIndexes(),
    Appointment.createIndexes(),
    DoctorSlot.createIndexes(),
    PaymentTransaction.createIndexes(),
    ZoomMeeting.createIndexes(),
    AuditLog.createIndexes(),
  ]);

  patientA = await User.create({
    fullName: 'Zoom Test Patient A',
    email: 'zoom.patient.a@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'patient',
    status: 'active',
  });
  patientB = await User.create({
    fullName: 'Zoom Test Patient B',
    email: 'zoom.patient.b@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'patient',
    status: 'active',
  });
  doctor = await User.create({
    fullName: 'Zoom Test Doctor',
    email: 'zoom.doctor@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'doctor',
    status: 'active',
  });
  unassignedDoctor = await User.create({
    fullName: 'Zoom Test Unassigned Doctor',
    email: 'zoom.unassigned@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'doctor',
    status: 'active',
  });
  admin = await User.create({
    fullName: 'Zoom Test Admin',
    email: 'zoom.admin@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'admin',
    status: 'active',
  });

  profileA = await PatientProfile.create({
    userId: patientA._id,
    patientNumber: 'ZP000001',
    address: { line1: '123 Main St', city: 'Dhaka', postalCode: '1212' },
  });
  profileB = await PatientProfile.create({
    userId: patientB._id,
    patientNumber: 'ZP000002',
    address: { line1: '456 Park Ave', city: 'Chittagong', postalCode: '4000' },
  });
  doctorProfile = await DoctorProfile.create({
    _id: new mongoose.Types.ObjectId(),
    userId: doctor._id,
    doctorCode: 'ZOOM-DOC-1',
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 20,
    isActive: true,
  });
  otherDoctorProfile = await DoctorProfile.create({
    _id: new mongoose.Types.ObjectId(),
    userId: unassignedDoctor._id,
    doctorCode: 'ZOOM-DOC-2',
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 20,
    isActive: true,
  });
});

beforeEach(async () => {
  await ZoomMeeting.deleteMany({});
  await PaymentTransaction.deleteMany({});
  await Appointment.deleteMany({});
  await DoctorSlot.deleteMany({});
});

// ---------------------------------------------------------------------------
// Creation and eligibility.
// ---------------------------------------------------------------------------
test('assigned doctor creates a Zoom meeting for a confirmed, paid appointment', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment();

  const response = await postCreate(doctor, appointment._id);
  assert.equal(response.status, 201);
  const body = await envelope(response);
  assert.equal(body.success, true);

  const meeting = body.data.meeting;
  assert.ok(meeting, 'meeting should be returned after creation');
  assert.match(meeting.zoomMeetingId, /^\d+$/);
  assert.match(meeting.joinUrl, /^https:\/\/[^/]*zoom\.(us|com)\//);
  assert.equal(body.data.state, 'upcoming');
  assert.equal(body.data.permissions.canCreate, false);

  // The response must never carry the OAuth token or the host start link.
  const raw = JSON.stringify(body);
  assert.ok(!raw.includes('test-access-token-do-not-leak'), 'access token leaked');
  assert.ok(!raw.includes('start_url'), 'host start_url leaked');
  assert.ok(!raw.includes('zak'), 'host zak token leaked');

  assert.equal(zoom.createCount, 1);
  const createRequest = zoom.requests.find((r) => r.method === 'POST' && r.url.includes('/users/'));
  assert.ok(createRequest, 'meeting must be created under a host user');
  assert.ok(createRequest.url.includes(encodeURIComponent('doctor.one@zoom.test')), 'mapped host must be used');

  const row = await ZoomMeeting.findOne({ appointmentId: appointment._id }).lean();
  assert.ok(row);
  assert.equal(row.active, true);
  assert.equal(row.status, 'scheduled');
  assert.equal(row.hostEmail, 'doctor.one@zoom.test');
  assert.equal(row.timezone, 'Asia/Dhaka');
  assert.equal(row.durationMinutes, 30);
});

test('creating a meeting requires a verified paid payment', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment({ paid: false });

  const response = await postCreate(doctor, appointment._id);
  assert.equal(response.status, 409);
  const body = await envelope(response);
  assert.equal(body.error.code, 'PAYMENT_NOT_VERIFIED');
  assert.equal(zoom.createCount, 0);
  assert.equal(await ZoomMeeting.countDocuments({ appointmentId: appointment._id }), 0);

  const read = await readConsultation(doctor, appointment._id);
  const readBody = await envelope(read);
  assert.equal(readBody.data.eligibility.eligible, false);
  assert.equal(readBody.data.eligibility.paymentVerified, false);
  assert.equal(readBody.data.permissions.canCreate, false);
});

test('creating a meeting requires a CONFIRMED appointment', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment({ status: 'BOOKED', paid: true });

  const response = await postCreate(doctor, appointment._id);
  assert.equal(response.status, 409);
  const body = await envelope(response);
  assert.equal(body.error.code, 'APPOINTMENT_NOT_CONFIRMED');
  assert.equal(zoom.createCount, 0);
  assert.equal(await ZoomMeeting.countDocuments({ appointmentId: appointment._id }), 0);
});

test('patients cannot create or modify a meeting', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment();

  const response = await postCreate(patientA, appointment._id);
  assert.equal(response.status, 403);
  const body = await envelope(response);
  assert.equal(body.error.code, 'FORBIDDEN');
  assert.equal(zoom.createCount, 0);
});

test('an unassigned doctor cannot read or create the consultation', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment();

  const read = await readConsultation(unassignedDoctor, appointment._id);
  assert.equal(read.status, 403);

  const create = await postCreate(unassignedDoctor, appointment._id);
  assert.equal(create.status, 403);
  assert.equal(zoom.createCount, 0);
});

test('the assigned doctor and the owning patient can read the consultation; others cannot', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment();
  await postCreate(doctor, appointment._id);

  const byDoctor = await readConsultation(doctor, appointment._id);
  assert.equal(byDoctor.status, 200);

  const byPatient = await readConsultation(patientA, appointment._id);
  assert.equal(byPatient.status, 200);

  const byOtherPatient = await readConsultation(patientB, appointment._id);
  assert.equal(byOtherPatient.status, 403);

  const byAdmin = await readConsultation(admin, appointment._id);
  assert.equal(byAdmin.status, 403);
});

// ---------------------------------------------------------------------------
// Idempotency: one live meeting per appointment.
// ---------------------------------------------------------------------------
test('a second create returns the existing meeting instead of a duplicate', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment();

  const first = await postCreate(doctor, appointment._id);
  assert.equal(first.status, 201);
  const firstBody = await envelope(first);

  const second = await postCreate(doctor, appointment._id);
  assert.equal(second.status, 200);
  const secondBody = await envelope(second);

  assert.equal(secondBody.data.meeting.zoomMeetingId, firstBody.data.meeting.zoomMeetingId);
  assert.equal(zoom.createCount, 1);
  assert.equal(await ZoomMeeting.countDocuments({ appointmentId: appointment._id, active: true }), 1);
});

test('concurrent creates still produce exactly one Zoom meeting', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment();
  const auth = authFor(doctor);

  const results = await Promise.all([
    createConsultation(auth, String(appointment._id)),
    createConsultation(auth, String(appointment._id)),
  ]);

  assert.equal(zoom.createCount, 1);
  assert.equal(await ZoomMeeting.countDocuments({ appointmentId: appointment._id, active: true }), 1);
  const meetingIds = results.map((r) => r.consultation.meeting?.zoomMeetingId);
  assert.equal(meetingIds[0], meetingIds[1]);
  assert.equal(results.filter((r) => r.created).length, 1);
});

// ---------------------------------------------------------------------------
// Patient join link vs. doctor host link.
// ---------------------------------------------------------------------------
test('the patient receives the join URL but never the host start URL', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment({ startsAt: soon() });
  await postCreate(doctor, appointment._id);

  const read = await readConsultation(patientA, appointment._id);
  assert.equal(read.status, 200);
  const body = await envelope(read);
  assert.equal(body.data.state, 'waiting');
  assert.equal(body.data.permissions.canJoin, true);
  assert.match(body.data.meeting.joinUrl, /^https:\/\/[^/]*zoom\.(us|com)\/j\//);

  const raw = JSON.stringify(body);
  assert.ok(!raw.includes('start_url'), 'host start_url leaked to patient');
  assert.ok(!raw.includes('zak'), 'host zak token leaked to patient');
  assert.ok(!raw.includes('/s/'), 'host start path leaked to patient');
});

test('only the assigned doctor can retrieve the host start link', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment({ startsAt: soon() });
  await postCreate(doctor, appointment._id);

  const byPatient = await postStart(patientA, appointment._id);
  assert.equal(byPatient.status, 403);

  const byOtherDoctor = await postStart(unassignedDoctor, appointment._id);
  assert.equal(byOtherDoctor.status, 403);

  const byDoctor = await postStart(doctor, appointment._id);
  assert.equal(byDoctor.status, 200);
  const body = await envelope(byDoctor);
  assert.match(body.data.startUrl, /^https:\/\/[^/]*zoom\.(us|com)\/s\//);
  assert.ok(body.data.startUrl.includes('zak='));
  // The start action still answers with the consultation read model.
  assert.ok(body.data.consultation.meeting.joinUrl);
});

// ---------------------------------------------------------------------------
// Zoom API failures: rejection, timeout, missing configuration.
// ---------------------------------------------------------------------------
test('a Zoom rejection during creation releases the reservation so a retry works', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment();
  zoom.failCreate = { status: 400, body: { message: 'The host email is invalid.' } };

  await assert.rejects(
    () => createConsultation(authFor(doctor), String(appointment._id)),
    (error: any) => {
      assert.equal(error.statusCode, 502);
      assert.equal(error.code, 'ZOOM_REJECTED');
      assert.ok(error.message.includes('host email is invalid'));
      return true;
    },
  );

  // No live reservation may survive a failed creation.
  assert.equal(await ZoomMeeting.countDocuments({ appointmentId: appointment._id, active: true }), 0);
  const failed = await ZoomMeeting.findOne({ appointmentId: appointment._id }).lean();
  assert.ok(failed);
  assert.equal(failed.status, 'failed');

  // With Zoom healthy again the same doctor can create the meeting.
  zoom.failCreate = null;
  const retry = await postCreate(doctor, appointment._id);
  assert.equal(retry.status, 201);
});

test('a Zoom timeout during creation is surfaced and releases the reservation', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  zoom.hang = true;
  const { appointment } = await seedAppointment();

  await assert.rejects(
    () => createConsultation(authFor(doctor), String(appointment._id)),
    (error: any) => {
      assert.equal(error.statusCode, 504);
      assert.equal(error.code, 'ZOOM_TIMEOUT');
      return true;
    },
  );

  assert.equal(await ZoomMeeting.countDocuments({ appointmentId: appointment._id, active: true }), 0);

  zoom.hang = false;
  const retry = await postCreate(doctor, appointment._id);
  assert.equal(retry.status, 201);
});

test('a Zoom outage never breaks the consultation read', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment({ startsAt: soon() });
  await postCreate(doctor, appointment._id);

  zoom.failGet = { status: 500, body: { message: 'Zoom is down' } };
  const read = await readConsultation(patientA, appointment._id);
  assert.equal(read.status, 200);
  const body = await envelope(read);
  assert.equal(body.data.state, 'waiting');
  assert.ok(body.data.meeting.joinUrl, 'local join URL must survive a Zoom outage');
});

// ---------------------------------------------------------------------------
// Cancellation and rescheduling.
// ---------------------------------------------------------------------------
test('a cancelled appointment retires the meeting and blocks joining', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment({ startsAt: soon() });
  await postCreate(doctor, appointment._id);
  const before = await ZoomMeeting.findOne({ appointmentId: appointment._id }).lean();
  assert.ok(before?.active);

  await Appointment.updateOne({ _id: appointment._id }, { $set: { status: 'CANCELLED' } });

  const read = await readConsultation(patientA, appointment._id);
  assert.equal(read.status, 200);
  const body = await envelope(read);
  assert.equal(body.data.state, 'cancelled');
  assert.equal(body.data.permissions.canJoin, false);
  assert.equal(body.data.meeting.joinUrl, null, 'a cancelled meeting must not expose a join URL');

  const row = await ZoomMeeting.findOne({ appointmentId: appointment._id }).lean();
  assert.equal(row?.active, false);
  assert.equal(row?.status, 'cancelled');
  assert.ok(zoom.deleteCount >= 1, 'the Zoom meeting should be deleted best-effort');
});

test('a rescheduled slot moves the existing meeting and keeps the join URL stable', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment, slot } = await seedAppointment();
  const created = await postCreate(doctor, appointment._id);
  const createdBody = await envelope(created);
  const originalJoinUrl = createdBody.data.meeting.joinUrl;

  const newStart = new Date(Date.now() + 4 * 60 * MINUTE);
  const newEnd = new Date(newStart.getTime() + 30 * MINUTE);
  await DoctorSlot.updateOne({ _id: slot._id }, { $set: { startsAt: newStart, endsAt: newEnd } });

  const read = await readConsultation(doctor, appointment._id);
  assert.equal(read.status, 200);
  const body = await envelope(read);
  assert.equal(body.data.state, 'upcoming');
  assert.equal(body.data.meeting.joinUrl, originalJoinUrl, 'join URL must stay stable across a reschedule');
  assert.ok(body.data.notice && body.data.notice.includes('updated'));

  const row = await ZoomMeeting.findOne({ appointmentId: appointment._id }).lean();
  assert.equal(row?.scheduledStartsAt.getTime(), newStart.getTime());
  assert.equal(row?.active, true);
  assert.ok(zoom.updateCount >= 1, 'Zoom PUT /meetings/{id} should have been called');
});

test('when Zoom cannot be updated after a reschedule the meeting is retired, not left live', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment, slot } = await seedAppointment();
  await postCreate(doctor, appointment._id);

  const newStart = new Date(Date.now() + 5 * 60 * MINUTE);
  await DoctorSlot.updateOne(
    { _id: slot._id },
    { $set: { startsAt: newStart, endsAt: new Date(newStart.getTime() + 30 * MINUTE) } },
  );
  zoom.failUpdate = { status: 500, body: { message: 'Zoom exploded' } };

  const read = await readConsultation(patientA, appointment._id);
  assert.equal(read.status, 200);
  const body = await envelope(read);
  assert.equal(body.data.state, 'stale');
  assert.equal(body.data.permissions.canJoin, false);
  assert.equal(body.data.meeting.joinUrl, null, 'a stale meeting must not be joinable');

  const row = await ZoomMeeting.findOne({ appointmentId: appointment._id }).lean();
  assert.equal(row?.active, false);
  assert.equal(row?.status, 'stale');
});

// ---------------------------------------------------------------------------
// Persistence, retrieval and setup errors.
// ---------------------------------------------------------------------------
test('the meeting persists without any Zoom secret and is retrievable later', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment({ startsAt: soon() });

  const created = await postCreate(doctor, appointment._id);
  const createdBody = await envelope(created);
  const meetingId = createdBody.data.meeting.zoomMeetingId;

  const row = await ZoomMeeting.findOne({ appointmentId: appointment._id }).lean();
  assert.ok(row);
  assert.equal(String(row.zoomMeetingId), meetingId);
  assert.ok(row.joinUrl);
  assert.equal(String(row.doctorId), String(doctorProfile._id));
  assert.equal(String(row.patientId), String(profileA._id));

  const serialized = JSON.stringify(row);
  assert.ok(!serialized.includes('test-access-token-do-not-leak'), 'OAuth token must never be stored');
  assert.ok(!serialized.includes('zak'), 'host start link must never be stored');
  assert.ok(!serialized.includes('start_url'), 'host start link must never be stored');

  // A later read (fresh request, fresh client) returns the same meeting.
  const read = await readConsultation(patientA, appointment._id);
  const readBody = await envelope(read);
  assert.equal(readBody.data.meeting.zoomMeetingId, meetingId);
  assert.equal(readBody.data.meeting.joinUrl, row.joinUrl);
});

test('a missing doctor host mapping is reported as a setup error, never a fake meeting', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  // ZOOM-DOC-2 is intentionally absent from ZOOM_DOCTOR_HOST_MAP and there is
  // no ZOOM_DEFAULT_HOST_EMAIL fallback.
  const { appointment } = await seedAppointment({ doctorProfile: otherDoctorProfile });

  const create = await postCreate(unassignedDoctor, appointment._id);
  assert.equal(create.status, 503);
  const body = await envelope(create);
  assert.equal(body.error.code, 'ZOOM_HOST_NOT_CONFIGURED');
  assert.equal(zoom.createCount, 0);
  assert.equal(await ZoomMeeting.countDocuments({ appointmentId: appointment._id }), 0);

  // The read path explains the setup problem instead of failing.
  const read = await readConsultation(unassignedDoctor, appointment._id);
  assert.equal(read.status, 200);
  const readBody = await envelope(read);
  assert.equal(readBody.data.setup.configured, true);
  assert.equal(readBody.data.setup.hostReady, false);
});

test('route handlers pass through the service contract end to end', async () => {
  const zoom = makeZoomMock();
  installZoomMock(zoom);
  const { appointment } = await seedAppointment({ startsAt: soon() });

  const create = await postCreate(doctor, appointment._id);
  assert.equal(create.status, 201);

  const read = await readConsultation(patientA, appointment._id);
  assert.equal(read.status, 200);
  const readBody = await envelope(read);
  assert.equal(readBody.success, true);
  assert.equal(readBody.data.appointment.id, String(appointment._id));

  const start = await postStart(doctor, appointment._id);
  assert.equal(start.status, 200);
  const startBody = await envelope(start);
  assert.ok(startBody.data.startUrl.startsWith('https://'));

  // Audit entries exist for the two doctor actions, without any secret payload.
  const audits = await AuditLog.find({ resourceType: 'zoom-meeting' }).lean();
  assert.ok(audits.length >= 1);
  for (const audit of audits) {
    const serialized = JSON.stringify(audit);
    assert.ok(!serialized.includes('zak'));
    assert.ok(!serialized.includes('test-access-token'));
  }
});
