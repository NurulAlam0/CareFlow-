import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { connectDatabase } from '../../src/server/config/db';
import { User } from '../../src/server/modules/users/user.model';
import { PatientProfile } from '../../src/server/modules/patients/patient-profile.model';
import { DoctorProfile } from '../../src/server/modules/doctors/doctor-profile.model';
import { Department } from '../../src/server/modules/departments/department.model';
import { Appointment, QUEUE_STATUSES } from '../../src/server/modules/appointments/appointment.model';
import { QueueCounter } from '../../src/server/modules/appointments/queue-counter.model';
import { DoctorSlot } from '../../src/server/modules/schedules/doctor-slot.model';
import { Bill } from '../../src/server/modules/billing/bill.model';
import { AuditLog } from '../../src/server/modules/audit/audit-log.model';
import {
  checkIn,
  callPatient,
  callNext,
  updateQueueStatus,
  getQueue,
  getMyQueue,
} from '../../src/server/modules/queue/queue.service';
import {
  createBill,
  listBills,
  getBill,
  recordPayment,
} from '../../src/server/modules/billing/bill.service';
import { toHospitalWallTime } from '../../src/lib/hospital-timezone';
import { GET as queueListRoute } from '../../src/app/api/v1/queue/route';
import { POST as checkInRoute } from '../../src/app/api/v1/queue/[id]/check-in/route';
import { POST as callNextRoute } from '../../src/app/api/v1/queue/call-next/route';
import { PATCH as queueStatusRoute } from '../../src/app/api/v1/queue/[id]/status/route';
import { POST as createBillRoute } from '../../src/app/api/v1/appointments/[id]/bill/route';
import { GET as listBillsRoute } from '../../src/app/api/v1/bills/route';
import { POST as paymentRoute } from '../../src/app/api/v1/bills/[id]/payment/route';

process.env.JWT_ACCESS_SECRET = 'test-secret-key-at-least-32-characters-long';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/careflow_queue_billing_test?replicaSet=rs0';
process.env.MONGODB_DB ??= 'careflow_queue_billing_test';

const QUEUE_DATE = '2027-06-16';

let admin: any;
let receptionist: any;
let doctor: any;
let otherDoctor: any;
let patientA: any;
let patientB: any;
let profileA: any;
let profileB: any;
let doctorProfile: any;
let otherDoctorProfile: any;
let appointment: any;
let serialNumber = 0;

function tokenFor(user: any): string {
  return jwt.sign({ role: user.role }, process.env.JWT_ACCESS_SECRET!, {
    subject: String(user._id),
    expiresIn: '15m',
    issuer: 'careflow-api',
    audience: 'careflow-web',
  });
}

function authFor(user: any): { userId: string; role: 'admin' | 'doctor' | 'receptionist' | 'patient'; status: string } {
  return {
    userId: String(user._id),
    role: user.role as 'admin' | 'doctor' | 'receptionist' | 'patient',
    status: user.status,
  };
}

function authHeader(user: any): Record<string, string> {
  return { authorization: `Bearer ${tokenFor(user)}` };
}

async function makeAppointment(
  patientId: mongoose.Types.ObjectId,
  doctorProfileId: mongoose.Types.ObjectId,
  status: 'BOOKED' | 'CONFIRMED' | 'CANCELLED' | 'NO_SHOW' | 'COMPLETED',
  queueStatus: (typeof QUEUE_STATUSES)[number] = 'NOT_CHECKED_IN',
  date = QUEUE_DATE,
) {
  serialNumber += 1;
  return Appointment.create({
    slotId: new mongoose.Types.ObjectId(),
    patientId,
    doctorId: doctorProfileId,
    appointmentDate: date,
    serialNumber,
    status,
    queueStatus,
    isActiveBooking: status !== 'CANCELLED',
    consultationFeeMinor: 70000,
    currency: 'BDT',
  });
}

function billInput(appointmentId: string, overrides: Record<string, unknown> = {}) {
  return {
    appointmentId,
    items: [
      { description: 'Consultation fee', quantity: 1, unitPriceMinor: 70000 },
      { description: 'ECG', quantity: 2, unitPriceMinor: 5000 },
    ],
    discountMinor: 0,
    ...overrides,
  } as any;
}

