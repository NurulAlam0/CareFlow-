import mongoose from 'mongoose';
import { AppError } from '../../errors/app-error';
import type { AuthContext } from '../../auth/authenticate';
import { AuditLog } from '../audit/audit-log.model';
import { Appointment } from '../appointments/appointment.model';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import { PatientProfile } from '../patients/patient-profile.model';
import { ConsultationRecord } from './consultation-record.model';
import type { CreateConsultationRecordInput, UpdateConsultationRecordInput } from './consultation-record.validation';

/**
 * Consultation history for the Appointment Details workspace (Prompt 34G).
 *
 * Rules enforced here, never on the client:
 * - only the assigned doctor may create or update a consultation record;
 * - a record is unique per appointment and, once FINALIZED, immutable, so
 *   issued history is preserved;
 * - patients only ever receive the doctor-approved `patientSummary` and
 *   `patientInstructions` of FINALIZED records — private notes, clinical
 *   observations, assessment and treatment plan are never serialized for a
 *   patient under any code path;
 * - the appointment is marked COMPLETED only through the doctor's explicit
 *   `markCompleted` action, never automatically from time or browser state;
 * - every meaningful change writes an audit event.
 */

/** Fields a patient may never receive, whatever their role resolution is. */
const PATIENT_VISIBLE_FIELDS = [
  'consultationAt',
  'patientSummary',
  'patientInstructions',
  'status',
  'completedAt',
  'createdAt',
  'updatedAt',
] as const;

function invalidId(): AppError {
  return new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
}

function notFound(): AppError {
  return new AppError(404, 'NOT_FOUND', 'The consultation record was not found.');
}

/**
 * Patient-safe projection: ONLY the approved fields are copied, so private
 * doctor material can never leak through an accidental spread.
 */
function shapeForPatient(doc: any, appointment: any = null) {
  const visible: Record<string, unknown> = { id: String(doc._id), appointmentId: String(doc.appointmentId) };
  for (const field of PATIENT_VISIBLE_FIELDS) visible[field] = doc[field] ?? null;
  if (appointment) {
    visible.appointment = {
      id: String(appointment._id),
      appointmentDate: appointment.appointmentDate,
      status: appointment.status,
      serialNumber: appointment.serialNumber,
    };
  }
  return visible;
}

function shapeForStaff(doc: any, appointment: any = null) {
  return {
    id: String(doc._id),
    appointmentId: String(doc.appointmentId),
    doctorId: String(doc.doctorId),
    patientId: String(doc.patientId),
    consultationAt: new Date(doc.consultationAt).toISOString(),
    notes: doc.notes ?? null,
    clinicalObservations: doc.clinicalObservations ?? null,
    assessment: doc.assessment ?? null,
    treatmentPlan: doc.treatmentPlan ?? null,
    patientSummary: doc.patientSummary ?? null,
    patientInstructions: doc.patientInstructions ?? null,
    status: doc.status,
    completedAt: doc.completedAt ? new Date(doc.completedAt).toISOString() : null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    appointment: appointment
      ? {
        id: String(appointment._id),
        appointmentDate: appointment.appointmentDate,
        status: appointment.status,
        serialNumber: appointment.serialNumber,
      }
      : null,
  };
}

function shape(doc: any, role: string, appointment: any = null) {
  return role === 'patient' ? shapeForPatient(doc, appointment) : shapeForStaff(doc, appointment);
}

/**
 * Load the appointment and verify the caller may read its consultation data:
 * the owning patient (404 when not theirs), the assigned doctor (403), admin
 * read-only; every other role is denied — consultation notes are private
 * medical details.
 */
async function loadAppointmentForRead(auth: AuthContext, appointmentId: string): Promise<any> {
  if (!mongoose.isValidObjectId(appointmentId)) throw invalidId();
  const appointment = await Appointment.findById(appointmentId).lean();
  if (!appointment) throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');

  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(appointment.patientId) !== String(profile._id)) {
      throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');
    }
  } else if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(appointment.doctorId) !== String(profile._id)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this appointment.');
    }
  } else if (auth.role !== 'admin') {
    throw new AppError(403, 'FORBIDDEN', 'Consultation records are not available to this role.');
  }
  return appointment;
}

