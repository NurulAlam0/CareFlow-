import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { connectDatabase } from '../../src/server/config/db';
import { User } from '../../src/server/modules/users/user.model';
import { PatientProfile } from '../../src/server/modules/patients/patient-profile.model';
import { DoctorProfile } from '../../src/server/modules/doctors/doctor-profile.model';
import { Department } from '../../src/server/modules/departments/department.model';
import { Appointment } from '../../src/server/modules/appointments/appointment.model';
import { AuditLog } from '../../src/server/modules/audit/audit-log.model';
import { ConsultationRecord } from '../../src/server/modules/consultation-records/consultation-record.model';
import {
  createConsultationRecord,
  getAppointmentConsultation,
  updateConsultationRecord,
} from '../../src/server/modules/consultation-records/consultation-record.service';
import { GET as getConsultationRoute } from '../../src/app/api/v1/appointments/[id]/consultation/route';

process.env.JWT_ACCESS_SECRET = 'test-secret-key-at-least-32-characters-long';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/careflow_consultation_history_test?replicaSet=rs0';
process.env.MONGODB_DB ??= 'careflow_consultation_history_test';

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

/** Fields a patient must never receive, under any role resolution. */
const PRIVATE_FIELDS = ['notes', 'clinicalObservations', 'assessment', 'treatmentPlan'] as const;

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

async function makeAppointment(
  patientId: mongoose.Types.ObjectId,
  doctorProfileId: mongoose.Types.ObjectId,
  status: 'BOOKED' | 'CONFIRMED' | 'CANCELLED' | 'NO_SHOW' | 'COMPLETED',
) {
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

/** Hospital-local wall time pinned to Asia/Dhaka, one hour in the past. */
function pastConsultationAt(): string {
  return new Date(Date.now() - 60 * MINUTE).toISOString();
}

function consultationInput(overrides: Record<string, unknown> = {}) {
  return {
    consultationAt: pastConsultationAt(),
    notes: 'PRIVATE internal note — must never reach the patient.',
    clinicalObservations: 'PRIVATE clinical observations — internal only.',
    assessment: 'PRIVATE working assessment — internal only.',
    treatmentPlan: 'PRIVATE treatment plan — internal only.',
    patientSummary: 'Blood pressure reviewed; medication continued at the same dose.',
    patientInstructions: 'Measure BP twice daily and log the readings. Return in 2 weeks.',
    ...overrides,
  } as any;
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
    AuditLog.createIndexes(),
    ConsultationRecord.createIndexes(),
  ]);

  admin = await User.create({ fullName: 'Ch Admin', email: 'ch.admin@example.test', passwordHash: 'not-a-real-hash', role: 'admin', status: 'active' });
  patientA = await User.create({ fullName: 'Ch Patient A', email: 'ch.patient.a@example.test', passwordHash: 'not-a-real-hash', role: 'patient', status: 'active' });
  patientB = await User.create({ fullName: 'Ch Patient B', email: 'ch.patient.b@example.test', passwordHash: 'not-a-real-hash', role: 'patient', status: 'active' });
  doctor = await User.create({ fullName: 'Ch Doctor', email: 'ch.doctor@example.test', passwordHash: 'not-a-real-hash', role: 'doctor', status: 'active' });
  unassignedDoctor = await User.create({ fullName: 'Ch Unassigned Doctor', email: 'ch.unassigned@example.test', passwordHash: 'not-a-real-hash', role: 'doctor', status: 'active' });
  receptionist = await User.create({ fullName: 'Ch Receptionist', email: 'ch.receptionist@example.test', passwordHash: 'not-a-real-hash', role: 'receptionist', status: 'active' });

  profileA = await PatientProfile.create({
    userId: patientA._id,
    patientNumber: 'CH000001',
    address: { line1: '123 Main St', city: 'Dhaka', postalCode: '1212' },
  });
  profileB = await PatientProfile.create({
    userId: patientB._id,
    patientNumber: 'CH000002',
    address: { line1: '456 Park Ave', city: 'Chittagong', postalCode: '4000' },
  });

  const department = await Department.create({ name: 'Consultation Cardiology', slug: 'consultation-cardiology', isActive: true });

  doctorProfile = await DoctorProfile.create({
    userId: doctor._id,
    doctorCode: 'CH-DOC-1',
    departmentIds: [department._id],
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 30,
    isActive: true,
  });
  otherDoctorProfile = await DoctorProfile.create({
    userId: unassignedDoctor._id,
    doctorCode: 'CH-DOC-2',
    departmentIds: [department._id],
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 30,
    isActive: true,
  });
});

