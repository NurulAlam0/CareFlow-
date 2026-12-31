import { after, afterEach, before, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { User } from '../../src/server/modules/users/user.model';
import { PatientProfile } from '../../src/server/modules/patients/patient-profile.model';
import { DoctorProfile } from '../../src/server/modules/doctors/doctor-profile.model';
import { Appointment } from '../../src/server/modules/appointments/appointment.model';
import { PaymentTransaction } from '../../src/server/modules/payments/payment-transaction.model';
import { AuditLog } from '../../src/server/modules/audit/audit-log.model';
import {
  initiatePaymentSession,
  transitionPaymentTransaction,
  recordPaymentReview,
  type PaymentActor,
} from '../../src/server/modules/payments/payment.service';
import { formatAmountMinor } from '../../src/server/modules/payments/sslcommerz-client';
import { POST as IPN } from '../../src/app/api/v1/payments/ipn/route';
import { GET as callbackSuccess } from '../../src/app/api/v1/payments/callback/success/route';
import { GET as callbackFail } from '../../src/app/api/v1/payments/callback/fail/route';
import { GET as callbackCancel } from '../../src/app/api/v1/payments/callback/cancel/route';
import { GET as appointmentPayments } from '../../src/app/api/v1/payments/appointment/[appointmentId]/route';

process.env.JWT_ACCESS_SECRET = 'test-secret-key-at-least-32-characters-long';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/careflow_payment_verify_test?replicaSet=rs0';
process.env.MONGODB_DB ??= 'careflow_payment_verify_test';
process.env.SSLCOMMERZ_SANDBOX = 'true';
process.env.SSLCOMMERZ_STORE_ID = 'test_store';
process.env.SSLCOMMERZ_STORE_PASSWORD = 'test_password';

const MONGODB_URI = process.env.PAYMENT_TEST_MONGODB_URI
  ?? 'mongodb://127.0.0.1:27017/careflow_payment_verify_test?replicaSet=rs0';
const DB_NAME = 'careflow_payment_verify_test';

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

let admin: any;
let patientA: any;
let patientB: any;
let doctor: any;
let profileA: any;
let profileB: any;
let doctorProfile: any;
let serialNumber = 0;
let seq = 0;

const patientActor: PaymentActor = { userId: '', role: 'patient', status: 'active' };

before(async () => {
  await mongoose.connect(MONGODB_URI, { dbName: DB_NAME, serverSelectionTimeoutMS: 10_000 });
  await mongoose.connection.dropDatabase();
  await Promise.all([
    User.createIndexes(),
    PatientProfile.createIndexes(),
    DoctorProfile.createIndexes(),
    Appointment.createIndexes(),
    PaymentTransaction.createIndexes(),
    AuditLog.createIndexes(),
  ]);

  admin = await User.create({
    fullName: 'Verify Test Admin',
    email: 'verify.admin@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'admin',
    status: 'active',
  });
  patientA = await User.create({
    fullName: 'Verify Test Patient A',
    email: 'verify.patient.a@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'patient',
    status: 'active',
    phone: '+8801234567890',
  });
  patientB = await User.create({
    fullName: 'Verify Test Patient B',
    email: 'verify.patient.b@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'patient',
    status: 'active',
    phone: '+8801234567891',
  });
  doctor = await User.create({
    fullName: 'Verify Test Doctor',
    email: 'verify.doctor@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'doctor',
    status: 'active',
  });

  profileA = await PatientProfile.create({
    userId: patientA._id,
    patientNumber: 'VT000001',
    address: { line1: '123 Main St', city: 'Dhaka', postalCode: '1212' },
  });
  profileB = await PatientProfile.create({
    userId: patientB._id,
    patientNumber: 'VT000002',
    address: { line1: '456 Park Ave', city: 'Chittagong', postalCode: '4000' },
  });
  doctorProfile = await DoctorProfile.create({
    _id: new mongoose.Types.ObjectId(),
    userId: doctor._id,
    doctorCode: 'VERIFY-DOCTOR-1',
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 20,
    isActive: true,
  });

  patientActor.userId = String(patientA._id);
});

function tokenFor(user: any): string {
  return jwt.sign({ role: user.role }, process.env.JWT_ACCESS_SECRET!, {
    subject: String(user._id),
    expiresIn: '15m',
    issuer: 'careflow-api',
    audience: 'careflow-web',
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

type GatewayResponder = (url: URL) => unknown | null;

function mockGateway(responder: GatewayResponder): void {
  globalThis.fetch = mock.fn(async (input) => {
    const url = input instanceof URL ? input : new URL(String(input));
    const body = responder(url);
    if (body === null) {
      return new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new DOMException('aborted', 'AbortError')), 30);
      });
    }
    return jsonResponse(body);
  });
}

