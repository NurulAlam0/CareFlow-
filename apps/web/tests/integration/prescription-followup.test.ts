import { after, before, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { connectDatabase } from '../../src/server/config/db';
import { User } from '../../src/server/modules/users/user.model';
import { PatientProfile } from '../../src/server/modules/patients/patient-profile.model';
import { DoctorProfile } from '../../src/server/modules/doctors/doctor-profile.model';
import { Department } from '../../src/server/modules/departments/department.model';
import { Appointment } from '../../src/server/modules/appointments/appointment.model';
import { confirmAppointmentForPayment } from '../../src/server/modules/appointments/appointment.service';
import { DoctorSlot } from '../../src/server/modules/schedules/doctor-slot.model';
import { QueueCounter } from '../../src/server/modules/appointments/queue-counter.model';
import { PaymentTransaction } from '../../src/server/modules/payments/payment-transaction.model';
import { Prescription } from '../../src/server/modules/prescriptions/prescription.model';
import {
  createPrescription,
  updatePrescription,
  getPrescription,
  getAppointmentPrescription,
} from '../../src/server/modules/prescriptions/prescription.service';
import { FollowUp } from '../../src/server/modules/follow-ups/follow-up.model';
import {
  createFollowUp,
  listFollowUps,
  bookFollowUp,
} from '../../src/server/modules/follow-ups/follow-up.service';
import { AuditLog } from '../../src/server/modules/audit/audit-log.model';
import { GET as getPrescriptionRoute } from '../../src/app/api/v1/appointments/[id]/prescription/route';

process.env.JWT_ACCESS_SECRET = 'test-secret-key-at-least-32-characters-long';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/careflow_prescription_followup_test?replicaSet=rs0';
process.env.MONGODB_DB ??= 'careflow_prescription_followup_test';

const MINUTE = 60_000;

let admin: any;
let patientA: any;
let patientB: any;
let doctor: any;
let unassignedDoctor: any;
let receptionist: any;
let profileA: any;
let profileB: any;
let doctorProfile: any;
let otherDoctorProfile: any;
let appointmentA: any;
let appointmentB: any;
let priorAppointmentA: any;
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

async function makeAppointment(patientId: mongoose.Types.ObjectId, doctorProfileId: mongoose.Types.ObjectId, status: 'BOOKED' | 'CONFIRMED' | 'CANCELLED' | 'NO_SHOW' | 'COMPLETED') {
  serialNumber += 1;
  return Appointment.create({
    slotId: new mongoose.Types.ObjectId(),
    patientId,
    doctorId: doctorProfileId,
    appointmentDate: '2027-06-16',
    serialNumber,
    status,
    isActiveBooking: status !== 'CANCELLED',
    consultationFeeMinor: 70000,
    currency: 'BDT',
  });
}

async function makeAvailableSlot(startsAt: Date, doctorId = doctorProfile._id, status: 'AVAILABLE' | 'BLOCKED' = 'AVAILABLE') {
  return DoctorSlot.create({
    doctorId,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 30 * MINUTE),
    status,
  });
}

const RX_ITEMS = [
  { medicineName: 'Amoxicillin', strength: '500 mg', dosage: '1 capsule', frequency: 'Three times daily', duration: '5 days', instructions: 'After meals' },
  { medicineName: 'Paracetamol', strength: '650 mg', dosage: '1 tablet', frequency: 'As needed', duration: '3 days', instructions: 'Max 4 tablets per day' },
];

function rxInput(appointment: any, overrides: Record<string, unknown> = {}) {
  return {
    appointmentId: String(appointment._id),
    items: RX_ITEMS,
    tests: 'CBC, fasting blood sugar',
    lifestyleAdvice: 'Rest, hydrate, light diet for 3 days.',
    additionalInstructions: 'Return if symptoms worsen after 48 hours.',
    notes: 'Review in 1 week.',
    ...overrides,
  } as any;
}