beforeEach(async () => {
  await Promise.all([
    ConsultationRecord.deleteMany({}),
    AuditLog.deleteMany({}),
    Appointment.deleteMany({}),
  ]);
  appointmentA = await makeAppointment(profileA._id, doctorProfile._id, 'CONFIRMED');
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

// --- Doctor creates and reads consultation records --------------------------

test('assigned doctor creates a consultation record linked to the appointment, patient and doctor', async () => {
  const created = await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());
  const record = created.record as any;

  assert.equal(String(record.appointmentId), String(appointmentA._id));
  assert.equal(String(record.doctorId), String(doctorProfile._id));
  assert.equal(String(record.patientId), String(profileA._id));
  assert.equal(record.status, 'DRAFT');
  assert.equal(record.completedAt, null);
  assert.equal(record.notes, 'PRIVATE internal note — must never reach the patient.');
  assert.equal(record.patientSummary, 'Blood pressure reviewed; medication continued at the same dose.');
  assert.equal(record.appointment.id, String(appointmentA._id));
  assert.equal(record.appointment.serialNumber, appointmentA.serialNumber);

  // The assigned doctor reads the composite back with edit permissions.
  const composite = await getAppointmentConsultation(authFor(doctor), String(appointmentA._id));
  assert.ok(composite.record, 'assigned doctor sees the record');
  assert.equal(composite.permissions.canCreate, false);
  assert.equal(composite.permissions.canEdit, true);
  assert.equal(composite.permissions.canFinalize, true);
  assert.equal(composite.permissions.canMarkCompleted, false);
  assert.equal(composite.permissions.canViewPrivate, true);
});

test('a second record for the same appointment is refused', async () => {
  await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());
  await assert.rejects(
    () => createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput()),
    (err: any) => err.statusCode === 409 && err.code === 'DUPLICATE_RESOURCE',
  );
});

// --- Patient sees approved summaries only -----------------------------------

test('patient sees only the doctor-approved summary of a finalized record', async () => {
  const created = await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());
  const id = String((created.record as any).id);
  await updateConsultationRecord(authFor(doctor), String(appointmentA._id), { status: 'FINALIZED' } as any);

  const composite = await getAppointmentConsultation(authFor(patientA), String(appointmentA._id));
  const record = composite.record as any;

  assert.ok(record, 'patient sees the finalized record');
  assert.equal(record.id, id);
  assert.equal(record.status, 'FINALIZED');
  assert.equal(record.patientSummary, 'Blood pressure reviewed; medication continued at the same dose.');
  assert.equal(record.patientInstructions, 'Measure BP twice daily and log the readings. Return in 2 weeks.');

  // The patient can never create, edit, finalize or complete anything.
  assert.equal(composite.permissions.canCreate, false);
  assert.equal(composite.permissions.canEdit, false);
  assert.equal(composite.permissions.canFinalize, false);
  assert.equal(composite.permissions.canMarkCompleted, false);
  assert.equal(composite.permissions.canViewPrivate, false);
});

test('patient never receives private notes, observations, assessment or treatment plan', async () => {
  await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());
  await updateConsultationRecord(authFor(doctor), String(appointmentA._id), { status: 'FINALIZED' } as any);

  const composite = await getAppointmentConsultation(authFor(patientA), String(appointmentA._id));
  for (const field of PRIVATE_FIELDS) {
    assert.equal((composite.record as any)[field], undefined, `record.${field} must be absent for a patient`);
  }
  assert.equal('doctorId' in (composite.record as any), false, 'doctorId is never exposed to a patient');
  assert.equal('patientId' in (composite.record as any), false, 'patientId is never exposed to a patient');
  assert.deepEqual(
    Object.keys(composite.record as any).sort(),
    ['appointment', 'appointmentId', 'completedAt', 'consultationAt', 'createdAt', 'id', 'patientInstructions', 'patientSummary', 'status', 'updatedAt'],
    'the patient payload contains only the approved fields',
  );

  // History entries are shaped the same way.
  for (const entry of composite.history as any[]) {
    for (const field of PRIVATE_FIELDS) assert.equal(entry[field], undefined, `history.${field} must be absent for a patient`);
  }
});