function mockValidation(body: unknown): void {
  mockGateway((url) => (url.pathname.includes('validationserverAPI.php') ? body : null));
}

function mockQuery(body: unknown): void {
  mockGateway((url) => (url.pathname.includes('merchantTransIDvalidationAPI.php') ? body : null));
}

function abortGateway(delayMs = 30): void {
  globalThis.fetch = mock.fn(() => new Promise<never>((_resolve, reject) => {
    setTimeout(() => reject(new DOMException('aborted', 'AbortError')), delayMs);
  }));
}

async function makeAppointment(
  patientId: mongoose.Types.ObjectId,
  feeMinor: number,
  doctorProfileId?: mongoose.Types.ObjectId,
) {
  serialNumber += 1;
  return Appointment.create({
    slotId: new mongoose.Types.ObjectId(),
    patientId,
    doctorId: doctorProfileId ?? new mongoose.Types.ObjectId(),
    appointmentDate: '2027-06-16',
    serialNumber,
    status: 'BOOKED',
    isActiveBooking: true,
    consultationFeeMinor: feeMinor,
    currency: 'BDT',
  });
}

async function createAwaiting(opts: {
  patientId: mongoose.Types.ObjectId;
  feeMinor: number;
  doctorProfileId?: mongoose.Types.ObjectId;
}) {
  seq += 1;
  const sessionKey = `SESS${seq}`;
  const appointment = await makeAppointment(opts.patientId, opts.feeMinor, opts.doctorProfileId);

  mockGateway((url) => {
    if (url.pathname.endsWith('/gwprocess/v4/api.php')) {
      return {
        status: 'SUCCESS',
        sessionkey: sessionKey,
        GatewayPageURL: `https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=${sessionKey}`,
      };
    }
    return null;
  });

  const result = await initiatePaymentSession({
    auth: patientActor,
    appointmentId: String(appointment._id),
  });

  return {
    appointment,
    transaction: result.transaction,
    tranId: result.transaction.merchantTransactionId,
    sessionKey,
  };
}

function validValidation(tranId: string, feeMinor: number, overrides: Record<string, unknown> = {}) {
  return {
    status: 'VALID',
    tran_id: tranId,
    val_id: 'VAL-1',
    amount: formatAmountMinor(feeMinor),
    currency: 'BDT',
    currency_type: 'BDT',
    risk_level: 0,
    bank_tran_id: 'BANK-1',
    ...overrides,
  };
}