function futureIso(hours = 48): string {
  return new Date(Date.now() + hours * 60 * MINUTE).toISOString();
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
    DoctorSlot.createIndexes(),
    QueueCounter.createIndexes(),
    PaymentTransaction.createIndexes(),
    Prescription.createIndexes(),
    FollowUp.createIndexes(),
    AuditLog.createIndexes(),
  ]);

  admin = await User.create({ fullName: 'Rx Admin', email: 'rx.admin@example.test', passwordHash: 'not-a-real-hash', role: 'admin', status: 'active' });
  patientA = await User.create({ fullName: 'Rx Patient A', email: 'rx.patient.a@example.test', passwordHash: 'not-a-real-hash', role: 'patient', status: 'active' });
  patientB = await User.create({ fullName: 'Rx Patient B', email: 'rx.patient.b@example.test', passwordHash: 'not-a-real-hash', role: 'patient', status: 'active' });
  doctor = await User.create({ fullName: 'Rx Doctor', email: 'rx.doctor@example.test', passwordHash: 'not-a-real-hash', role: 'doctor', status: 'active' });
  unassignedDoctor = await User.create({ fullName: 'Rx Unassigned Doctor', email: 'rx.unassigned@example.test', passwordHash: 'not-a-real-hash', role: 'doctor', status: 'active' });
  receptionist = await User.create({ fullName: 'Rx Receptionist', email: 'rx.receptionist@example.test', passwordHash: 'not-a-real-hash', role: 'receptionist', status: 'active' });

  profileA = await PatientProfile.create({
    userId: patientA._id,
    patientNumber: 'RX000001',
    address: { line1: '123 Main St', city: 'Dhaka', postalCode: '1212' },
  });
  profileB = await PatientProfile.create({
    userId: patientB._id,
    patientNumber: 'RX000002',
    address: { line1: '456 Park Ave', city: 'Chittagong', postalCode: '4000' },
  });

  const department = await Department.create({ name: 'Follow-up Cardiology', slug: 'followup-cardiology', isActive: true });

  doctorProfile = await DoctorProfile.create({
    userId: doctor._id,
    doctorCode: 'RX-DOC-1',
    departmentIds: [department._id],
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 30,
    isActive: true,
  });
  otherDoctorProfile = await DoctorProfile.create({
    userId: unassignedDoctor._id,
    doctorCode: 'RX-DOC-2',
    departmentIds: [department._id],
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 30,
    isActive: true,
  });
});