async function resolveAssignedDoctor(auth: AuthContext, appointment: any) {
  const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
  if (!profile || String(appointment.doctorId) !== String(profile._id)) {
    throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this appointment.');
  }
  return profile;
}

/**
 * GET /api/v1/appointments/:id/consultation — the record for this
 * appointment plus the patient's consultation history, shaped for the
 * caller's role (patients receive approved fields only).
 */
export async function getAppointmentConsultation(auth: AuthContext, appointmentId: string) {
  const appointment = await loadAppointmentForRead(auth, appointmentId);

  const record = await ConsultationRecord.findOne({ appointmentId: appointment._id }).lean() as any;

  const historyFilter: Record<string, unknown> = {
    patientId: appointment.patientId,
    appointmentId: { $ne: appointment._id },
  };
  if (auth.role === 'patient') historyFilter.status = 'FINALIZED';
  if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile) throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this appointment.');
    historyFilter.doctorId = profile._id;
  }

  const historyDocs = await ConsultationRecord.find(historyFilter)
    .sort({ consultationAt: -1 })
    .limit(20)
    .lean();

  const appointmentIds = historyDocs.map((item: any) => item.appointmentId);
  const historyAppointments = appointmentIds.length
    ? await Appointment.find({ _id: { $in: appointmentIds } })
      .select('appointmentDate status serialNumber')
      .lean()
    : [];
  const appointmentById = new Map(historyAppointments.map((item: any) => [String(item._id), item]));

  const history = historyDocs.map((item: any) =>
    shape(item, auth.role, appointmentById.get(String(item.appointmentId)) ?? null));

  const isAssignedDoctor = auth.role === 'doctor';
  // Patients only ever see FINALIZED records; a draft reads as "none yet".
  const visibleRecord = auth.role === 'patient'
    ? (record && record.status === 'FINALIZED' ? shape(record, auth.role, appointment) : null)
    : (record ? shape(record, auth.role, appointment) : null);

  return {
    record: visibleRecord,
    history,
    permissions: {
      canCreate: isAssignedDoctor && !record,
      canEdit: isAssignedDoctor && record?.status === 'DRAFT',
      canFinalize: isAssignedDoctor && record?.status === 'DRAFT',
      canMarkCompleted: isAssignedDoctor && record?.status === 'FINALIZED' && !record?.completedAt,
      canViewPrivate: auth.role === 'doctor' || auth.role === 'admin',
    },
  };
}

/** POST /api/v1/appointments/:id/consultation — assigned doctor only. */
export async function createConsultationRecord(
  auth: AuthContext,
  appointmentId: string,
  input: CreateConsultationRecordInput,
  requestId?: string,
) {
  if (auth.role !== 'doctor') throw new AppError(403, 'FORBIDDEN', 'Only the assigned doctor can record a consultation.');
  const appointment = await loadAppointmentForRead(auth, appointmentId);
  const profile = await resolveAssignedDoctor(auth, appointment);

  const existing = await ConsultationRecord.findOne({ appointmentId: appointment._id }).lean();
  if (existing) throw new AppError(409, 'DUPLICATE_RESOURCE', 'A consultation record already exists for this appointment.');

  const created = await ConsultationRecord.create({
    appointmentId: appointment._id,
    doctorId: profile._id,
    patientId: appointment.patientId,
    consultationAt: input.consultationAt,
    notes: input.notes,
    clinicalObservations: input.clinicalObservations,
    assessment: input.assessment,
    treatmentPlan: input.treatmentPlan,
    patientSummary: input.patientSummary,
    patientInstructions: input.patientInstructions,
    status: 'DRAFT',
  });

  await AuditLog.create({
    actorUserId: auth.userId,
    action: 'consultation.created',
    resourceType: 'consultation-record',
    resourceId: String(created._id),
    summary: { appointmentId: String(appointment._id), consultationAt: created.consultationAt },
    requestId,
  });

  return { record: shape(created, auth.role, appointment) };
}

/**
 * PATCH /api/v1/appointments/:id/consultation — edit/finalize/complete the
 * record. Safe lifecycle policy:
 * - assigned doctor only;
 * - FINALIZED records are immutable (409) so history is preserved;
 * - `markCompleted` requires a FINALIZED record and is the ONLY path that
 *   marks the appointment COMPLETED (explicit, audited, atomic).
 */