async function postIpn(fields: Record<string, string>): Promise<Response> {
  const request = new Request('http://localhost:3000/api/v1/payments/ipn', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
  return IPN(request, {});
}

function callbackRequest(path: 'success' | 'fail' | 'cancel', params: Record<string, string>): Request {
  return new Request(`http://localhost:3000/api/v1/payments/callback/${path}?${new URLSearchParams(params).toString()}`, {
    method: 'GET',
  });
}

async function getPayments(token: string, appointmentId: string): Promise<Response> {
  return appointmentPayments(
    new Request(`http://localhost:3000/api/v1/payments/appointment/${appointmentId}`, {
      headers: { authorization: `Bearer ${token}` },
    }),
    { params: { appointmentId } },
  );
}

async function confirmationAuditCount(appointmentId: string): Promise<number> {
  return AuditLog.countDocuments({
    action: 'appointment.confirmed',
    resourceType: 'appointment',
    resourceId: appointmentId,
  });
}

/* ---------------- Success, duplicates and reconciliation ---------------- */

test('IPN success with matching tran_id/amount/currency/val_id marks paid and confirms the appointment', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 50000 });
  mockValidation(validValidation(tranId, 50000));

  const response = await postIpn({
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '500.00',
    currency: 'BDT',
    bank_tran_id: 'BANK-1',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.data.outcome, 'paid');
  assert.equal(json.data.status, 'paid');

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'paid');
  assert.equal(updated!.gatewayValidationId, 'VAL-1');
  assert.equal(updated!.bankTransactionReference, 'BANK-1');
  assert.ok(updated!.validatedAt);
  assert.equal(updated!.paidAt !== null, true);

  const confirmed = await Appointment.findById(appointment._id).lean();
  assert.equal(confirmed!.status, 'CONFIRMED');
  assert.equal(confirmed!.serialNumber, appointment.serialNumber);
  assert.equal(await Appointment.countDocuments({ slotId: appointment.slotId }), 1);
  assert.equal(await confirmationAuditCount(String(appointment._id)), 1);
});

test('duplicate IPN success is idempotent and creates one confirmation audit', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 51000 });
  mockValidation(validValidation(tranId, 51000));
  const fields = {
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '510.00',
    currency: 'BDT',
    bank_tran_id: 'BANK-1',
    risk_level: '0',
  };

  const first = await postIpn(fields);
  assert.equal((await first.json()).data.outcome, 'paid');
  const second = await postIpn(fields);
  assert.equal(second.status, 200);
  assert.equal((await second.json()).data.outcome, 'duplicate');

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'paid');
  assert.equal(await confirmationAuditCount(String(appointment._id)), 1);
});

test('IPN with a gateway amount mismatch fails and does not confirm', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 52000 });
  mockValidation(validValidation(tranId, 52000, { amount: formatAmountMinor(51900) }));

  const response = await postIpn({
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '520.00',
    currency: 'BDT',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'failed');

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'failed');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
  assert.equal(await confirmationAuditCount(String(appointment._id)), 0);
});

test('IPN with a gateway currency mismatch fails and does not confirm', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 53000 });
  mockValidation(validValidation(tranId, 53000, { currency: 'USD', currency_type: 'USD' }));

  const response = await postIpn({
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '530.00',
    currency: 'USD',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'failed');

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'failed');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('IPN with a gateway transaction-id mismatch fails and does not confirm', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 54000 });
  mockValidation(validValidation('OTHER-TXN', 54000));

  const response = await postIpn({
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '540.00',
    currency: 'BDT',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'failed');

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'failed');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('IPN without a validation id falls back to the transaction query and succeeds', async () => {
  const { appointment, transaction, tranId, sessionKey } = await createAwaiting({ patientId: profileA._id, feeMinor: 55000 });
  mockQuery({
    status: 'VALID',
    tran_id: tranId,
    val_id: 'VAL-QUERY',
    amount: '550.00',
    currency: 'BDT',
    currency_type: 'BDT',
    risk_level: 0,
    bank_tran_id: 'BANK-QUERY',
    sessionkey: sessionKey,
  });

  const response = await postIpn({
    tran_id: tranId,
    sessionkey: sessionKey,
    status: 'VALID',
    amount: '550.00',
    currency: 'BDT',
    bank_tran_id: 'BANK-QUERY',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'paid');

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'paid');
  assert.equal(updated!.gatewayValidationId, 'VAL-QUERY');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'CONFIRMED');
});

test('bare browser success redirect without gateway identifiers does not confirm', async () => {
  const { appointment, transaction } = await createAwaiting({ patientId: profileA._id, feeMinor: 56000 });
  const response = await callbackSuccess(
    callbackRequest('success', { status: 'VALID', amount: '560.00', currency: 'BDT' }),
    {},
  );
  assert.equal(response.status, 303);

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'awaiting_payment');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
  assert.equal(await confirmationAuditCount(String(appointment._id)), 0);
});

