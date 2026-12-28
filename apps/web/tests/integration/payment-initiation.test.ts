import { after, before, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { User } from '../../src/server/modules/users/user.model';
import { PatientProfile } from '../../src/server/modules/patients/patient-profile.model';
import { Appointment } from '../../src/server/modules/appointments/appointment.model';
import { PaymentTransaction } from '../../src/server/modules/payments/payment-transaction.model';
import { initiatePaymentSession, transitionPaymentTransaction } from '../../src/server/modules/payments/payment.service';
import type { PaymentActor } from '../../src/server/modules/payments/payment.service';
import { POST } from '../../src/app/api/v1/payments/initiate/route';

process.env.JWT_ACCESS_SECRET = 'test-secret-key-at-least-32-characters-long';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/careflow_payment_init_test?replicaSet=rs0';
process.env.SSLCOMMERZ_SANDBOX = 'true';
process.env.SSLCOMMERZ_STORE_ID = 'test_store';
process.env.SSLCOMMERZ_STORE_PASSWORD = 'test_password';

const MONGODB_URI = process.env.PAYMENT_TEST_MONGODB_URI
  ?? 'mongodb://127.0.0.1:27017/careflow_payment_init_test?replicaSet=rs0';
const DB_NAME = 'careflow_payment_init_test';

const originalFetch = globalThis.fetch;

after(() => {
  globalThis.fetch = originalFetch;
});

let admin: any;
let patientA: any;
let patientB: any;
let doctor: any;
let profileA: any;
let profileB: any;
let serialNumber = 0;

const patientAActor: PaymentActor = { userId: '', role: 'patient', status: 'active' };
const adminActor: PaymentActor = { userId: '', role: 'admin', status: 'active' };
const doctorActor: PaymentActor = { userId: '', role: 'doctor', status: 'active' };

before(async () => {
  await mongoose.connect(MONGODB_URI, { dbName: DB_NAME, serverSelectionTimeoutMS: 10_000 });
  await mongoose.connection.dropDatabase();
  await Promise.all([
    User.createIndexes(),
    PatientProfile.createIndexes(),
    Appointment.createIndexes(),
    PaymentTransaction.createIndexes(),
  ]);

  admin = await User.create({
    fullName: 'Init Test Admin',
    email: 'init.admin@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'admin',
    status: 'active',
  });
  patientA = await User.create({
    fullName: 'Init Test Patient A',
    email: 'init.patient.a@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'patient',
    status: 'active',
    phone: '+8801234567890',
  });
  patientB = await User.create({
    fullName: 'Init Test Patient B',
    email: 'init.patient.b@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'patient',
    status: 'active',
  });
  doctor = await User.create({
    fullName: 'Init Test Doctor',
    email: 'init.doctor@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'doctor',
    status: 'active',
  });

  profileA = await PatientProfile.create({
    userId: patientA._id,
    patientNumber: 'PT000001',
    address: { line1: '123 Main St', city: 'Dhaka', postalCode: '1212' },
  });
  profileB = await PatientProfile.create({
    userId: patientB._id,
    patientNumber: 'PT000002',
    address: { line1: '456 Park Ave', city: 'Chittagong', postalCode: '4000' },
  });

  patientAActor.userId = String(patientA._id);
  adminActor.userId = String(admin._id);
  doctorActor.userId = String(doctor._id);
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

function tokenFor(user: any): string {
  return jwt.sign({ role: user.role }, process.env.JWT_ACCESS_SECRET!, {
    subject: String(user._id),
    expiresIn: '15m',
    issuer: 'careflow-api',
    audience: 'careflow-web',
  });
}

async function makeAppointment(
  patientId: mongoose.Types.ObjectId,
  feeMinor: number,
  overrides: { status?: 'BOOKED' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW'; isActiveBooking?: boolean } = {},
) {
  serialNumber += 1;
  return Appointment.create({
    slotId: new mongoose.Types.ObjectId(),
    patientId,
    doctorId: new mongoose.Types.ObjectId(),
    appointmentDate: '2027-06-16',
    serialNumber,
    status: overrides.status ?? 'BOOKED',
    isActiveBooking: overrides.isActiveBooking ?? true,
    consultationFeeMinor: feeMinor,
    currency: 'BDT',
  });
}

function setGatewayMock(body: unknown, status = 200): void {
  globalThis.fetch = mock.fn(async () => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  }));
}

function setGatewayMockText(text: string, status = 200): void {
  globalThis.fetch = mock.fn(async () => new Response(text, { status, headers: { 'content-type': 'application/json' } }));
}

function setGatewayMockAbort(abortAfterMs = 100): void {
  globalThis.fetch = mock.fn(async () => {
    return new Promise((_resolve, reject) => {
      setTimeout(() => reject(new DOMException('aborted', 'AbortError')), abortAfterMs);
    });
  });
}

/* ---------- Service-level tests ---------- */

test('service: creates transaction, transitions to awaiting_payment, returns checkout URL', async () => {
  const appointment = await makeAppointment(profileA._id, 50000);
  setGatewayMock({
    status: 'SUCCESS',
    sessionkey: 'sess_live_123',
    GatewayPageURL: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_live_123',
  });

  const result = await initiatePaymentSession({
    auth: patientAActor,
    appointmentId: String(appointment._id),
  });

  assert.equal(result.transaction.status, 'awaiting_payment');
  assert.equal(result.sessionKey, 'sess_live_123');
  assert.equal(result.checkoutUrl, 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_live_123');
  assert.equal(String(result.transaction.patientId), String(profileA._id));
  assert.equal(result.transaction.amountMinor, 50000);
  assert.equal(result.transaction.currency, 'BDT');
  assert.equal(result.transaction.gatewaySessionKey, 'sess_live_123');
  assert.equal(result.transaction.gatewayPageURL, result.checkoutUrl);

  const persisted = await PaymentTransaction.findById(result.transaction._id).lean();
  assert.equal(persisted!.status, 'awaiting_payment');
  assert.equal(persisted!.gatewaySessionKey, 'sess_live_123');
  assert.equal(persisted!.gatewayPageURL, result.checkoutUrl);
});

test('service: idempotent repeat returns same session without new gateway call', async () => {
  const appointment = await makeAppointment(profileA._id, 60000);
  setGatewayMock({
    status: 'SUCCESS',
    sessionkey: 'sess_idem_1',
    GatewayPageURL: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_idem_1',
  });

  const first = await initiatePaymentSession({
    auth: patientAActor,
    appointmentId: String(appointment._id),
    idempotencyKey: 'idem-pay-1',
  });

  setGatewayMock({
    status: 'SUCCESS',
    sessionkey: 'sess_idem_2',
    GatewayPageURL: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_idem_2',
  });

  const second = await initiatePaymentSession({
    auth: patientAActor,
    appointmentId: String(appointment._id),
    idempotencyKey: 'idem-pay-1',
  });

  assert.equal(String(first.transaction._id), String(second.transaction._id));
  assert.equal(first.sessionKey, second.sessionKey);
  assert.equal(first.checkoutUrl, second.checkoutUrl);
});

test('service: gateway rejection transitions to failed and records sanitized diagnostic', async () => {
  const appointment = await makeAppointment(profileA._id, 70000);
  setGatewayMock({
    status: 'FAILED',
    failedreason: 'Invalid amount',
    cardNumber: '5500000000000004',
  });

  await assert.rejects(
    () => initiatePaymentSession({
      auth: patientAActor,
      appointmentId: String(appointment._id),
    }),
    (error: any) => error.code === 'GATEWAY_REJECTED',
  );

  const transaction = await PaymentTransaction.findOne({ appointmentId: appointment._id }).lean();
  assert.equal(transaction!.status, 'failed');
  const diagnostics = transaction!.gatewayDiagnostics as any;
  assert.ok(!JSON.stringify(diagnostics).includes('5500000000000004'));
});

test('service: malformed gateway JSON leaves transaction in session_pending', async () => {
  const appointment = await makeAppointment(profileA._id, 80000);
  setGatewayMockText('not json');

  await assert.rejects(
    () => initiatePaymentSession({
      auth: patientAActor,
      appointmentId: String(appointment._id),
    }),
    (error: any) => error.code === 'GATEWAY_INVALID_RESPONSE',
  );

  const transaction = await PaymentTransaction.findOne({ appointmentId: appointment._id }).lean();
  assert.equal(transaction!.status, 'session_pending');
});

test('service: missing session key leaves transaction in session_pending', async () => {
  const appointment = await makeAppointment(profileA._id, 81000);
  setGatewayMock({
    status: 'SUCCESS',
    GatewayPageURL: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=abc',
  });

  await assert.rejects(
    () => initiatePaymentSession({
      auth: patientAActor,
      appointmentId: String(appointment._id),
    }),
    (error: any) => error.code === 'GATEWAY_MISSING_SESSION_KEY',
  );

  const transaction = await PaymentTransaction.findOne({ appointmentId: appointment._id }).lean();
  assert.equal(transaction!.status, 'session_pending');
});

test('service: missing GatewayPageURL leaves transaction in session_pending', async () => {
  const appointment = await makeAppointment(profileA._id, 82000);
  setGatewayMock({
    status: 'SUCCESS',
    sessionkey: 'sess_no_url',
  });

  await assert.rejects(
    () => initiatePaymentSession({
      auth: patientAActor,
      appointmentId: String(appointment._id),
    }),
    (error: any) => error.code === 'GATEWAY_MISSING_URL',
  );

  const transaction = await PaymentTransaction.findOne({ appointmentId: appointment._id }).lean();
  assert.equal(transaction!.status, 'session_pending');
});

test('service: untrusted GatewayPageURL hostname leaves transaction in session_pending', async () => {
  const appointment = await makeAppointment(profileA._id, 83000);
  setGatewayMock({
    status: 'SUCCESS',
    sessionkey: 'sess_evil',
    GatewayPageURL: 'https://evil.example.com/gateway.php?sessionkey=sess_evil',
  });

  await assert.rejects(
    () => initiatePaymentSession({
      auth: patientAActor,
      appointmentId: String(appointment._id),
    }),
    (error: any) => error.code === 'GATEWAY_UNTRUSTED_HOST',
  );

  const transaction = await PaymentTransaction.findOne({ appointmentId: appointment._id }).lean();
  assert.equal(transaction!.status, 'session_pending');
});

test('service: insecure GatewayPageURL protocol leaves transaction in session_pending', async () => {
  const appointment = await makeAppointment(profileA._id, 84000);
  setGatewayMock({
    status: 'SUCCESS',
    sessionkey: 'sess_http',
    GatewayPageURL: 'http://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_http',
  });

  await assert.rejects(
    () => initiatePaymentSession({
      auth: patientAActor,
      appointmentId: String(appointment._id),
    }),
    (error: any) => error.code === 'GATEWAY_UNTRUSTED_URL',
  );

  const transaction = await PaymentTransaction.findOne({ appointmentId: appointment._id }).lean();
  assert.equal(transaction!.status, 'session_pending');
});

test('service: network timeout leaves transaction in session_pending for retry', async () => {
  const appointment = await makeAppointment(profileA._id, 85000);
  setGatewayMockAbort(100);

  await assert.rejects(
    () => initiatePaymentSession({
      auth: patientAActor,
      appointmentId: String(appointment._id),
    }),
    (error: any) => error.code === 'GATEWAY_TIMEOUT' && error.statusCode === 504,
  );

  const transaction = await PaymentTransaction.findOne({ appointmentId: appointment._id }).lean();
  assert.equal(transaction!.status, 'session_pending');
});

test('service: patient cannot pay for another patient appointment', async () => {
  const appointmentB = await makeAppointment(profileB._id, 90000);

  await assert.rejects(
    () => initiatePaymentSession({
      auth: patientAActor,
      appointmentId: String(appointmentB._id),
    }),
    (error: any) => error.statusCode === 403 && error.code === 'PAYMENT_PATIENT_MISMATCH',
  );
});

test('service: doctor is forbidden from initiating payment', async () => {
  const appointment = await makeAppointment(profileA._id, 91000);

  await assert.rejects(
    () => initiatePaymentSession({
      auth: doctorActor,
      appointmentId: String(appointment._id),
    }),
    (error: any) => error.statusCode === 403 && error.code === 'PAYMENT_FORBIDDEN_ROLE',
  );
});

test('service: already-paid appointment cannot be re-initiated', async () => {
  const appointment = await makeAppointment(profileA._id, 92000);
  setGatewayMock({
    status: 'SUCCESS',
    sessionkey: 'sess_paid_1',
    GatewayPageURL: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_paid_1',
  });

  const transaction = await initiatePaymentSession({
    auth: patientAActor,
    appointmentId: String(appointment._id),
  });
  assert.equal(transaction.transaction.status, 'awaiting_payment');

  await transitionPaymentTransaction({ id: String(transaction.transaction._id), to: 'validation_pending' });
  await transitionPaymentTransaction({
    id: String(transaction.transaction._id),
    to: 'paid',
    patch: {
      gatewayValidationId: 'VAL-API',
      bankTransactionReference: 'BANK-API',
      validatedAt: new Date('2027-06-16T10:00:00.000Z'),
    },
  });

  await assert.rejects(
    () => initiatePaymentSession({
      auth: patientAActor,
      appointmentId: String(appointment._id),
    }),
    (error: any) => error.code === 'APPOINTMENT_ALREADY_PAID',
  );
});

test('service: missing mandatory patient profile fields returns validation error', async () => {
  const incompleteUser = await User.create({
    fullName: 'Incomplete Patient',
    email: 'incomplete.init@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'patient',
    status: 'active',
  });
  const incompleteProfile = await PatientProfile.create({
    userId: incompleteUser._id,
    patientNumber: 'PT000003',
    // no address, no phone on user
  });

  const appointment = await makeAppointment(new mongoose.Types.ObjectId(), 93000);
  await Appointment.updateOne({ _id: appointment._id }, { $set: { patientId: incompleteProfile._id } });

  const incompleteActor: PaymentActor = { userId: String(incompleteUser._id), role: 'patient', status: 'active' };

  await assert.rejects(
    () => initiatePaymentSession({
      auth: incompleteActor,
      appointmentId: String(appointment._id),
    }),
    (error: any) => error.statusCode === 422 && error.code === 'PAYMENT_PATIENT_PROFILE_INCOMPLETE',
  );
});

/* ---------- API route tests ---------- */

async function routeRequest(token: string, body: unknown): Promise<Response> {
  const request = new Request('http://localhost:3000/api/v1/payments/initiate', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return POST(request, {});
}

test('API: authenticated patient can initiate payment for own appointment', async () => {
  const appointment = await makeAppointment(profileA._id, 55000);
  setGatewayMock({
    status: 'SUCCESS',
    sessionkey: 'sess_api_1',
    GatewayPageURL: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_api_1',
  });

  const response = await routeRequest(tokenFor(patientA), { appointmentId: String(appointment._id) });
  assert.equal(response.status, 200);

  const json = await response.json();
  assert.equal(json.success, true);
  assert.equal(json.data.status, 'awaiting_payment');
  assert.equal(json.data.sessionKey, 'sess_api_1');
  assert.equal(json.data.checkoutUrl, 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_api_1');
});

test('API: unauthenticated request is rejected with 401', async () => {
  const appointment = await makeAppointment(profileA._id, 56000);
  const request = new Request('http://localhost:3000/api/v1/payments/initiate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ appointmentId: String(appointment._id) }),
  });
  const response = await POST(request, {});
  assert.equal(response.status, 401);
});

test('API: doctor is rejected with 403', async () => {
  const appointment = await makeAppointment(profileA._id, 57000);
  const response = await routeRequest(tokenFor(doctor), { appointmentId: String(appointment._id) });
  assert.equal(response.status, 403);

  const json = await response.json();
  assert.equal(json.success, false);
  assert.equal(json.error.code, 'PAYMENT_FORBIDDEN_ROLE');
});

test('API: admin is rejected with 403 (patient-only endpoint)', async () => {
  const appointment = await makeAppointment(profileA._id, 58000);
  const response = await routeRequest(tokenFor(admin), { appointmentId: String(appointment._id) });
  assert.equal(response.status, 403);
});

test('API: patient cannot initiate payment for another patient appointment', async () => {
  const appointmentB = await makeAppointment(profileB._id, 59000);
  const response = await routeRequest(tokenFor(patientA), { appointmentId: String(appointmentB._id) });
  assert.equal(response.status, 403);

  const json = await response.json();
  assert.equal(json.error.code, 'PAYMENT_PATIENT_MISMATCH');
});

test('API: ignores client-supplied amount and currency fields', async () => {
  const appointment = await makeAppointment(profileA._id, 60000);
  setGatewayMock({
    status: 'SUCCESS',
    sessionkey: 'sess_ignore_amt',
    GatewayPageURL: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_ignore_amt',
  });

  const response = await routeRequest(tokenFor(patientA), {
    appointmentId: String(appointment._id),
    amountMinor: 999999,
    currency: 'USD',
  });
  assert.equal(response.status, 200);

  const json = await response.json();
  assert.equal(json.data.status, 'awaiting_payment');

  const transaction = await PaymentTransaction.findOne({ appointmentId: appointment._id }).lean();
  assert.equal(transaction!.amountMinor, 60000);
  assert.equal(transaction!.currency, 'BDT');
});

test('API: idempotent repeat with same key returns same transaction', async () => {
  const appointment = await makeAppointment(profileA._id, 61000);
  setGatewayMock({
    status: 'SUCCESS',
    sessionkey: 'sess_api_idem',
    GatewayPageURL: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=sess_api_idem',
  });

  const response1 = await routeRequest(tokenFor(patientA), {
    appointmentId: String(appointment._id),
    idempotencyKey: 'idem-api-1',
  });
  assert.equal(response1.status, 200);

  const response2 = await routeRequest(tokenFor(patientA), {
    appointmentId: String(appointment._id),
    idempotencyKey: 'idem-api-1',
  });
  assert.equal(response2.status, 200);

  const json1 = await response1.json();
  const json2 = await response2.json();
  assert.equal(json1.data.transactionId, json2.data.transactionId);
  assert.equal(json1.data.sessionKey, json2.data.sessionKey);
});

test('API: missing appointmentId returns 422', async () => {
  const response = await routeRequest(tokenFor(patientA), {});
  assert.equal(response.status, 422);
});

test('API: invalid appointmentId returns 422', async () => {
  const response = await routeRequest(tokenFor(patientA), { appointmentId: 'not-an-id' });
  assert.equal(response.status, 422);
});

test('API: nonexistent appointment returns 404', async () => {
  const response = await routeRequest(tokenFor(patientA), {
    appointmentId: new mongoose.Types.ObjectId().toString(),
  });
  assert.equal(response.status, 404);
});

test('API: gateway rejection returns 422 and transaction is failed', async () => {
  const appointment = await makeAppointment(profileA._id, 62000);
  setGatewayMock({
    status: 'FAILED',
    failedreason: 'Bank declined',
  });

  const response = await routeRequest(tokenFor(patientA), { appointmentId: String(appointment._id) });
  assert.equal(response.status, 422);

  const transaction = await PaymentTransaction.findOne({ appointmentId: appointment._id }).lean();
  assert.equal(transaction!.status, 'failed');
});