test('patient cannot create or edit consultation records', async () => {
  const created = await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());
  const id = String((created.record as any).id);

  await assert.rejects(
    () => createConsultationRecord(authFor(patientA), String(appointmentA._id), consultationInput()),
    (err: any) => err.statusCode === 403,
  );
  await assert.rejects(
    () => updateConsultationRecord(authFor(patientA), String(appointmentA._id), { notes: 'tampered' } as any),
    (err: any) => err.statusCode === 403,
  );
  await assert.rejects(
    () => updateConsultationRecord(authFor(patientA), String(appointmentA._id), { status: 'FINALIZED' } as any),
    (err: any) => err.statusCode === 403,
  );

  const unchanged = await getAppointmentConsultation(authFor(doctor), String(appointmentA._id));
  assert.equal((unchanged.record as any).id, id);
  assert.equal((unchanged.record as any).status, 'DRAFT');
});

test('a draft record reads as "none yet" for the patient', async () => {
  await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());

  const composite = await getAppointmentConsultation(authFor(patientA), String(appointmentA._id));
  assert.equal(composite.record, null, 'patients only ever see finalized records');
  assert.equal(composite.permissions.canCreate, false);
});

// --- Unassigned doctor and cross-role access --------------------------------

test('unassigned doctor cannot read or write the consultation record', async () => {
  await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());

  await assert.rejects(
    () => getAppointmentConsultation(authFor(unassignedDoctor), String(appointmentA._id)),
    (err: any) => err.statusCode === 403,
  );
  await assert.rejects(
    () => createConsultationRecord(authFor(unassignedDoctor), String(appointmentA._id), consultationInput()),
    (err: any) => err.statusCode === 403,
  );
  await assert.rejects(
    () => updateConsultationRecord(authFor(unassignedDoctor), String(appointmentA._id), { status: 'FINALIZED' } as any),
    (err: any) => err.statusCode === 403,
  );
});

test('receptionist cannot access consultation records', async () => {
  await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());

  await assert.rejects(
    () => getAppointmentConsultation(authFor(receptionist), String(appointmentA._id)),
    (err: any) => err.statusCode === 403,
  );
  await assert.rejects(
    () => updateConsultationRecord(authFor(receptionist), String(appointmentA._id), { status: 'FINALIZED' } as any),
    (err: any) => err.statusCode === 403,
  );
});

test('admin keeps read-only access and can never create or edit', async () => {
  const created = await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());

  const composite = await getAppointmentConsultation(authFor(admin), String(appointmentA._id));
  assert.ok(composite.record, 'admin reads the record');
  assert.equal(composite.permissions.canCreate, false);
  assert.equal(composite.permissions.canEdit, false);
  assert.equal(composite.permissions.canFinalize, false);
  assert.equal(composite.permissions.canMarkCompleted, false);
  assert.equal(composite.permissions.canViewPrivate, true);

  await assert.rejects(
    () => createConsultationRecord(authFor(admin), String(appointmentB._id), consultationInput()),
    (err: any) => err.statusCode === 403,
  );
  await assert.rejects(
    () => updateConsultationRecord(authFor(admin), String(appointmentA._id), { notes: 'tampered' } as any),
    (err: any) => err.statusCode === 403,
  );
  assert.equal(String((created.record as any).id).length > 0, true);
});

// --- Appointment / patient ownership enforcement ----------------------------

test('another patient cannot read someone else consultation records', async () => {
  await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());

  await assert.rejects(
    () => getAppointmentConsultation(authFor(patientB), String(appointmentA._id)),
    (err: any) => err.statusCode === 404,
  );
  // Updates are doctor-only; a patient role is refused before ownership matters.
  await assert.rejects(
    () => updateConsultationRecord(authFor(patientB), String(appointmentA._id), { status: 'FINALIZED' } as any),
    (err: any) => err.statusCode === 403 || err.statusCode === 404,
  );
});