test('callback carrying the gateway origin is not rejected by the CSRF origin check', async () => {
  const { appointment, transaction } = await createAwaiting({ patientId: profileA._id, feeMinor: 56500 });
  const request = new Request(
    `http://localhost:3000/api/v1/payments/callback/success?${new URLSearchParams({
      status: 'VALID',
      amount: '565.00',
      currency: 'BDT',
    }).toString()}`,
    { method: 'GET', headers: { origin: 'https://sandbox.sslcommerz.com' } },
  );

  const response = await callbackSuccess(request, {});
  assert.notEqual(response.status, 403);
  assert.equal(response.status, 303);

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'awaiting_payment');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('browser success callback with a verified val_id confirms the appointment', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 57000 });
  mockValidation(validValidation(tranId, 57000));

  const response = await callbackSuccess(
    callbackRequest('success', {
      tran_id: tranId,
      val_id: 'VAL-1',
      status: 'VALID',
      amount: '570.00',
      currency: 'BDT',
      bank_tran_id: 'BANK-1',
      risk_level: '0',
    }),
    {},
  );
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), `/payment/success?reference=${tranId}`);

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'paid');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'CONFIRMED');
  assert.equal(await confirmationAuditCount(String(appointment._id)), 1);
});

test('browser fail callback without gateway evidence does not mark the payment failed', async () => {
  const { appointment, transaction, tranId, sessionKey } = await createAwaiting({ patientId: profileA._id, feeMinor: 58000 });
  mockQuery({ status: 'PENDING', tran_id: tranId, amount: '580.00', currency: 'BDT', risk_level: 0 });

  const response = await callbackFail(
    callbackRequest('fail', {
      tran_id: tranId,
      sessionkey: sessionKey,
      status: 'FAILED',
      amount: '580.00',
      currency: 'BDT',
    }),
    {},
  );
  assert.equal(response.status, 303);

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'awaiting_payment');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('browser cancel callback without gateway evidence does not mark the payment cancelled', async () => {
  const { appointment, transaction, tranId, sessionKey } = await createAwaiting({ patientId: profileA._id, feeMinor: 59000 });
  mockQuery({ status: 'PENDING', tran_id: tranId, amount: '590.00', currency: 'BDT', risk_level: 0 });

  const response = await callbackCancel(
    callbackRequest('cancel', {
      tran_id: tranId,
      sessionkey: sessionKey,
      status: 'CANCELLED',
      amount: '590.00',
      currency: 'BDT',
    }),
    {},
  );
  assert.equal(response.status, 303);

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'awaiting_payment');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('IPN failure with matching evidence marks failed without confirming', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 61000 });
  mockValidation({ status: 'FAILED', tran_id: tranId, amount: '610.00', currency: 'BDT', risk_level: 0 });

  const response = await postIpn({
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'FAILED',
    amount: '610.00',
    currency: 'BDT',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'failed');

  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'failed');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('IPN cancellation with matching evidence marks cancelled without confirming', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 62000 });
  mockValidation({ status: 'CANCELLED', tran_id: tranId, amount: '620.00', currency: 'BDT', risk_level: 0 });

  const response = await postIpn({
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'CANCELLED',
    amount: '620.00',
    currency: 'BDT',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'cancelled');

  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'cancelled');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('IPN expiry with matching evidence marks expired without confirming', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 63000 });
  mockValidation({ status: 'EXPIRED', tran_id: tranId, amount: '630.00', currency: 'BDT', risk_level: 0 });

  const response = await postIpn({
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'EXPIRED',
    amount: '630.00',
    currency: 'BDT',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'expired');

  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'expired');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('IPN query pending leaves the transaction awaiting and unconfirmed', async () => {
  const { appointment, transaction, tranId, sessionKey } = await createAwaiting({ patientId: profileA._id, feeMinor: 64000 });
  mockQuery({ status: 'PENDING', tran_id: tranId, amount: '640.00', currency: 'BDT', risk_level: 0 });

  const response = await postIpn({
    tran_id: tranId,
    sessionkey: sessionKey,
    status: 'PENDING',
    amount: '640.00',
    currency: 'BDT',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'pending');

  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'awaiting_payment');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('transient gateway timeout is retryable and leaves the transaction unchanged', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 65000 });
  abortGateway(30);

  const response = await postIpn({
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '650.00',
    currency: 'BDT',
    risk_level: '0',
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).data.outcome, 'retryable');

  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'awaiting_payment');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('concurrent duplicate IPN success processes once and confirms once', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 66000 });
  mockValidation(validValidation(tranId, 66000));
  const fields = {
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '660.00',
    currency: 'BDT',
    bank_tran_id: 'BANK-1',
    risk_level: '0',
  };

  const [first, second] = await Promise.all([postIpn(fields), postIpn(fields)]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);

  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'paid');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'CONFIRMED');
  assert.equal(await confirmationAuditCount(String(appointment._id)), 1);
});