beforeEach(async () => {
  await Promise.all([
    Prescription.deleteMany({}),
    FollowUp.deleteMany({}),
    DoctorSlot.deleteMany({}),
    Appointment.deleteMany({}),
    QueueCounter.deleteMany({}),
    PaymentTransaction.deleteMany({}),
  ]);
  appointmentA = await makeAppointment(profileA._id, doctorProfile._id, 'BOOKED');
  appointmentB = await makeAppointment(profileB._id, doctorProfile._id, 'BOOKED');
  priorAppointmentA = await makeAppointment(profileA._id, doctorProfile._id, 'COMPLETED');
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

// --- Prescription ----------------------------------------------------------

test('assigned doctor creates a draft prescription with multiple medicines and treatment instructions', async () => {
  const created = await createPrescription(authFor(doctor), rxInput(appointmentA));
  const rx = created.prescription as any;
  assert.equal(rx.status, 'DRAFT');
  assert.equal(String(rx.appointmentId), String(appointmentA._id));
  assert.equal(String(rx.patientId), String(profileA._id));
  assert.equal(String(rx.doctorId), String(doctorProfile._id));
  assert.equal(rx.items.length, 2);
  assert.equal(rx.items[0].strength, '500 mg');
  assert.equal(rx.items[0].instructions, 'After meals');
  assert.equal(rx.tests, 'CBC, fasting blood sugar');
  assert.equal(rx.lifestyleAdvice, 'Rest, hydrate, light diet for 3 days.');
  assert.equal(rx.additionalInstructions, 'Return if symptoms worsen after 48 hours.');
});

test('assigned doctor finalizes the prescription and the patient views it with all instructions', async () => {
  const created = await createPrescription(authFor(doctor), rxInput(appointmentA));
  const id = String((created.prescription as any)._id);
  await updatePrescription(authFor(doctor), id, { status: 'FINALIZED' } as any);

  const forDoctor = await getPrescription(authFor(doctor), id);
  assert.equal((forDoctor.prescription as any).status, 'FINALIZED');

  const forPatient = await getPrescription(authFor(patientA), id);
  assert.equal((forPatient.prescription as any).status, 'FINALIZED');
  assert.equal((forPatient.prescription as any).items.length, 2);
  assert.equal((forPatient.prescription as any).additionalInstructions, 'Return if symptoms worsen after 48 hours.');

  const composite = await getAppointmentPrescription(authFor(patientA), String(appointmentA._id));
  assert.ok(composite.prescription, 'patient sees the finalized prescription in the workspace');
  assert.equal(composite.permissions.canPrint, true);
  assert.equal(composite.permissions.canEdit, false);
  assert.equal(composite.permissions.canCreate, false);
});

test('patient cannot create or modify a prescription', async () => {
  const created = await createPrescription(authFor(doctor), rxInput(appointmentA));
  const id = String((created.prescription as any)._id);

  await assert.rejects(
    () => createPrescription(authFor(patientA), rxInput(appointmentA)),
    (err: any) => err.statusCode === 403,
  );
  await assert.rejects(
    () => updatePrescription(authFor(patientA), id, { items: RX_ITEMS } as any),
    (err: any) => err.statusCode === 403,
  );
  await assert.rejects(
    () => updatePrescription(authFor(patientA), id, { status: 'FINALIZED' } as any),
    (err: any) => err.statusCode === 403,
  );

  const unchanged = await getPrescription(authFor(doctor), id);
  assert.equal((unchanged.prescription as any).status, 'DRAFT');
});

test('unassigned doctor cannot issue a prescription for someone else appointment', async () => {
  await assert.rejects(
    () => createPrescription(authFor(unassignedDoctor), rxInput(appointmentA)),
    (err: any) => err.statusCode === 403,
  );

  const created = await createPrescription(authFor(doctor), rxInput(appointmentA));
  const id = String((created.prescription as any)._id);
  await assert.rejects(
    () => updatePrescription(authFor(unassignedDoctor), id, { status: 'FINALIZED' } as any),
    (err: any) => err.statusCode === 404 || err.statusCode === 403,
  );
  await assert.rejects(
    () => getAppointmentPrescription(authFor(unassignedDoctor), String(appointmentA._id)),
    (err: any) => err.statusCode === 403,
  );
});

test('finalized prescriptions are immutable and earlier prescriptions stay in history', async () => {
  // A prior, finalized prescription for this patient (different appointment).
  const prior = await createPrescription(authFor(doctor), rxInput(priorAppointmentA));
  await updatePrescription(authFor(doctor), String((prior.prescription as any)._id), { status: 'FINALIZED' } as any);

  // Current appointment prescription, finalized too.
  const current = await createPrescription(authFor(doctor), rxInput(appointmentA));
  const currentId = String((current.prescription as any)._id);
  await updatePrescription(authFor(doctor), currentId, { status: 'FINALIZED' } as any);

  // Issued history is preserved: no further edits are possible.
  await assert.rejects(
    () => updatePrescription(authFor(doctor), currentId, { notes: 'tampered' } as any),
    (err: any) => err.statusCode === 409 && err.code === 'PRESCRIPTION_FINALIZED',
  );

  const forDoctor = await getAppointmentPrescription(authFor(doctor), String(appointmentA._id));
  assert.equal(forDoctor.history.length, 1);
  assert.equal(String(forDoctor.history[0]._id), String((prior.prescription as any)._id));
  assert.equal(forDoctor.history[0].appointment.id, String(priorAppointmentA._id));
  assert.equal(forDoctor.history[0].status, 'FINALIZED');

  const forPatient = await getAppointmentPrescription(authFor(patientA), String(appointmentA._id));
  assert.equal(forPatient.history.length, 1);
  assert.equal(forPatient.permissions.canEdit, false);
});

test('concurrent prescription edit and finalize cannot overwrite finalized content', async () => {
  const created = await createPrescription(authFor(doctor), rxInput(appointmentA));
  const id = String((created.prescription as any)._id);

  const outcomes = await Promise.allSettled([
    updatePrescription(authFor(doctor), id, { notes: 'Concurrent edit' } as any),
    updatePrescription(authFor(doctor), id, { status: 'FINALIZED' } as any),
  ]);
  assert.ok(outcomes.some((outcome) => outcome.status === 'fulfilled'));

  const finalized: any = await Prescription.findById(id).lean();
  assert.equal(finalized.status, 'FINALIZED');
  assert.ok(finalized.notes === 'Review in 1 week.' || finalized.notes === 'Concurrent edit');
  await assert.rejects(
    () => updatePrescription(authFor(doctor), id, { notes: 'late edit' } as any),
    (error: any) => error.statusCode === 409,
  );
  const unchanged: any = await Prescription.findById(id).lean();
  assert.equal(unchanged.notes, finalized.notes);
});

test('patient cannot see a draft prescription', async () => {
  const created = await createPrescription(authFor(doctor), rxInput(appointmentA));
  const id = String((created.prescription as any)._id);

  await assert.rejects(
    () => getPrescription(authFor(patientA), id),
    (err: any) => err.statusCode === 404,
  );

  const composite = await getAppointmentPrescription(authFor(patientA), String(appointmentA._id));
  assert.equal(composite.prescription, null);
  assert.equal(composite.permissions.canPrint, false);
});

// --- Follow-up -------------------------------------------------------------

test('assigned doctor creates a follow-up recommendation with reason and instructions', async () => {
  const suggestedAt = futureIso(72);
  const created = await createFollowUp(authFor(doctor), String(appointmentA._id), {
    suggestedAt,
    reason: 'Review blood pressure after medication change',
    instructions: 'Bring your BP diary and current medicines.',
  } as any);

  const item = created.followUp;
  assert.equal(item.status, 'recommended');
  assert.equal(item.appointmentId, String(appointmentA._id));
  assert.equal(item.doctorId, String(doctorProfile._id));
  assert.equal(item.patientId, String(profileA._id));
  assert.equal(item.reason, 'Review blood pressure after medication change');
  assert.equal(item.instructions, 'Bring your BP diary and current medicines.');
  assert.equal(item.bookedAppointmentId, null);

  const list = await listFollowUps(authFor(doctor), String(appointmentA._id));
  assert.equal(list.items.length, 1);
  assert.equal(list.permissions.canRecommend, true);
  assert.equal(list.permissions.canBook, false);

  await assert.rejects(
    () => createFollowUp(authFor(unassignedDoctor), String(appointmentA._id), { suggestedAt, reason: 'nope' } as any),
    (err: any) => err.statusCode === 403,
  );
});

test('patient views the follow-up recommendation and its permissions', async () => {
  await createFollowUp(authFor(doctor), String(appointmentA._id), {
    suggestedAt: futureIso(),
    reason: 'Review after 1 week',
    instructions: 'Continue current dosage.',
  } as any);

  const list = await listFollowUps(authFor(patientA), String(appointmentA._id));
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].status, 'recommended');
  assert.equal(list.permissions.canBook, true);
  assert.equal(list.permissions.canRecommend, false);
  assert.equal(list.bookedAppointment, null);
});