export async function updateConsultationRecord(
  auth: AuthContext,
  appointmentId: string,
  input: UpdateConsultationRecordInput,
  requestId?: string,
) {
  if (auth.role !== 'doctor') throw new AppError(403, 'FORBIDDEN', 'Only the assigned doctor can update a consultation record.');
  const appointment = await loadAppointmentForRead(auth, appointmentId);
  await resolveAssignedDoctor(auth, appointment);

  const record = await ConsultationRecord.findOne({ appointmentId: appointment._id }).lean() as any;
  if (!record) throw notFound();

  // Safe lifecycle: a FINALIZED record accepts no content edits at all — the
  // only permitted operation on it is the explicit completion action.
  const contentKeys = [
    'consultationAt', 'notes', 'clinicalObservations', 'assessment',
    'treatmentPlan', 'patientSummary', 'patientInstructions', 'status',
  ] as const;
  const touchesContent = contentKeys.some((key) => input[key] !== undefined);
  if (record.status === 'FINALIZED' && touchesContent) {
    throw new AppError(409, 'CONSULTATION_FINALIZED', 'This consultation record has been finalized and can no longer be changed.');
  }
  const effectiveStatus = input.status ?? record.status;
  if (input.markCompleted && effectiveStatus !== 'FINALIZED') {
    throw new AppError(409, 'CONSULTATION_NOT_FINALIZED', 'Finalize the consultation record before marking the consultation completed.');
  }

  const set: Record<string, unknown> = {};
  if (input.consultationAt !== undefined) set.consultationAt = input.consultationAt;
  if (input.notes !== undefined) set.notes = input.notes;
  if (input.clinicalObservations !== undefined) set.clinicalObservations = input.clinicalObservations;
  if (input.assessment !== undefined) set.assessment = input.assessment;
  if (input.treatmentPlan !== undefined) set.treatmentPlan = input.treatmentPlan;
  if (input.patientSummary !== undefined) set.patientSummary = input.patientSummary;
  if (input.patientInstructions !== undefined) set.patientInstructions = input.patientInstructions;
  if (input.status !== undefined) set.status = input.status;

  const updated = Object.keys(set).length > 0
    ? await ConsultationRecord.findOneAndUpdate(
      { _id: record._id, status: record.status },
      { $set: set },
      { new: true },
    ).lean()
    : record;
  if (!updated) throw new AppError(409, 'CONSULTATION_CONFLICT', 'The record changed while saving. Please refresh.');

  if (Object.keys(set).length > 0) {
    await AuditLog.create({
      actorUserId: auth.userId,
      action: 'consultation.updated',
      resourceType: 'consultation-record',
      resourceId: String(record._id),
      summary: { appointmentId: String(appointment._id), fields: Object.keys(set) },
      requestId,
    });
  }
  if (input.status === 'FINALIZED' && record.status !== 'FINALIZED') {
    await AuditLog.create({
      actorUserId: auth.userId,
      action: 'consultation.finalized',
      resourceType: 'consultation-record',
      resourceId: String(record._id),
      summary: { appointmentId: String(appointment._id) },
      requestId,
    });
  }

  let finalDoc: any = updated;

  // Explicit completion: only ever doctor-initiated through `markCompleted`.
  if (input.markCompleted && !record.completedAt) {
    const completedAt = new Date();
    finalDoc = await ConsultationRecord.findOneAndUpdate(
      { _id: record._id, completedAt: null },
      { $set: { completedAt } },
      { new: true },
    ).lean() ?? finalDoc;

    // The appointment itself moves to COMPLETED only from a live booking —
    // never from meeting time or browser activity.
    const transitioned = await Appointment.findOneAndUpdate(
      { _id: appointment._id, status: { $in: ['BOOKED', 'CONFIRMED'] } },
      { $set: { status: 'COMPLETED' } },
      { new: true },
    ).lean();

    await AuditLog.create({
      actorUserId: auth.userId,
      action: 'consultation.completed',
      resourceType: 'consultation-record',
      resourceId: String(record._id),
      summary: {
        appointmentId: String(appointment._id),
        appointmentStatus: transitioned ? 'COMPLETED' : appointment.status,
      },
      requestId,
    });
  }

  return { record: shape(finalDoc, auth.role, appointment) };
}