/* ---------------- Risk and manual review ---------------- */

test('gateway risk level 1 becomes review_required without confirming', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 67000 });
  mockValidation(validValidation(tranId, 67000, { risk_level: 1 }));

  const response = await postIpn({
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '670.00',
    currency: 'BDT',
    risk_level: '1',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'review_required');

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'review_required');
  assert.equal(updated!.riskLevel, 1);
  assert.equal(updated!.reviewStatus, 'pending');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
  assert.equal(await confirmationAuditCount(String(appointment._id)), 0);
});

test('stored risk level 1 with gateway risk 0 becomes review_required', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 68000 });
  await PaymentTransaction.updateOne({ _id: transaction._id }, { $set: { riskLevel: 1 } });
  mockValidation(validValidation(tranId, 68000, { risk_level: 0 }));

  const response = await postIpn({
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '680.00',
    currency: 'BDT',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'review_required');

  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'review_required');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('pending review is not auto-paid with valid risk 0 evidence', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 69000 });
  await transitionPaymentTransaction({ id: String(transaction._id), to: 'review_required', patch: { reviewStatus: 'pending' } });
  mockValidation(validValidation(tranId, 69000));

  const response = await postIpn({
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '690.00',
    currency: 'BDT',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'review_required');

  const updated = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(updated!.status, 'review_required');
  assert.ok(!updated!.paidAt);
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('approved review can be paid with valid risk 0 evidence and confirms once', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 70000 });
  await transitionPaymentTransaction({ id: String(transaction._id), to: 'review_required', patch: { reviewStatus: 'pending' } });
  await recordPaymentReview(String(transaction._id), 'approved');
  mockValidation(validValidation(tranId, 70000));

  const response = await postIpn({
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '700.00',
    currency: 'BDT',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'paid');

  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'paid');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'CONFIRMED');
  assert.equal(await confirmationAuditCount(String(appointment._id)), 1);
});

/* ---------------- Unknown/malformed input, duplicates and ordering ---------------- */

test('unknown transaction ID returns not_found and changes nothing', async () => {
  const { appointment, transaction } = await createAwaiting({ patientId: profileA._id, feeMinor: 71000 });
  mockValidation(validValidation('TXN_UNKNOWN', 71000));

  const response = await postIpn({
    tran_id: 'TXN_UNKNOWN',
    val_id: 'VAL-UNKNOWN',
    status: 'VALID',
    amount: '710.00',
    currency: 'BDT',
    risk_level: '0',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.outcome, 'not_found');

  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'awaiting_payment');
  assert.equal(await PaymentTransaction.countDocuments({ appointmentId: appointment._id }), 1);
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'BOOKED');
});

test('malformed IPN amount returns 422 and changes nothing', async () => {
  const { appointment, transaction } = await createAwaiting({ patientId: profileA._id, feeMinor: 72000 });

  const response = await postIpn({
    tran_id: 'TXN_MALFORMED',
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '12.345',
    currency: 'BDT',
    risk_level: '0',
  });
  assert.equal(response.status, 422);

  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'awaiting_payment');
  assert.equal(await PaymentTransaction.countDocuments({ appointmentId: appointment._id }), 1);
});