test('the workspace route enforces authentication and ownership', async () => {
  await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());

  // The owning patient reads through the HTTP route: approved fields only.
  const asPatient = await getConsultationRoute(
    new Request(`http://localhost:3000/api/v1/appointments/${appointmentA._id}/consultation`, {
      headers: { authorization: `Bearer ${tokenFor(patientA)}` },
    }),
    { params: { id: String(appointmentA._id) } } as any,
  );
  assert.equal(asPatient.status, 200);
  const payload = await asPatient.json();
  assert.equal(payload.success, true);
  assert.equal(payload.data.record, null, 'the draft is invisible to the patient over HTTP too');
  assert.equal(payload.data.permissions.canCreate, false);

  // A stranger is denied outright.
  const asStranger = await getConsultationRoute(
    new Request(`http://localhost:3000/api/v1/appointments/${appointmentA._id}/consultation`, {
      headers: { authorization: `Bearer ${tokenFor(patientB)}` },
    }),
    { params: { id: String(appointmentA._id) } } as any,
  );
  assert.equal(asStranger.status, 404);

  // An unassigned doctor is denied outright.
  const asOtherDoctor = await getConsultationRoute(
    new Request(`http://localhost:3000/api/v1/appointments/${appointmentA._id}/consultation`, {
      headers: { authorization: `Bearer ${tokenFor(unassignedDoctor)}` },
    }),
    { params: { id: String(appointmentA._id) } } as any,
  );
  assert.equal(asOtherDoctor.status, 403);

  // Anonymous requests never reach the record.
  const anonymous = await getConsultationRoute(
    new Request(`http://localhost:3000/api/v1/appointments/${appointmentA._id}/consultation`),
    { params: { id: String(appointmentA._id) } } as any,
  );
  assert.equal(anonymous.status, 401);

  // An invalid appointment id is rejected before any lookup.
  const invalid = await getConsultationRoute(
    new Request(`http://localhost:3000/api/v1/appointments/not-an-id/consultation`, {
      headers: { authorization: `Bearer ${tokenFor(doctor)}` },
    }),
    { params: { id: 'not-an-id' } } as any,
  );
  assert.equal(invalid.status, 400);
});

// --- Finalized history preservation -----------------------------------------

test('finalized records are immutable so issued history is preserved', async () => {
  await createConsultationRecord(authFor(doctor), String(priorAppointmentA._id), consultationInput());
  await updateConsultationRecord(authFor(doctor), String(priorAppointmentA._id), { status: 'FINALIZED' } as any);

  const created = await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());
  const currentId = String((created.record as any).id);
  await updateConsultationRecord(authFor(doctor), String(appointmentA._id), { status: 'FINALIZED' } as any);

  // Content edits on a finalized record are refused.
  await assert.rejects(
    () => updateConsultationRecord(authFor(doctor), String(appointmentA._id), { notes: 'tampered', patientSummary: 'changed' } as any),
    (err: any) => err.statusCode === 409 && err.code === 'CONSULTATION_FINALIZED',
  );
  await assert.rejects(
    () => updateConsultationRecord(authFor(doctor), String(appointmentA._id), { status: 'DRAFT' } as any),
    (err: any) => err.statusCode === 409 && err.code === 'CONSULTATION_FINALIZED',
  );

  const stored: any = await ConsultationRecord.findById(currentId).lean();
  assert.equal(stored.status, 'FINALIZED');
  assert.equal(stored.notes, 'PRIVATE internal note — must never reach the patient.');
  assert.equal(stored.patientSummary, 'Blood pressure reviewed; medication continued at the same dose.');

  // The prior consultation appears in history for both the doctor and the patient.
  const forDoctor = await getAppointmentConsultation(authFor(doctor), String(appointmentA._id));
  assert.equal(forDoctor.history.length, 1);
  assert.equal(String(forDoctor.history[0].appointmentId), String(priorAppointmentA._id));
  assert.equal(forDoctor.history[0].status, 'FINALIZED');
  assert.equal((forDoctor.history[0] as any).appointment.id, String(priorAppointmentA._id));

  const forPatient = await getAppointmentConsultation(authFor(patientA), String(appointmentA._id));
  assert.equal(forPatient.history.length, 1);
  assert.equal(forPatient.history[0].status, 'FINALIZED');
  assert.equal((forPatient.history[0] as any).notes, undefined, 'history never leaks private notes to the patient');
  assert.equal(forPatient.permissions.canEdit, false);
});

test('draft history is invisible to patients but visible to the assigned doctor', async () => {
  await createConsultationRecord(authFor(doctor), String(priorAppointmentA._id), consultationInput());

  const forDoctor = await getAppointmentConsultation(authFor(doctor), String(appointmentA._id));
  assert.equal(forDoctor.history.length, 1, 'the doctor sees previous records for this patient');

  const forPatient = await getAppointmentConsultation(authFor(patientA), String(appointmentA._id));
  assert.equal(forPatient.history.length, 0, 'unissued drafts stay out of the patient history');
});