test('patient books the follow-up through the existing booking workflow and it links to the original appointment', async () => {
  await createFollowUp(authFor(doctor), String(appointmentA._id), {
    suggestedAt: futureIso(72),
    reason: 'Review blood pressure',
  } as any);
  const list = await listFollowUps(authFor(patientA), String(appointmentA._id));
  const followUpId = list.items[0].id;

  const slot = await makeAvailableSlot(new Date(Date.now() + 60 * MINUTE));
  const booked = await bookFollowUp(authFor(patientA), followUpId, { slotId: String(slot._id) });

  assert.equal(booked.followUp.status, 'booked');
  assert.ok(booked.followUp.bookedAppointmentId, 'follow-up records the appointment it created');

  // The booked appointment is a real appointment created by the existing flow.
  const linked: any = await Appointment.findById(booked.followUp.bookedAppointmentId).lean();
  assert.ok(linked, 'linked appointment exists');
  assert.equal(String(linked.slotId), String(slot._id));
  assert.equal(String(linked.patientId), String(profileA._id));
  assert.equal(String(linked.doctorId), String(doctorProfile._id));
  assert.equal(linked.isActiveBooking, true);
  assert.ok(linked.reason.includes('Follow-up'), 'original reason context is preserved');

  // Slot went through the normal reservation.
  const reserved: any = await DoctorSlot.findById(slot._id).lean();
  assert.equal(reserved.status, 'BOOKED');
  assert.equal(String(reserved.appointmentId), String(linked._id));

  // The workspace read shows the linked follow-up appointment status.
  const after = await listFollowUps(authFor(patientA), String(appointmentA._id));
  assert.equal(after.items[0].status, 'booked');
  assert.equal(after.bookedAppointment?.id, String(linked._id));
  assert.equal(after.permissions.canBook, false);
});

