import { after, afterEach, before, beforeEach, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { connectDatabase } from '../../src/server/config/db';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { User } from '../../src/server/modules/users/user.model';
import { PatientProfile } from '../../src/server/modules/patients/patient-profile.model';
import { DoctorProfile } from '../../src/server/modules/doctors/doctor-profile.model';
import { Appointment } from '../../src/server/modules/appointments/appointment.model';
import { MedicalIntake } from '../../src/server/modules/medical-intake/medical-intake.model';
import { MedicalDocument } from '../../src/server/modules/medical-intake/medical-document.model';
import { AuditLog } from '../../src/server/modules/audit/audit-log.model';
import {
  createOrUpdateMedicalIntake,
  updateMedicalIntake,
  submitMedicalIntake,
  getMedicalIntakeByAppointment,
  reviewMedicalIntake,
  uploadMedicalDocument,
  downloadMedicalDocument,
  removeMedicalDocument,
} from '../../src/server/modules/medical-intake/medical-intake.service';
import { POST as createIntake } from '../../src/app/api/v1/medical-intake/route';
import { GET as getIntake } from '../../src/app/api/v1/medical-intake/[appointmentId]/route';
import { PATCH as updateIntake } from '../../src/app/api/v1/medical-intake/[appointmentId]/route';
import { POST as submitIntake } from '../../src/app/api/v1/medical-intake/[appointmentId]/submit/route';
import { POST as reviewIntake } from '../../src/app/api/v1/medical-intake/[appointmentId]/review/route';
import { POST as uploadDocument } from '../../src/app/api/v1/medical-intake/[appointmentId]/documents/route';
import { GET as downloadDocument } from '../../src/app/api/v1/medical-intake/documents/[documentId]/route';
import { DELETE as deleteDocument } from '../../src/app/api/v1/medical-intake/documents/[documentId]/route';

process.env.JWT_ACCESS_SECRET = 'test-secret-key-at-least-32-characters-long';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/careflow_medical_intake_test?replicaSet=rs0';
process.env.MONGODB_DB ??= 'careflow_medical_intake_test';
process.env.MEDICAL_UPLOAD_DIR = './tests/tmp-uploads';
process.env.MEDICAL_MAX_FILE_SIZE_MB = '5';
process.env.MEDICAL_MAX_UPLOADS_PER_APPOINTMENT = '3';

const MONGODB_URI = process.env.MONGODB_URI!;
const DB_NAME = 'careflow_medical_intake_test';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

beforeEach(async () => {
  await MedicalDocument.deleteMany({});
  await MedicalIntake.deleteMany({});
  appointmentA = await makeAppointment(profileA._id, doctorProfile._id, 'BOOKED');
  appointmentB = await makeAppointment(profileB._id, doctorProfile._id, 'BOOKED');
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
let unassignedDoctor: any;
let profileA: any;
let profileB: any;
let doctorProfile: any;
let otherDoctorProfile: any;
let appointmentA: any;
let appointmentB: any;
let serialNumber = 0;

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

function authFor(user: any): { userId: string; role: 'admin' | 'doctor' | 'receptionist' | 'patient'; status: string } {
  return { userId: String(user._id), role: user.role as 'admin' | 'doctor' | 'receptionist' | 'patient', status: user.status };
}

async function makeAppointment(
  patientId: mongoose.Types.ObjectId,
  doctorProfileId: mongoose.Types.ObjectId,
  status: 'BOOKED' | 'CONFIRMED' | 'CANCELLED' | 'NO_SHOW' | 'COMPLETED' = 'BOOKED',
) {
  serialNumber += 1;
  return Appointment.create({
    slotId: new mongoose.Types.ObjectId(),
    patientId,
    doctorId: doctorProfileId,
    appointmentDate: '2027-06-16',
    serialNumber,
    status,
    isActiveBooking: true,
    consultationFeeMinor: 70000,
    currency: 'BDT',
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
    MedicalIntake.createIndexes(),
    MedicalDocument.createIndexes(),
    AuditLog.createIndexes(),
  ]);

  admin = await User.create({
    fullName: 'Medical Test Admin',
    email: 'medical.admin@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'admin',
    status: 'active',
  });
  patientA = await User.create({
    fullName: 'Medical Test Patient A',
    email: 'medical.patient.a@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'patient',
    status: 'active',
  });
  patientB = await User.create({
    fullName: 'Medical Test Patient B',
    email: 'medical.patient.b@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'patient',
    status: 'active',
  });
  doctor = await User.create({
    fullName: 'Medical Test Doctor',
    email: 'medical.doctor@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'doctor',
    status: 'active',
  });
  unassignedDoctor = await User.create({
    fullName: 'Medical Test Unassigned Doctor',
    email: 'medical.unassigned@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'doctor',
    status: 'active',
  });

  profileA = await PatientProfile.create({
    userId: patientA._id,
    patientNumber: 'MT000001',
    address: { line1: '123 Main St', city: 'Dhaka', postalCode: '1212' },
  });
  profileB = await PatientProfile.create({
    userId: patientB._id,
    patientNumber: 'MT000002',
    address: { line1: '456 Park Ave', city: 'Chittagong', postalCode: '4000' },
  });
  doctorProfile = await DoctorProfile.create({
    _id: new mongoose.Types.ObjectId(),
    userId: doctor._id,
    doctorCode: 'MEDICAL-DOC-1',
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 20,
    isActive: true,
  });
  otherDoctorProfile = await DoctorProfile.create({
    _id: new mongoose.Types.ObjectId(),
    userId: unassignedDoctor._id,
    doctorCode: 'MEDICAL-DOC-2',
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 20,
    isActive: true,
  });

  appointmentA = await makeAppointment(profileA._id, doctorProfile._id, 'BOOKED');
  appointmentB = await makeAppointment(profileB._id, doctorProfile._id, 'BOOKED');
  const count = await Appointment.countDocuments();
  console.log(`DEBUG: created ${count} appointments, A=${appointmentA._id}, B=${appointmentB._id}`);
});

function makeJpegBuffer(): Buffer {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
}

function makePngBuffer(): Buffer {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
}

function makePdfBuffer(): Buffer {
  return Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x35]);
}