test('duplicate success callback is idempotent', async () => {
  const { appointment, transaction, tranId } = await createAwaiting({ patientId: profileA._id, feeMinor: 73000 });
  mockValidation(validValidation(tranId, 73000));
  const params = {
    tran_id: tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '730.00',
    currency: 'BDT',
    bank_tran_id: 'BANK-1',
    risk_level: '0',
  };

  const first = await callbackSuccess(callbackRequest('success', params), {});
  assert.equal(first.status, 303);
  const second = await callbackSuccess(callbackRequest('success', params), {});
  assert.equal(second.status, 303);

  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'paid');
  assert.equal((await Appointment.findById(appointment._id).lean())!.status, 'CONFIRMED');
  assert.equal(await confirmationAuditCount(String(appointment._id)), 1);
});

test('callback/IPN arrival order does not affect the final state', async () => {
  const first = await createAwaiting({ patientId: profileA._id, feeMinor: 74000 });
  const second = await createAwaiting({ patientId: profileA._id, feeMinor: 75000 });

  // First: callback then IPN, with the matching gateway mock.
  mockValidation(validValidation(first.tranId, 74000));
  await callbackSuccess(callbackRequest('success', {
    tran_id: first.tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '740.00',
    currency: 'BDT',
    bank_tran_id: 'BANK-1',
    risk_level: '0',
  }), {});
  await postIpn({
    tran_id: first.tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '740.00',
    currency: 'BDT',
    bank_tran_id: 'BANK-1',
    risk_level: '0',
  });

  // Second: IPN then callback, switching the gateway mock to the second transaction.
  mockValidation(validValidation(second.tranId, 75000));
  await postIpn({
    tran_id: second.tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '750.00',
    currency: 'BDT',
    bank_tran_id: 'BANK-1',
    risk_level: '0',
  });
  await callbackSuccess(callbackRequest('success', {
    tran_id: second.tranId,
    val_id: 'VAL-1',
    status: 'VALID',
    amount: '750.00',
    currency: 'BDT',
    bank_tran_id: 'BANK-1',
    risk_level: '0',
  }), {});

  assert.equal((await PaymentTransaction.findById(first.transaction._id).lean())!.status, 'paid');
  assert.equal((await PaymentTransaction.findById(second.transaction._id).lean())!.status, 'paid');
  assert.equal((await Appointment.findById(first.appointment._id).lean())!.status, 'CONFIRMED');
  assert.equal((await Appointment.findById(second.appointment._id).lean())!.status, 'CONFIRMED');
  assert.equal(await confirmationAuditCount(String(first.appointment._id)), 1);
  assert.equal(await confirmationAuditCount(String(second.appointment._id)), 1);
});

/* ---------------- Role-scoped status reads ---------------- */

test('patient cannot read another patient payment status', async () => {
  const other = await makeAppointment(profileB._id, 76000);
  const response = await getPayments(tokenFor(patientA), String(other._id));
  assert.equal(response.status, 403);
});

test('doctor cannot read another doctor appointment payment status', async () => {
  const other = await createAwaiting({ patientId: profileA._id, feeMinor: 77000 });
  const response = await getPayments(tokenFor(doctor), String(other.appointment._id));
  assert.equal(response.status, 403);
});

test('doctor can read their assigned appointment payment status without gateway secrets', async () => {
  const created = await createAwaiting({
    patientId: profileA._id,
    feeMinor: 78000,
    doctorProfileId: doctorProfile._id,
  });
  const response = await getPayments(tokenFor(doctor), String(created.appointment._id));
  assert.equal(response.status, 200);

  const json = await response.json();
  assert.equal(json.data.payments.length, 1);
  const dto = json.data.payments[0];
  assert.equal(dto.status, 'awaiting_payment');
  assert.equal(dto.amountMinor, 78000);
  assert.equal(dto.currency, 'BDT');

  const serialized = JSON.stringify(json.data);
  for (const secret of ['gatewaySessionKey', 'gatewayPageURL', 'gatewayDiagnostics', 'idempotencyKey']) {
    assert.ok(!serialized.includes(secret), `${secret} must not be exposed`);
  }
});