// --- Explicit completion, never automatic -----------------------------------

test('completion requires an explicit doctor action after finalization', async () => {
  const created = await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());

  // Completion before finalization is refused.
  await assert.rejects(
    () => updateConsultationRecord(authFor(doctor), String(appointmentA._id), { markCompleted: true } as any),
    (err: any) => err.statusCode === 409 && err.code === 'CONSULTATION_NOT_FINALIZED',
  );

  await updateConsultationRecord(authFor(doctor), String(appointmentA._id), { status: 'FINALIZED' } as any);
  assert.equal((await Appointment.findById(appointmentA._id).lean() as any).status, 'CONFIRMED', 'finalizing alone never completes the appointment');

  const completed = await updateConsultationRecord(authFor(doctor), String(appointmentA._id), { markCompleted: true } as any);
  assert.ok((completed.record as any).completedAt, 'the explicit action stamps completedAt');

  const appointment: any = await Appointment.findById(appointmentA._id).lean();
  assert.equal(appointment.status, 'COMPLETED', 'only the explicit doctor action completes the appointment');

  // Idempotent: repeating the action changes nothing.
  const again = await updateConsultationRecord(authFor(doctor), String(appointmentA._id), { markCompleted: true } as any);
  assert.equal(
    String((again.record as any).completedAt),
    String((completed.record as any).completedAt),
    'completion is recorded exactly once',
  );

  // The record itself stays finalized and unchanged apart from completion.
  const stored: any = await ConsultationRecord.findById((completed.record as any).id).lean();
  assert.equal(stored.status, 'FINALIZED');
  assert.equal(stored.completedAt.toISOString(), (completed.record as any).completedAt);
  assert.equal((created.record as any).status, 'DRAFT', 'the creation snapshot was a draft');
});

test('the appointment is never completed from time or browser state alone', async () => {
  await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput());

  // A plain read leaves the appointment untouched.
  await getAppointmentConsultation(authFor(doctor), String(appointmentA._id));
  await getAppointmentConsultation(authFor(patientA), String(appointmentA._id));
  const appointment: any = await Appointment.findById(appointmentA._id).lean();
  assert.equal(appointment.status, 'CONFIRMED');

  // Saving draft content alone never completes it either.
  await updateConsultationRecord(authFor(doctor), String(appointmentA._id), { notes: 'updated draft note' } as any);
  const afterSave: any = await Appointment.findById(appointmentA._id).lean();
  assert.equal(afterSave.status, 'CONFIRMED');
});

// --- Audit events ------------------------------------------------------------

test('meaningful consultation changes write audit events', async () => {
  const created = await createConsultationRecord(authFor(doctor), String(appointmentA._id), consultationInput(), 'req-create-1');
  const createdId = String((created.record as any).id);

  await updateConsultationRecord(authFor(doctor), String(appointmentA._id), { notes: 'updated during the visit' } as any, 'req-update-1');
  await updateConsultationRecord(authFor(doctor), String(appointmentA._id), { status: 'FINALIZED' } as any, 'req-finalize-1');
  await updateConsultationRecord(authFor(doctor), String(appointmentA._id), { markCompleted: true } as any, 'req-complete-1');

  const events: any[] = await AuditLog.find({ resourceType: 'consultation-record', resourceId: createdId })
    .sort({ createdAt: 1 })
    .lean();

  const actions = events.map((event) => event.action);
  assert.deepEqual(
    actions,
    [
      'consultation.created',
      'consultation.updated',
      // Finalizing saves the status field and records the transition.
      'consultation.updated',
      'consultation.finalized',
      'consultation.completed',
    ],
    'each meaningful change is audited in order',
  );
  assert.equal(String(events[0].actorUserId), String(doctor._id), 'the audit records the acting doctor');
  assert.equal(events[0].summary.appointmentId, String(appointmentA._id));
  assert.equal(events[0].requestId, 'req-create-1');
  assert.equal(events[1].summary.fields.includes('notes'), true);
  assert.equal(events[4].summary.appointmentStatus, 'COMPLETED');

  // A read never writes an audit event.
  const before = events.length;
  await getAppointmentConsultation(authFor(doctor), String(appointmentA._id));
  const afterCount = await AuditLog.countDocuments({ resourceType: 'consultation-record', resourceId: createdId });
  assert.equal(afterCount, before, 'reads are not audited as changes');
});