function makeFakeJpegBuffer(): Buffer {
  // PDF bytes but .jpg extension
  return Buffer.from([0x25, 0x50, 0x44, 0x46]);
}

async function createIntakeViaService(auth: any, appointment: any) {
  return createOrUpdateMedicalIntake(authFor(auth), {
    appointmentId: String(appointment._id),
    chiefComplaint: 'Fever and headache',
    symptoms: 'High fever for 3 days with persistent headache',
    symptomDuration: '3 days',
    symptomSeverity: 'moderate',
    currentMedications: 'Paracetamol 500mg',
    allergies: 'None known',
    medicalHistory: 'No prior conditions',
    previousTreatment: 'None',
    additionalInformation: 'Patient feels tired',
  });
}

test('patient creates medical information for own appointment', async () => {
  const result = await createIntakeViaService(patientA, appointmentA);
  assert.equal(result.created, true);
  assert.equal(result.intake.appointmentId.toString(), String(appointmentA._id));
  assert.equal(result.intake.patientId.toString(), String(profileA._id));
  assert.equal(result.intake.chiefComplaint, 'Fever and headache');
  assert.equal(result.intake.status, 'draft');
});

test('patient cannot create medical information for another patient appointment', async () => {
  await assert.rejects(
    () => createOrUpdateMedicalIntake(authFor(patientB), {
      appointmentId: String(appointmentA._id),
      chiefComplaint: 'Test',
      symptoms: 'Test',
      symptomDuration: '1 day',
    } as any),
    (err: any) => err.statusCode === 404 || err.statusCode === 403,
  );
});

test('patient updates an allowed draft', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const result = await createOrUpdateMedicalIntake(authFor(patientA), {
    appointmentId: String(appointmentA._id),
    chiefComplaint: 'Updated complaint',
    symptoms: 'Updated symptoms',
    symptomDuration: '2 days',
  } as any);
  assert.equal(result.created, false);
  assert.equal(result.intake.chiefComplaint, 'Updated complaint');
});

test('submitted and reviewed intake records cannot be overwritten by create or update', async () => {
  for (const targetStatus of ['submitted', 'reviewed'] as const) {
    const created = await createIntakeViaService(patientA, appointmentA);
    await submitMedicalIntake(authFor(patientA), String(appointmentA._id));
    if (targetStatus === 'reviewed') {
      await reviewMedicalIntake(authFor(doctor), String(appointmentA._id), { status: 'reviewed', reviewNotes: 'Reviewed record' });
    }

    await assert.rejects(
      () => createOrUpdateMedicalIntake(authFor(patientA), {
        appointmentId: String(appointmentA._id),
        chiefComplaint: 'Overwrite attempt',
        symptoms: 'Changed symptoms',
        symptomDuration: '1 day',
      } as any),
      (error: any) => error.statusCode === 409,
    );
    await assert.rejects(
      () => updateMedicalIntake(authFor(patientA), String(appointmentA._id), {
        chiefComplaint: 'Overwrite attempt',
      }),
      (error: any) => error.statusCode === 409,
    );

    const unchanged = await MedicalIntake.findById(created.intake._id).lean();
    assert.equal(unchanged?.status, targetStatus);
    assert.equal(unchanged?.chiefComplaint, 'Fever and headache');
  }
});