test('booking rejects an unavailable slot and releases the follow-up for retry', async () => {
  const created = await createFollowUp(authFor(doctor), String(appointmentA._id), {
    suggestedAt: futureIso(48),
    reason: 'Blocked slot test',
  } as any);

  const blocked = await makeAvailableSlot(new Date(Date.now() + 90 * MINUTE), doctorProfile._id, 'BLOCKED');
  await assert.rejects(
    () => bookFollowUp(authFor(patientA), created.followUp.id, { slotId: String(blocked._id) }),
    (err: any) => err.statusCode === 409,
  );

  // Failed booking never leaves the follow-up stuck: it stays bookable.
  const after = await FollowUp.findById(created.followUp.id).lean() as any;
  assert.equal(after.status, 'recommended');
  assert.equal(after.bookedAppointmentId, null);
});

test('booking rejects a slot with a different doctor', async () => {
  const created = await createFollowUp(authFor(doctor), String(appointmentA._id), {
    suggestedAt: futureIso(48),
    reason: 'Wrong doctor test',
  } as any);

  const otherSlot = await makeAvailableSlot(new Date(Date.now() + 90 * MINUTE), otherDoctorProfile._id);
  await assert.rejects(
    () => bookFollowUp(authFor(patientA), created.followUp.id, { slotId: String(otherSlot._id) }),
    (err: any) => err.statusCode === 409,
  );
});

test('repeated follow-up booking returns the same appointment and cannot double-book the slot', async () => {
  await createFollowUp(authFor(doctor), String(appointmentA._id), {
    suggestedAt: futureIso(48),
    reason: 'Duplicate booking test',
  } as any);
  const list = await listFollowUps(authFor(patientA), String(appointmentA._id));
  const followUpId = list.items[0].id;

  const slot = await makeAvailableSlot(new Date(Date.now() + 60 * MINUTE));
  await bookFollowUp(authFor(patientA), followUpId, { slotId: String(slot._id) });

  const firstAppointmentId = (await FollowUp.findById(followUpId).lean() as any).bookedAppointmentId.toString();
  const retry = await bookFollowUp(authFor(patientA), followUpId, { slotId: String(slot._id) });
  assert.equal(retry.followUp.bookedAppointmentId, firstAppointmentId);
  assert.equal(retry.appointment.id, firstAppointmentId);

  const appointments = await Appointment.find({ slotId: slot._id }).lean();
  assert.equal(appointments.length, 1, 'exactly one appointment owns the slot');
});

test('follow-up booking recovers after transactional linking fails', async () => {
  const created = await createFollowUp(authFor(doctor), String(appointmentA._id), {
    suggestedAt: futureIso(48),
    reason: 'Retry after linking failure',
  } as any);
  const slot = await makeAvailableSlot(new Date(Date.now() + 60 * MINUTE));
  const originalCreate = AuditLog.create.bind(AuditLog);

  mock.method(AuditLog, 'create', async (documents: any, options: any) => {
    const records = Array.isArray(documents) ? documents : [documents];
    if (records.some((record: any) => record.action === 'followup.booked')) {
      throw new Error('injected follow-up link failure');
    }
    return originalCreate(documents, options);
  });
  try {
    await assert.rejects(
      () => bookFollowUp(authFor(patientA), created.followUp.id, { slotId: String(slot._id) }),
      /injected follow-up link failure/,
    );
  } finally {
    mock.restoreAll();
  }

  assert.equal(await Appointment.countDocuments({ slotId: slot._id }), 0, 'appointment and slot changes roll back with the link');
  assert.equal((await FollowUp.findById(created.followUp.id).lean() as any).status, 'recommended');

  const retried = await bookFollowUp(authFor(patientA), created.followUp.id, { slotId: String(slot._id) });
  assert.equal(retried.followUp.status, 'booked');
  assert.equal(await Appointment.countDocuments({ slotId: slot._id }), 1);
});

test('concurrent follow-up booking requests create no duplicate appointments', async () => {
  const created = await createFollowUp(authFor(doctor), String(appointmentA._id), {
    suggestedAt: futureIso(48),
    reason: 'Concurrent booking',
  } as any);
  const slot = await makeAvailableSlot(new Date(Date.now() + 60 * MINUTE));

  const outcomes = await Promise.allSettled([
    bookFollowUp(authFor(patientA), created.followUp.id, { slotId: String(slot._id) }),
    bookFollowUp(authFor(patientA), created.followUp.id, { slotId: String(slot._id) }),
  ]);
  assert.ok(outcomes.some((outcome) => outcome.status === 'fulfilled'));
  const appointments = await Appointment.find({ slotId: slot._id }).lean();
  assert.equal(appointments.length, 1);
  assert.equal((await FollowUp.findById(created.followUp.id).lean() as any).status, 'booked');
});

