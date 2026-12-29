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
import { isZoomConfigured, loadZoomConfig } from '../../src/server/modules/zoom/zoom-client';
import { GET as getConsultationRoute, POST as createConsultationRoute } from '../../src/app/api/v1/zoom-consultation/[appointmentId]/route';

// ---------------------------------------------------------------------------
// This file runs in its own test process (node --test gives every file a fresh
// process) with the Zoom credentials explicitly ABSENT — `env` caches its parse
// per process, so the missing-credentials behaviour cannot be exercised from
// the integration file where the credentials are configured.
// ---------------------------------------------------------------------------
process.env.JWT_ACCESS_SECRET = 'test-secret-key-at-least-32-characters-long';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/careflow_zoom_nocreds_test?replicaSet=rs0';
process.env.MONGODB_DB ??= 'careflow_zoom_nocreds_test';
delete process.env.ZOOM_ACCOUNT_ID;
delete process.env.ZOOM_CLIENT_ID;
delete process.env.ZOOM_CLIENT_SECRET;
delete process.env.ZOOM_DEFAULT_HOST_EMAIL;
delete process.env.ZOOM_DOCTOR_HOST_MAP;

const originalFetch = globalThis.fetch;
let fetchCalls = 0;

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

let patient: any;
let doctor: any;
let profile: any;
let doctorProfile: any;
let appointment: any;

function tokenFor(user: any): string {
  return jwt.sign({ role: user.role }, process.env.JWT_ACCESS_SECRET!, {
    subject: String(user._id),
    expiresIn: '15m',
    issuer: 'careflow-api',
    audience: 'careflow-web',
  });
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

  patient = await User.create({
    fullName: 'No Creds Patient',
    email: 'nocreds.patient@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'patient',
    status: 'active',
  });
  doctor = await User.create({
    fullName: 'No Creds Doctor',
    email: 'nocreds.doctor@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'doctor',
    status: 'active',
  });
  profile = await PatientProfile.create({
    userId: patient._id,
    patientNumber: 'NC000001',
    address: { line1: '1 Main St', city: 'Dhaka', postalCode: '1212' },
  });
  doctorProfile = await DoctorProfile.create({
    _id: new mongoose.Types.ObjectId(),
    userId: doctor._id,
    doctorCode: 'ZOOM-NOC-1',
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 20,
    isActive: true,
  });

  const startsAt = new Date(Date.now() + 60 * 60_000);
  const slot = await DoctorSlot.create({
    doctorId: doctorProfile._id,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 30 * 60_000),
    status: 'BOOKED',
  });
  appointment = await Appointment.create({
    slotId: slot._id,
    patientId: profile._id,
    doctorId: doctorProfile._id,
    appointmentDate: '2027-06-16',
    serialNumber: 1,
    status: 'CONFIRMED',
    isActiveBooking: true,
    consultationFeeMinor: 70000,
    currency: 'BDT',
  });
  await PaymentTransaction.create({
    merchantTransactionId: 'NOCREDS-TXN-1',
    appointmentId: appointment._id,
    patientId: profile._id,
    amountMinor: 70000,
    status: 'paid',
    paidAt: new Date(),
    validatedAt: new Date(),
  });
});

beforeEach(() => {
  fetchCalls = 0;
  // Any attempted Zoom call fails the test loudly instead of hitting the network.
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('Zoom must not be called when credentials are missing');
  }) as typeof fetch;
});

test('the Zoom configuration is detected as missing', () => {
  const config = loadZoomConfig();
  assert.equal(config.accountId, '');
  assert.equal(isZoomConfigured(config), false);
});

test('creating a meeting without Zoom credentials returns a clear setup error', async () => {
  const response = await createConsultationRoute(
    new Request(`http://localhost:3000/api/v1/zoom-consultation/${appointment._id}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenFor(doctor)}` },
    }),
    { params: { appointmentId: String(appointment._id) } },
  );

  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.error.code, 'ZOOM_CREDENTIALS_MISSING');
  assert.equal(await ZoomMeeting.countDocuments({ appointmentId: appointment._id }), 0);
  assert.equal(fetchCalls, 0, 'no Zoom HTTP call may be attempted without credentials');
});

test('reading the consultation still works without Zoom credentials', async () => {
  const response = await getConsultationRoute(
    new Request(`http://localhost:3000/api/v1/zoom-consultation/${appointment._id}`, {
      headers: { authorization: `Bearer ${tokenFor(doctor)}` },
    }),
    { params: { appointmentId: String(appointment._id) } },
  );

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.success, true);
  assert.equal(body.data.setup.configured, false);
  assert.equal(body.data.meeting, null);
  assert.equal(body.data.permissions.canCreate, false);
  assert.equal(fetchCalls, 0);
});