test('patient cannot modify another patient medical information', async () => {
  await assert.rejects(
    () => createOrUpdateMedicalIntake(authFor(patientB), {
      appointmentId: String(appointmentA._id),
      chiefComplaint: 'Hack attempt',
      symptoms: 'Hack',
      symptomDuration: '1 day',
    } as any),
    (err: any) => err.statusCode === 404 || err.statusCode === 403,
  );
});

test('assigned doctor can read medical information', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const result = await getMedicalIntakeByAppointment(authFor(doctor), String(appointmentA._id));
  assert.ok(result.intake);
  assert.equal(result.intake.patientId.toString(), String(profileA._id));
});

test('unassigned doctor cannot read medical information', async () => {
  await assert.rejects(
    () => getMedicalIntakeByAppointment(authFor(unassignedDoctor), String(appointmentA._id)),
    (err: any) => err.statusCode === 403,
  );
});

test('receptionist cannot access private medical details', async () => {
  const receptionist = await User.create({
    fullName: 'Medical Test Receptionist',
    email: 'medical.receptionist@example.test',
    passwordHash: 'not-a-real-hash',
    role: 'receptionist',
    status: 'active',
  });
  await assert.rejects(
    () => getMedicalIntakeByAppointment(authFor(receptionist), String(appointmentA._id)),
    (err: any) => err.statusCode === 403,
  );
});

test('admin cannot access private medical details without explicit authorization', async () => {
  await assert.rejects(
    () => getMedicalIntakeByAppointment(authFor(admin), String(appointmentA._id)),
    (err: any) => err.statusCode === 403,
  );
});

test('patient submits draft medical information', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const submitted = await submitMedicalIntake(authFor(patientA), String(appointmentA._id));
  assert.equal(submitted.status, 'submitted');
  assert.ok(submitted.submittedAt);
});

test('patient cannot submit already-submitted intake', async () => {
  await createIntakeViaService(patientA, appointmentA);
  await submitMedicalIntake(authFor(patientA), String(appointmentA._id));
  await assert.rejects(
    () => submitMedicalIntake(authFor(patientA), String(appointmentA._id)),
    (err: any) => err.statusCode === 409,
  );
});

test('doctor cannot review non-submitted intake', async () => {
  await createIntakeViaService(patientB, appointmentB); // draft only
  await assert.rejects(
    () => reviewMedicalIntake(authFor(doctor), String(appointmentB._id), { status: 'reviewed', reviewNotes: '' }),
    (err: any) => err.statusCode === 409,
  );
});

test('valid JPG upload succeeds', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const file = new File([makeJpegBuffer() as unknown as BlobPart], 'test.jpg', { type: 'image/jpeg' });
  const result = await uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, makeJpegBuffer(), 'medical-image');
  assert.ok(result.id);
  assert.equal(result.originalName, 'test.jpg');
  assert.equal(result.mimeType, 'image/jpeg');
  assert.equal(result.category, 'medical-image');
});

test('valid PNG upload succeeds', async () => {
  await createIntakeViaService(patientB, appointmentB);
  const file = new File([makePngBuffer() as unknown as BlobPart], 'scan.png', { type: 'image/png' });
  const result = await uploadMedicalDocument(authFor(patientB), String(appointmentB._id), file, makePngBuffer(), 'x-ray');
  assert.ok(result.id);
  assert.equal(result.category, 'x-ray');
});

test('valid PDF upload succeeds', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const file = new File([makePdfBuffer() as unknown as BlobPart], 'report.pdf', { type: 'application/pdf' });
  const result = await uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, makePdfBuffer(), 'blood-test');
  assert.ok(result.id);
  assert.equal(result.category, 'blood-test');
});

test('invalid MIME type is rejected', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const file = new File([Buffer.from([0x4d, 0x5a]) as unknown as BlobPart], 'malware.exe', { type: 'application/x-executable' });
  await assert.rejects(
    () => uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, Buffer.from([0x4d, 0x5a]), 'other-report'),
    (err: any) => err.statusCode === 422,
  );
});