async function expectAppError(promise: Promise<unknown>, statusCode: number, code?: string) {
  await assert.rejects(promise, (error: any) => {
    assert.equal(error.statusCode, statusCode, `expected ${statusCode}, got ${error.statusCode}: ${error.message}`);
    if (code) assert.equal(error.code, code);
    return true;
  });
}

before(async () => {
  await connectDatabase();
  await mongoose.connection.dropDatabase();
  await Promise.all([
    User.createIndexes(),
    PatientProfile.createIndexes(),
    DoctorProfile.createIndexes(),
    Department.createIndexes(),
    Appointment.createIndexes(),
    QueueCounter.createIndexes(),
    DoctorSlot.createIndexes(),
    Bill.createIndexes(),
    AuditLog.createIndexes(),
  ]);

  admin = await User.create({ fullName: 'Queue Admin', email: 'queue.admin@example.test', passwordHash: 'not-a-real-hash', role: 'admin', status: 'active' });
  receptionist = await User.create({ fullName: 'Queue Receptionist', email: 'queue.receptionist@example.test', passwordHash: 'not-a-real-hash', role: 'receptionist', status: 'active' });
  doctor = await User.create({ fullName: 'Queue Doctor', email: 'queue.doctor@example.test', passwordHash: 'not-a-real-hash', role: 'doctor', status: 'active' });
  otherDoctor = await User.create({ fullName: 'Queue Other Doctor', email: 'queue.other@example.test', passwordHash: 'not-a-real-hash', role: 'doctor', status: 'active' });
  patientA = await User.create({ fullName: 'Queue Patient A', email: 'queue.patient.a@example.test', passwordHash: 'not-a-real-hash', role: 'patient', status: 'active' });
  patientB = await User.create({ fullName: 'Queue Patient B', email: 'queue.patient.b@example.test', passwordHash: 'not-a-real-hash', role: 'patient', status: 'active' });

  profileA = await PatientProfile.create({ userId: patientA._id, patientNumber: 'QB000001' });
  profileB = await PatientProfile.create({ userId: patientB._id, patientNumber: 'QB000002' });

  const department = await Department.create({ name: 'Queue Cardiology', slug: 'queue-cardiology', isActive: true });
  doctorProfile = await DoctorProfile.create({
    userId: doctor._id,
    doctorCode: 'QB-DOC-1',
    departmentIds: [department._id],
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 30,
    isActive: true,
  });
  otherDoctorProfile = await DoctorProfile.create({
    userId: otherDoctor._id,
    doctorCode: 'QB-DOC-2',
    departmentIds: [department._id],
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 30,
    isActive: true,
  });
});