test('a booked follow-up stays BOOKED until the existing payment confirmation flow runs', async () => {
  await createFollowUp(authFor(doctor), String(appointmentA._id), {
    suggestedAt: futureIso(48),
    reason: 'Payment rules test',
  } as any);
  const list = await listFollowUps(authFor(patientA), String(appointmentA._id));

  const slot = await makeAvailableSlot(new Date(Date.now() + 60 * MINUTE));
  const booked = await bookFollowUp(authFor(patientA), list.items[0].id, { slotId: String(slot._id) });

  // Booking never auto-confirms: confirmation still requires a verified payment.
  const created: any = await Appointment.findById(booked.followUp.bookedAppointmentId).lean();
  assert.equal(created.status, 'BOOKED');

  // The gateway-verified payment path is what flips BOOKED -> CONFIRMED.
  await PaymentTransaction.create({
    merchantTransactionId: 'RXPAY-1',
    appointmentId: created._id,
    patientId: profileA._id,
    amountMinor: 70000,
    currency: 'BDT',
    status: 'paid',
    paidAt: new Date(),
    validatedAt: new Date(),
  });
  const confirmation = await confirmAppointmentForPayment(String(created._id), String(patientA._id));
  assert.equal(confirmation.status, 'CONFIRMED');
  const confirmed: any = await Appointment.findById(created._id).lean();
  assert.equal(confirmed.status, 'CONFIRMED');
});

// --- Cross-role / cross-patient access -------------------------------------

test('another patient cannot read or book someone else follow-up or prescription', async () => {
  const created = await createPrescription(authFor(doctor), rxInput(appointmentA));
  const rxId = String((created.prescription as any)._id);
  await updatePrescription(authFor(doctor), rxId, { status: 'FINALIZED' } as any);
  const followUp = await createFollowUp(authFor(doctor), String(appointmentA._id), {
    suggestedAt: futureIso(48),
    reason: 'Private follow-up',
  } as any);

  // Prescription reads.
  await assert.rejects(
    () => getPrescription(authFor(patientB), rxId),
    (err: any) => err.statusCode === 404,
  );
  await assert.rejects(
    () => getAppointmentPrescription(authFor(patientB), String(appointmentA._id)),
    (err: any) => err.statusCode === 404,
  );

  // Follow-up reads.
  await assert.rejects(
    () => listFollowUps(authFor(patientB), String(appointmentA._id)),
    (err: any) => err.statusCode === 404,
  );

  // Booking someone else follow-up is refused, and no appointment is created.
  const slot = await makeAvailableSlot(new Date(Date.now() + 60 * MINUTE));
  await assert.rejects(
    () => bookFollowUp(authFor(patientB), followUp.followUp.id, { slotId: String(slot._id) }),
    (err: any) => err.statusCode === 403 || err.statusCode === 404,
  );
  const stillRecommended = await FollowUp.findById(followUp.followUp.id).lean() as any;
  assert.equal(stillRecommended.status, 'recommended');
  const slotStillFree: any = await DoctorSlot.findById(slot._id).lean();
  assert.equal(slotStillFree.status, 'AVAILABLE');
});

test('receptionist cannot access prescriptions or follow-up plans through the workspace route', async () => {
  await createPrescription(authFor(doctor), rxInput(appointmentA));
  await createFollowUp(authFor(doctor), String(appointmentA._id), { suggestedAt: futureIso(), reason: 'Private' } as any);

  const response = await getPrescriptionRoute(
    new Request(`http://localhost:3000/api/v1/appointments/${appointmentA._id}/prescription`, {
      headers: { authorization: `Bearer ${tokenFor(receptionist)}` },
    }),
    { params: { id: String(appointmentA._id) } },
  );
  assert.ok(response.status === 403 || response.status === 404, `expected denial, got ${response.status}`);
});

test('admin keeps read access to prescriptions', async () => {
  const created = await createPrescription(authFor(doctor), rxInput(appointmentA));
  const rxId = String((created.prescription as any)._id);
  await updatePrescription(authFor(doctor), rxId, { status: 'FINALIZED' } as any);

  const forAdmin = await getPrescription(authFor(admin), rxId);
  assert.equal((forAdmin.prescription as any).status, 'FINALIZED');
  const composite = await getAppointmentPrescription(authFor(admin), String(appointmentA._id));
  assert.ok(composite.prescription);
  assert.equal(composite.permissions.canCreate, false);
  assert.equal(composite.permissions.canFinalize, false);
});