test('mismatched file signature is rejected', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const file = new File([makeFakeJpegBuffer() as unknown as BlobPart], 'fake.jpg', { type: 'image/jpeg' });
  await assert.rejects(
    () => uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, makeFakeJpegBuffer(), 'other-report'),
    (err: any) => err.statusCode === 422,
  );
});

test('oversized file is rejected', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const bigBuffer = Buffer.alloc(6 * 1024 * 1024); // 6MB > 5MB limit
  const file = new File([bigBuffer as unknown as BlobPart], 'big.jpg', { type: 'image/jpeg' });
  await assert.rejects(
    () => uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, bigBuffer, 'medical-image'),
    (err: any) => err.statusCode === 422,
  );
});

test('upload count limit is enforced', async () => {
  await createIntakeViaService(patientB, appointmentB);
  for (let i = 0; i < 3; i += 1) {
    const file = new File([makeJpegBuffer() as unknown as BlobPart], `doc${i}.jpg`, { type: 'image/jpeg' });
    await uploadMedicalDocument(authFor(patientB), String(appointmentB._id), file, makeJpegBuffer(), 'medical-image');
  }
  const file = new File([makeJpegBuffer() as unknown as BlobPart], 'extra.jpg', { type: 'image/jpeg' });
  await assert.rejects(
    () => uploadMedicalDocument(authFor(patientB), String(appointmentB._id), file, makeJpegBuffer(), 'medical-image'),
    (err: any) => err.statusCode === 422,
  );
});

test('concurrent uploads cannot bypass the per-appointment document limit', async () => {
  await createIntakeViaService(patientB, appointmentB);
  const uploads = await Promise.allSettled(Array.from({ length: 5 }, (_, index) => {
    const bytes = makeJpegBuffer();
    const file = new File([bytes as unknown as BlobPart], `parallel-${index}.jpg`, { type: 'image/jpeg' });
    return uploadMedicalDocument(authFor(patientB), String(appointmentB._id), file, bytes, 'medical-image');
  }));
  assert.equal(uploads.filter((result) => result.status === 'fulfilled').length, 3);
  assert.equal(await MedicalDocument.countDocuments({ appointmentId: appointmentB._id }), 3);
});

test('document metadata persists and is retrievable', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const file = new File([makePdfBuffer() as unknown as BlobPart], 'lab.pdf', { type: 'application/pdf' });
  const uploaded = await uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, makePdfBuffer(), 'blood-test');

  const intake = await getMedicalIntakeByAppointment(authFor(patientA), String(appointmentA._id));
  const doc = intake.documents.find((d) => d.id === uploaded.id);
  assert.ok(doc);
  assert.equal(doc.originalName, 'lab.pdf');
  assert.equal(doc.mimeType, 'application/pdf');
  assert.equal(doc.category, 'blood-test');
  assert.ok(doc.size > 0);
  assert.equal('storageName' in doc, false);
  assert.equal('filePath' in doc, false);
  assert.equal('storageName' in uploaded, false);
  assert.equal('filePath' in uploaded, false);
});

test('patient can download own document', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const file = new File([makePdfBuffer() as unknown as BlobPart], 'download.pdf', { type: 'application/pdf' });
  const uploaded = await uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, makePdfBuffer(), 'prescription');

  const { buffer, document } = await downloadMedicalDocument(authFor(patientA), uploaded.id);
  assert.ok(buffer.length > 0);
  assert.equal(document.originalName, 'download.pdf');
  assert.equal('storageName' in document, false);
  assert.equal('filePath' in document, false);
});

test('unauthorized patient cannot download another patient document', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const file = new File([makePdfBuffer() as unknown as BlobPart], 'private.pdf', { type: 'application/pdf' });
  const uploaded = await uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, makePdfBuffer(), 'prescription');

  await assert.rejects(
    () => downloadMedicalDocument(authFor(patientB), uploaded.id),
    (err: any) => err.statusCode === 404,
  );
});

test('cross-appointment document access is prevented via intake query', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const file = new File([makePdfBuffer() as unknown as BlobPart], 'cross.pdf', { type: 'application/pdf' });
  await uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, makePdfBuffer(), 'other-report');

  // Patient B should not see appointment A's documents
  const intakeB = await getMedicalIntakeByAppointment(authFor(patientB), String(appointmentB._id));
  assert.equal(intakeB.documents.length, 0);

  // Patient A should not see appointment B's documents (none exist anyway, but the query is scoped)
  const intakeA = await getMedicalIntakeByAppointment(authFor(patientA), String(appointmentA._id));
  assert.equal(intakeA.documents.length, 1);
  assert.equal(intakeA.documents[0].originalName, 'cross.pdf');
});