beforeEach(async () => {
  await Promise.all([
    Appointment.deleteMany({}),
    QueueCounter.deleteMany({}),
    Bill.deleteMany({}),
    AuditLog.deleteMany({}),
  ]);
  appointment = await makeAppointment(profileA._id, doctorProfile._id, 'BOOKED');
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

// --- Queue workflow --------------------------------------------------------

test('receptionist checks a patient in: NOT_CHECKED_IN -> WAITING with an audit event', async () => {
  const result = await checkIn(authFor(receptionist), String(appointment._id), 'req-qb-1');
  assert.equal(result.appointment.queueStatus, 'WAITING');
  assert.ok(result.appointment.checkedInAt);

  const audit = await AuditLog.findOne({ action: 'queue.checked_in', resourceId: String(appointment._id) }).lean();
  assert.ok(audit, 'check-in must be audited');
});

test('duplicate check-in is rejected with 409', async () => {
  await checkIn(authFor(receptionist), String(appointment._id));
  await expectAppError(checkIn(authFor(receptionist), String(appointment._id)), 409, 'INVALID_TRANSITION');
});

test('patients cannot check in; an unassigned doctor cannot check in either', async () => {
  await expectAppError(checkIn(authFor(patientA), String(appointment._id)), 403, 'FORBIDDEN');
  await expectAppError(checkIn(authFor(otherDoctor), String(appointment._id)), 404, 'NOT_FOUND');
  const still = await Appointment.findById(appointment._id).lean();
  assert.equal(still!.queueStatus, 'NOT_CHECKED_IN');
});

test('call-next picks the lowest serial waiting patient of that doctor and audits it', async () => {
  const second = await makeAppointment(profileB._id, doctorProfile._id, 'BOOKED', 'WAITING');
  appointment.queueStatus = 'WAITING';
  await appointment.save();

  const result = await callNext(authFor(doctor), String(doctorProfile._id), QUEUE_DATE, 'req-qb-2');
  assert.equal(String(result.appointment._id), String(appointment._id), 'lowest serial must be called first');
  assert.equal(result.appointment.queueStatus, 'CALLED');
  assert.ok(result.appointment.calledAt);

  const audit = await AuditLog.findOne({ action: 'queue.called_next' }).lean();
  assert.ok(audit, 'call-next must be audited');
  const untouched = await Appointment.findById(second._id).lean();
  assert.equal(untouched!.queueStatus, 'WAITING', 'the later serial stays waiting');
});

test('call-next answers 404 when nobody is waiting and forbids patients', async () => {
  await expectAppError(callNext(authFor(doctor), String(doctorProfile._id), QUEUE_DATE), 404, 'NOT_FOUND');
  appointment.queueStatus = 'WAITING';
  await appointment.save();
  await expectAppError(callNext(authFor(patientA), String(doctorProfile._id), QUEUE_DATE), 403, 'FORBIDDEN');
  await expectAppError(callNext(authFor(otherDoctor), String(doctorProfile._id), QUEUE_DATE), 403, 'FORBIDDEN');
});

test('queue status follows the lifecycle: called -> consultation -> completed', async () => {
  await checkIn(authFor(receptionist), String(appointment._id));
  await callPatient(authFor(doctor), String(appointment._id));

  const started = await updateQueueStatus(authFor(doctor), String(appointment._id), 'IN_CONSULTATION');
  assert.equal(started.appointment.queueStatus, 'IN_CONSULTATION');
  assert.ok(started.appointment.consultationStartedAt, 'consultation start must be stamped');

  const done = await updateQueueStatus(authFor(doctor), String(appointment._id), 'COMPLETED');
  assert.equal(done.appointment.queueStatus, 'COMPLETED');

  const transitions = await AuditLog.find({ action: 'queue.status_changed' }).sort({ createdAt: 1 }).lean();
  assert.equal(transitions.length, 2);
});

test('invalid queue transitions and unknown statuses are rejected', async () => {
  await expectAppError(updateQueueStatus(authFor(doctor), String(appointment._id), 'IN_CONSULTATION'), 409, 'INVALID_TRANSITION');
  await expectAppError(updateQueueStatus(authFor(doctor), String(appointment._id), 'SOMETHING_ELSE'), 422, 'VALIDATION_ERROR');

  appointment.queueStatus = 'COMPLETED';
  await appointment.save();
  await expectAppError(updateQueueStatus(authFor(doctor), String(appointment._id), 'WAITING'), 409, 'INVALID_TRANSITION');
  await expectAppError(updateQueueStatus(authFor(patientA), String(appointment._id), 'WAITING'), 403, 'FORBIDDEN');
});

test('concurrent check-in admits exactly one winner', async () => {
  const results = await Promise.allSettled([
    checkIn(authFor(receptionist), String(appointment._id)),
    checkIn(authFor(receptionist), String(appointment._id)),
  ]);
  const winners = results.filter((r) => r.status === 'fulfilled');
  const losers = results.filter((r) => r.status === 'rejected');
  assert.equal(winners.length, 1, 'exactly one check-in must win');
  assert.equal(losers.length, 1);
  assert.equal((losers[0] as PromiseRejectedResult).reason.statusCode, 409);
  const final = await Appointment.findById(appointment._id).lean();
  assert.equal(final!.queueStatus, 'WAITING');
});

test('the queue list shows the ordered doctor line to staff and denies patients', async () => {
  const first = await makeAppointment(profileB._id, doctorProfile._id, 'BOOKED', 'WAITING');
  appointment.queueStatus = 'WAITING';
  await appointment.save();

  const forReceptionist = await getQueue(authFor(receptionist), String(doctorProfile._id), QUEUE_DATE);
  assert.equal(forReceptionist.items.length, 2);
  assert.ok(forReceptionist.items[0].serialNumber < forReceptionist.items[1].serialNumber, 'sorted by serial');
  assert.ok(forReceptionist.items[0].patient?.fullName, 'staff see the patient name');

  const forAdmin = await getQueue(authFor(admin), String(doctorProfile._id), QUEUE_DATE);
  assert.equal(forAdmin.items.length, 2);

  await expectAppError(getQueue(authFor(patientA), String(doctorProfile._id), QUEUE_DATE), 403, 'FORBIDDEN');
  await expectAppError(getQueue(authFor(otherDoctor), String(doctorProfile._id), QUEUE_DATE), 403, 'FORBIDDEN');
  assert.ok(first);
});

test('queue/me shows the patient own place in line and never another patient', async () => {
  const today = toHospitalWallTime(new Date()).slice(0, 10);
  // The other patient books first so they hold the earlier serial.
  const theirs = await makeAppointment(profileB._id, doctorProfile._id, 'BOOKED', 'WAITING', today);
  const mine = await makeAppointment(profileA._id, doctorProfile._id, 'BOOKED', 'NOT_CHECKED_IN', today);

  const result = await getMyQueue(authFor(patientA));
  const row: any = result.items[0];
  assert.equal(result.date, today);
  assert.equal(result.items.length, 1, 'only own appointments');
  assert.equal(String(row.id), String(mine._id));
  assert.equal(row.waitingAhead, 1, 'patient B is ahead in the roster');
  assert.equal(row.nowServing, null, 'nobody called yet');
  assert.ok(!JSON.stringify(result).includes(String(theirs._id)), 'other patients never leak in');

  await expectAppError(getMyQueue(authFor(receptionist)), 403, 'FORBIDDEN');
});

test('queue routes enforce authentication, parameters and roles', async () => {
  // Anonymous request is rejected before anything else -> 401.
  const anonymousList = await queueListRoute(new Request('http://localhost:3000/api/v1/queue'), undefined);
  assert.equal(anonymousList.status, 401);

  // Authenticated but missing query parameters -> 422 from the route itself.
  const missingParams = await queueListRoute(
    new Request('http://localhost:3000/api/v1/queue', { headers: authHeader(receptionist) }),
    undefined,
  );
  assert.equal(missingParams.status, 422);

  // Anonymous check-in -> 401.
  const anonymous = await checkInRoute(
    new Request(`http://localhost:3000/api/v1/queue/${appointment._id}/check-in`, { method: 'POST' }),
    { params: { id: String(appointment._id) } },
  );
  assert.equal(anonymous.status, 401);

  // Receptionist check-in through the route -> 200.
  const ok = await checkInRoute(
    new Request(`http://localhost:3000/api/v1/queue/${appointment._id}/check-in`, { method: 'POST', headers: authHeader(receptionist) }),
    { params: { id: String(appointment._id) } },
  );
  assert.equal(ok.status, 200);
  const okBody = await ok.json();
  assert.equal(okBody.success, true);
  assert.equal(okBody.data.appointment.queueStatus, 'WAITING');

  // Patient call-next through the route -> 403.
  const forbidden = await callNextRoute(
    new Request(`http://localhost:3000/api/v1/queue/call-next?doctorId=${doctorProfile._id}&date=${QUEUE_DATE}`, { method: 'POST', headers: authHeader(patientA) }),
    undefined,
  );
  assert.equal(forbidden.status, 403);

  // Staff queue listing through the route -> 200 with the line.
  const list = await queueListRoute(
    new Request(`http://localhost:3000/api/v1/queue?doctorId=${doctorProfile._id}&date=${QUEUE_DATE}`, { headers: authHeader(receptionist) }),
    undefined,
  );
  assert.equal(list.status, 200);
  const listBody = await list.json();
  assert.equal(listBody.data.items.length, 1);

  // Invalid status value -> 422.
  const badStatus = await queueStatusRoute(
    new Request(`http://localhost:3000/api/v1/queue/${appointment._id}/status`, {
      method: 'PATCH',
      headers: { ...authHeader(doctor), 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'TELEPORTED' }),
    }),
    { params: { id: String(appointment._id) } },
  );
  assert.equal(badStatus.status, 422);
});

// --- Billing workflow ------------------------------------------------------

test('receptionist creates a bill and totals are computed server-side', async () => {
  const result = await createBill(authFor(receptionist), billInput(String(appointment._id)), 'req-qb-3');
  const bill = result.bill as any;
  assert.equal(bill.subtotalMinor, 80000, '70000 + 2 x 5000');
  assert.equal(bill.totalMinor, 80000);
  assert.equal(bill.paidAmountMinor, 0);
  assert.equal(bill.status, 'UNPAID');
  assert.equal(bill.currency, 'BDT');
  assert.ok(bill.invoiceNumber.startsWith('INV-'));

  const audit = await AuditLog.findOne({ action: 'bill.created', resourceId: String(bill._id) }).lean();
  assert.ok(audit, 'bill creation must be audited');
});

test('bill creation is restricted, duplicates are refused and totals cannot go negative', async () => {
  await createBill(authFor(receptionist), billInput(String(appointment._id)));

  await expectAppError(createBill(authFor(receptionist), billInput(String(appointment._id))), 409, 'DUPLICATE_RESOURCE');
  await expectAppError(createBill(authFor(patientA), billInput(String(appointment._id))), 403, 'FORBIDDEN');
  await expectAppError(createBill(authFor(doctor), billInput(String(appointment._id))), 403, 'FORBIDDEN');

  const otherAppointment = await makeAppointment(profileB._id, doctorProfile._id, 'BOOKED');
  await expectAppError(
    createBill(authFor(receptionist), billInput(String(otherAppointment._id), { discountMinor: 999999 })),
    422,
    'VALIDATION_ERROR',
  );
});

test('patients see only their own bills; doctors have no billing access', async () => {
  const mine = await createBill(authFor(receptionist), billInput(String(appointment._id)));
  const otherAppointment = await makeAppointment(profileB._id, doctorProfile._id, 'BOOKED');
  const theirs = await createBill(authFor(receptionist), billInput(String(otherAppointment._id)));

  const forA = await listBills(authFor(patientA), 1, 20);
  assert.equal(forA.items.length, 1, 'patient A sees only their bill');
  assert.equal(String(forA.items[0]._id), String(mine.bill._id));

  const forB = await listBills(authFor(patientB), 1, 20);
  assert.equal(forB.items.length, 1, 'patient B sees only their bill');
  assert.equal(String(forB.items[0]._id), String(theirs.bill._id));

  await expectAppError(listBills(authFor(doctor), 1, 20), 403, 'FORBIDDEN');
  await expectAppError(getBill(authFor(patientA), String(theirs.bill._id)), 404, 'NOT_FOUND');
  const staffView = await getBill(authFor(admin), String(mine.bill._id));
  assert.equal(String(staffView.bill._id), String(mine.bill._id));
});

test('payments progress from unpaid to paid and are audited', async () => {
  const { bill } = await createBill(authFor(receptionist), billInput(String(appointment._id)));

  const partial = await recordPayment(authFor(receptionist), String(bill._id), { amountMinor: 30000, method: 'CASH' } as any, 'req-qb-4');
  assert.equal(partial.bill.status, 'PARTIALLY_PAID');
  assert.equal(partial.bill.paidAmountMinor, 30000);
  assert.equal(partial.bill.payments.length, 1);

  const settled = await recordPayment(authFor(admin), String(bill._id), { amountMinor: 50000, method: 'CARD', reference: 'POS-1' } as any, 'req-qb-5');
  assert.equal(settled.bill.status, 'PAID');
  assert.equal(settled.bill.paidAmountMinor, 80000);

  const audits = await AuditLog.find({ action: 'bill.payment_recorded', resourceId: String(bill._id) }).lean();
  assert.equal(audits.length, 2, 'each payment is audited');
});

test('invalid payments are rejected: overpayment, double payment and forbidden roles', async () => {
  const { bill } = await createBill(authFor(receptionist), billInput(String(appointment._id)));

  await expectAppError(recordPayment(authFor(receptionist), String(bill._id), { amountMinor: 80001, method: 'CASH' } as any), 422, 'VALIDATION_ERROR');
  await expectAppError(recordPayment(authFor(patientA), String(bill._id), { amountMinor: 1000, method: 'CASH' } as any), 403, 'FORBIDDEN');
  await expectAppError(recordPayment(authFor(doctor), String(bill._id), { amountMinor: 1000, method: 'CASH' } as any), 403, 'FORBIDDEN');

  await recordPayment(authFor(receptionist), String(bill._id), { amountMinor: 80000, method: 'CASH' } as any);
  await expectAppError(recordPayment(authFor(receptionist), String(bill._id), { amountMinor: 1, method: 'CASH' } as any), 409, 'INVALID_STATE');
});

test('concurrent payments cannot double-credit a bill', async () => {
  const { bill } = await createBill(authFor(receptionist), billInput(String(appointment._id)));
  const results = await Promise.allSettled([
    recordPayment(authFor(receptionist), String(bill._id), { amountMinor: 80000, method: 'CASH' } as any),
    recordPayment(authFor(receptionist), String(bill._id), { amountMinor: 80000, method: 'CASH' } as any),
  ]);
  const winners = results.filter((r) => r.status === 'fulfilled');
  assert.equal(winners.length, 1, 'exactly one payment must be recorded');
  const loser = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
  assert.equal(loser.reason.statusCode, 409);

  const final = await Bill.findById(bill._id).lean();
  assert.equal(final!.paidAmountMinor, 80000, 'never double-credited');
  assert.equal(final!.status, 'PAID');
});

test('billing routes enforce authentication, ownership and roles', async () => {
  // Anonymous create -> 401.
  const anonymous = await createBillRoute(
    new Request(`http://localhost:3000/api/v1/appointments/${appointment._id}/bill`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(billInput(String(appointment._id))),
    }),
    { params: { id: String(appointment._id) } },
  );
  assert.equal(anonymous.status, 401);

  // appointmentId must match the route -> 422.
  const mismatched = await createBillRoute(
    new Request(`http://localhost:3000/api/v1/appointments/${appointment._id}/bill`, {
      method: 'POST',
      headers: { ...authHeader(receptionist), 'content-type': 'application/json' },
      body: JSON.stringify(billInput('000000000000000000000000')),
    }),
    { params: { id: String(appointment._id) } },
  );
  assert.equal(mismatched.status, 422);

  // Receptionist create through the route -> 201.
  const created = await createBillRoute(
    new Request(`http://localhost:3000/api/v1/appointments/${appointment._id}/bill`, {
      method: 'POST',
      headers: { ...authHeader(receptionist), 'content-type': 'application/json' },
      body: JSON.stringify(billInput(String(appointment._id))),
    }),
    { params: { id: String(appointment._id) } },
  );
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  assert.equal(createdBody.data.bill.status, 'UNPAID');
  const billId = String(createdBody.data.bill._id);

  // Patient payment attempt -> 403.
  const patientPay = await paymentRoute(
    new Request(`http://localhost:3000/api/v1/bills/${billId}/payment`, {
      method: 'POST',
      headers: { ...authHeader(patientA), 'content-type': 'application/json' },
      body: JSON.stringify({ amountMinor: 1000, method: 'CASH' }),
    }),
    { params: { id: billId } },
  );
  assert.equal(patientPay.status, 403);

  // Doctor bill listing -> 403.
  const doctorList = await listBillsRoute(
    new Request('http://localhost:3000/api/v1/bills', { headers: authHeader(doctor) }),
    undefined,
  );
  assert.equal(doctorList.status, 403);

  // Receptionist payment through the route -> 200 and PAID.
  const paid = await paymentRoute(
    new Request(`http://localhost:3000/api/v1/bills/${billId}/payment`, {
      method: 'POST',
      headers: { ...authHeader(receptionist), 'content-type': 'application/json' },
      body: JSON.stringify({ amountMinor: 80000, method: 'CASH' }),
    }),
    { params: { id: billId } },
  );
  assert.equal(paid.status, 200);
  const paidBody = await paid.json();
  assert.equal(paidBody.data.bill.status, 'PAID');
});