test('safe file names prevent path traversal', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const file = new File([makeJpegBuffer() as unknown as BlobPart], '../../../etc/passwd.jpg', { type: 'image/jpeg' });
  const result = await uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, makeJpegBuffer(), 'medical-image');
  assert.ok(result.id);
  // Storage name should be UUID-based, not the original name
  assert.ok(result.id);
  const doc = await MedicalDocument.findById(result.id).lean();
  assert.ok(doc);
  assert.ok(!doc.storageName.includes('..'));
  assert.ok(!doc.storageName.includes('/'));
});

test('patient can remove own document', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const file = new File([makeJpegBuffer() as unknown as BlobPart], 'removable.jpg', { type: 'image/jpeg' });
  const uploaded = await uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, makeJpegBuffer(), 'medical-image');

  await removeMedicalDocument(authFor(patientA), uploaded.id);

  const intake = await getMedicalIntakeByAppointment(authFor(patientA), String(appointmentA._id));
  assert.equal(intake.documents.length, 0);
});

test('audit events are recorded for intake creation', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const logs = await AuditLog.find({ action: 'medical.intake.created' }).lean();
  assert.ok(logs.length > 0);
  assert.equal(logs[0].resourceType, 'medical-intake');
});

test('audit events are recorded for document upload', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const file = new File([makeJpegBuffer() as unknown as BlobPart], 'audit.jpg', { type: 'image/jpeg' });
  await uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, makeJpegBuffer(), 'medical-image');

  const logs = await AuditLog.find({ action: 'medical.document.uploaded' }).lean();
  assert.ok(logs.length > 0);
  assert.equal(logs[0].resourceType, 'medical-document');
});

test('multiple document uploads for same appointment', async () => {
  await createIntakeViaService(patientB, appointmentB);
  const file1 = new File([makeJpegBuffer() as unknown as BlobPart], 'img1.jpg', { type: 'image/jpeg' });
  const file2 = new File([makePngBuffer() as unknown as BlobPart], 'img2.png', { type: 'image/png' });
  await uploadMedicalDocument(authFor(patientB), String(appointmentB._id), file1, makeJpegBuffer(), 'medical-image');
  await uploadMedicalDocument(authFor(patientB), String(appointmentB._id), file2, makePngBuffer(), 'x-ray');

  const intake = await getMedicalIntakeByAppointment(authFor(patientB), String(appointmentB._id));
  assert.equal(intake.documents.length, 2);
});

test('route handler: POST create medical intake', async () => {
  const req = new Request(`http://localhost:3000/api/v1/medical-intake`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${tokenFor(patientA)}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      appointmentId: String(appointmentA._id),
      chiefComplaint: 'Route test complaint',
      symptoms: 'Route test symptoms',
      symptomDuration: '1 day',
    }),
  });
  const res = await createIntake(req, { params: {} });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.success, true);
});

test('route handler: GET medical intake by appointment', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const req = new Request(`http://localhost:3000/api/v1/medical-intake/${appointmentA._id}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${tokenFor(doctor)}` },
  });
  const res = await getIntake(req, { params: { appointmentId: String(appointmentA._id) } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.ok(body.data.intake);
});

test('route handler: unassigned doctor GET returns 403', async () => {
  const req = new Request(`http://localhost:3000/api/v1/medical-intake/${appointmentA._id}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${tokenFor(unassignedDoctor)}` },
  });
  const res = await getIntake(req, { params: { appointmentId: String(appointmentA._id) } });
  assert.equal(res.status, 403);
});

test('route handler: POST submit intake', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const req = new Request(`http://localhost:3000/api/v1/medical-intake/${appointmentA._id}/submit`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokenFor(patientA)}` },
  });
  const res = await submitIntake(req, { params: { appointmentId: String(appointmentA._id) } });
  assert.equal(res.status, 200);
});

test('route handler: POST upload document', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const formData = new FormData();
  formData.append('file', new File([makePdfBuffer() as unknown as BlobPart], 'route-test.pdf', { type: 'application/pdf' }));
  formData.append('category', 'blood-test');
  const req = new Request(`http://localhost:3000/api/v1/medical-intake/${appointmentA._id}/documents`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokenFor(patientA)}` },
    body: formData,
  });
  const res = await uploadDocument(req, { params: { appointmentId: String(appointmentA._id) } });
  assert.equal(res.status, 201);
});

test('route handler: DELETE document', async () => {
  await createIntakeViaService(patientA, appointmentA);
  const file = new File([makeJpegBuffer() as unknown as BlobPart], 'delete-me.jpg', { type: 'image/jpeg' });
  const uploaded = await uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, makeJpegBuffer(), 'medical-image');

  const req = new Request(`http://localhost:3000/api/v1/medical-intake/documents/${uploaded.id}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${tokenFor(patientA)}` },
  });
  const res = await deleteDocument(req, { params: { documentId: uploaded.id } });
  assert.equal(res.status, 200);
});

test('assigned doctor reviews submitted intake', async () => {
  await createIntakeViaService(patientA, appointmentA);
  await submitMedicalIntake(authFor(patientA), String(appointmentA._id));
  const reviewed = await reviewMedicalIntake(authFor(doctor), String(appointmentA._id), { status: 'reviewed', reviewNotes: 'Looks good' });
  assert.equal(reviewed.status, 'reviewed');
  assert.equal(reviewed.reviewedBy.toString(), String(doctorProfile._id));
  assert.equal(reviewed.reviewNotes, 'Looks good');
});

test('medical audit metadata excludes review notes and uploaded filenames', async () => {
  const clinicalText = 'SENSITIVE_CLINICAL_TEXT_SENTINEL';
  await createOrUpdateMedicalIntake(authFor(patientA), {
    appointmentId: String(appointmentA._id),
    chiefComplaint: clinicalText,
    symptoms: clinicalText,
    symptomDuration: '1 day',
  } as any);
  const createLog: any = await AuditLog.findOne({ action: 'medical.intake.created' }).lean();
  assert.ok(createLog);
  assert.equal(JSON.stringify(createLog).includes(clinicalText), false);

  await submitMedicalIntake(authFor(patientA), String(appointmentA._id));
  const reviewNote = 'SENSITIVE_REVIEW_NOTE_SENTINEL';
  await reviewMedicalIntake(authFor(doctor), String(appointmentA._id), { status: 'reviewed', reviewNotes: reviewNote });

  const reviewLog: any = await AuditLog.findOne({ action: 'medical.intake.reviewed' }).lean();
  assert.ok(reviewLog);
  assert.equal(reviewLog.summary.appointmentId, String(appointmentA._id));
  assert.equal(JSON.stringify(reviewLog).includes(clinicalText), false);
  assert.equal(JSON.stringify(reviewLog).includes(reviewNote), false);

  const fileName = 'SENSITIVE_FILENAME_SENTINEL.jpg';
  const bytes = makeJpegBuffer();
  const file = new File([bytes as unknown as BlobPart], fileName, { type: 'image/jpeg' });
  await uploadMedicalDocument(authFor(patientA), String(appointmentA._id), file, bytes, 'medical-image');
  const uploadLog: any = await AuditLog.findOne({ action: 'medical.document.uploaded' }).lean();
  assert.ok(uploadLog);
  assert.equal(JSON.stringify(uploadLog).includes(fileName), false);
});

test('patient cannot read doctor review notes via getMedicalIntakeByAppointment', async () => {
  await createIntakeViaService(patientA, appointmentA);
  await submitMedicalIntake(authFor(patientA), String(appointmentA._id));
  await reviewMedicalIntake(authFor(doctor), String(appointmentA._id), { status: 'reviewed', reviewNotes: 'Doctor-only note' });

  const patientView = await getMedicalIntakeByAppointment(authFor(patientA), String(appointmentA._id));
  assert.equal(patientView.intake.status, 'reviewed');
  assert.equal(patientView.intake.reviewNotes, undefined, 'reviewNotes must be stripped for patients');
  assert.equal(patientView.intake.reviewedBy, undefined, 'reviewedBy must be stripped for patients');
  assert.equal(patientView.intake.reviewedAt, undefined, 'reviewedAt must be stripped for patients');

  const doctorView = await getMedicalIntakeByAppointment(authFor(doctor), String(appointmentA._id));
  assert.equal(doctorView.intake.status, 'reviewed');
  assert.equal(doctorView.intake.reviewNotes, 'Doctor-only note');
  assert.equal(doctorView.intake.reviewedBy.toString(), String(doctorProfile._id));
  assert.ok(doctorView.intake.reviewedAt);
});
