import mongoose from 'mongoose';
import { AppError } from '../../errors/app-error';
import { AuditLog } from '../audit/audit-log.model';
import { Appointment } from '../appointments/appointment.model';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import { PatientProfile } from '../patients/patient-profile.model';
import { User } from '../users/user.model';
import { Prescription } from './prescription.model';
import type { AuthContext } from '../../auth/authenticate';
import type { CreatePrescriptionInput, UpdatePrescriptionInput } from './prescription.validation';

function notFound() { return new AppError(404, 'NOT_FOUND', 'The prescription was not found.'); }

export async function createPrescription(auth: AuthContext, input: CreatePrescriptionInput, requestId?: string) {
  if (auth.role !== 'doctor') throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
  if (!profile) throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  const appointment: any = await Appointment.findById(input.appointmentId).lean();
  if (!appointment) throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');
  if (String(appointment.doctorId) !== String(profile._id)) throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  // duplicate check
  const existing = await Prescription.findOne({ appointmentId: appointment._id }).lean();
  if (existing) throw new AppError(409, 'DUPLICATE_RESOURCE', 'A prescription already exists for this appointment.');

  const created = await Prescription.create({
    appointmentId: appointment._id,
    doctorId: profile._id,
    patientId: appointment.patientId,
    notes: input.notes,
    items: input.items,
    tests: input.tests,
    lifestyleAdvice: input.lifestyleAdvice,
    additionalInstructions: input.additionalInstructions,
    status: 'DRAFT',
  });
  await AuditLog.create({ actorUserId: auth.userId, action: 'prescription.created', resourceType: 'prescription', resourceId: String(created._id), summary: { appointmentId: String(appointment._id), itemCount: created.items.length }, requestId });
  return { prescription: created.toObject() };
}

export async function listPrescriptions(auth: AuthContext, page: number, limit: number) {
  const filter: Record<string, unknown> = {};
  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
    if (!profile) return { items: [], pagination: { page, limit, total: 0, pages: 0 } };
    filter.patientId = profile._id;
    // Patients only ever see issued (FINALIZED) prescriptions — a draft under
    // review by the doctor is not part of their record yet.
    filter.status = 'FINALIZED';
  } else if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile) return { items: [], pagination: { page, limit, total: 0, pages: 0 } };
    filter.doctorId = profile._id;
  } else if (auth.role !== 'admin') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  }
  const [docs, total] = await Promise.all([
    Prescription.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('patientId', 'patientNumber userId')
      .populate('doctorId', 'doctorCode userId')
      .lean(),
    Prescription.countDocuments(filter),
  ]);
  // Additive safe shaping: linked names for staff/doctor views; the raw
  // patient/doctor ObjectIds stay available for existing clients.
  const items = await Promise.all(docs.map(async (doc: any) => {
    const patient = doc.patientId && typeof doc.patientId === 'object' ? doc.patientId : null;
    const doctor = doc.doctorId && typeof doc.doctorId === 'object' ? doc.doctorId : null;
    const patientUser = patient?.userId ? await User.findById(patient.userId).select('fullName').lean() : null;
    const doctorUser = doctor?.userId ? await User.findById(doctor.userId).select('fullName').lean() : null;
    return {
      ...doc,
      patient: patient
        ? { id: String(patient._id), patientNumber: patient.patientNumber, fullName: patientUser?.fullName ?? null }
        : null,
      doctor: doctor
        ? { id: String(doctor._id), doctorCode: doctor.doctorCode, fullName: doctorUser?.fullName ?? null }
        : null,
    };
  }));
  return { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
}

export async function getPrescription(auth: AuthContext, id: string) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  const p: any = await Prescription.findById(id).lean();
  if (!p) throw notFound();
  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
    // A draft is invisible to the patient: 404 keeps it indistinguishable
    // from "no prescription yet".
    if (!profile || String(p.patientId) !== String(profile._id) || p.status !== 'FINALIZED') throw notFound();
  } else if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(p.doctorId) !== String(profile._id)) throw notFound();
  } else if (auth.role !== 'admin') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  }
  return { prescription: p };
}

/**
 * Update (and finalize) a draft prescription — assigned doctor only.
 *
 * - Only the assigned doctor may edit: patients and staff cannot touch it.
 * - A FINALIZED prescription is immutable, so issued history is preserved.
 * - Finalizing writes its own audit action alongside the field-level audit.
 */
export async function updatePrescription(auth: AuthContext, id: string, input: UpdatePrescriptionInput, requestId?: string) {
  if (auth.role !== 'doctor') throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  if (!mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  const p: any = await Prescription.findById(id).lean();
  if (!p) throw notFound();
  const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
  if (!profile || String(p.doctorId) !== String(profile._id)) throw notFound();

  if (p.status === 'FINALIZED') {
    throw new AppError(409, 'PRESCRIPTION_FINALIZED', 'This prescription has been finalized and can no longer be changed.');
  }

  const set: Record<string, unknown> = {};
  if (input.notes !== undefined) set.notes = input.notes;
  if (input.items !== undefined) set.items = input.items;
  if (input.tests !== undefined) set.tests = input.tests;
  if (input.lifestyleAdvice !== undefined) set.lifestyleAdvice = input.lifestyleAdvice;
  if (input.additionalInstructions !== undefined) set.additionalInstructions = input.additionalInstructions;
  if (input.status !== undefined) set.status = input.status;
  if (Object.keys(set).length === 0) return { prescription: p };

  const updated = await Prescription.findOneAndUpdate(
    { _id: id, doctorId: profile._id, status: 'DRAFT' },
    { $set: set },
    { new: true },
  ).lean();
  if (!updated) {
    const current = await Prescription.findById(id).select('status doctorId').lean() as any;
    if (!current || String(current.doctorId) !== String(profile._id)) throw notFound();
    throw new AppError(409, 'PRESCRIPTION_CHANGED', 'This prescription is no longer a draft. Refresh and retry your changes.');
  }

  await AuditLog.create({ actorUserId: auth.userId, action: 'prescription.updated', resourceType: 'prescription', resourceId: id, summary: { fields: Object.keys(set) }, requestId });
  if (input.status === 'FINALIZED' && p.status !== 'FINALIZED') {
    await AuditLog.create({ actorUserId: auth.userId, action: 'prescription.finalized', resourceType: 'prescription', resourceId: id, summary: { appointmentId: String(p.appointmentId), itemCount: p.items.length }, requestId });
  }
  return { prescription: updated };
}

/**
 * Prescription composite for the Appointment Details workspace (Prompt 34F).
 *
 * Returns this appointment's prescription plus the patient's prescription
 * history, shaped for the caller's role:
 * - the owning patient sees only FINALIZED prescriptions (current + history);
 * - the assigned doctor sees their own drafts and issued prescriptions;
 * - admin may read (matching `getPrescription`); receptionist may not.
 */
export async function getAppointmentPrescription(auth: AuthContext, appointmentId: string) {
  if (!mongoose.isValidObjectId(appointmentId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  }
  const appointment: any = await Appointment.findById(appointmentId)
    .populate('slotId', 'startsAt endsAt')
    .lean();
  if (!appointment) throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');

  let callerDoctorProfile: any = null;
  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(appointment.patientId) !== String(profile._id)) {
      throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');
    }
  } else if (auth.role === 'doctor') {
    callerDoctorProfile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!callerDoctorProfile || String(appointment.doctorId) !== String(callerDoctorProfile._id)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this appointment.');
    }
  } else if (auth.role === 'admin') {
    // Admin keeps the read access `getPrescription` already grants.
  } else {
    throw new AppError(403, 'FORBIDDEN', 'Prescriptions are not available to this role.');
  }

  const current = await Prescription.findOne({ appointmentId: appointment._id }).lean() as any;
  const patientCanSeeCurrent = auth.role === 'patient' && current?.status === 'FINALIZED';

  // History: other prescriptions for this patient. The doctor only ever sees
  // the ones they issued themselves; the patient sees their finalized ones.
  const historyFilter: Record<string, unknown> = {
    patientId: appointment.patientId,
    appointmentId: { $ne: appointment._id },
  };
  if (auth.role === 'patient') historyFilter.status = 'FINALIZED';
  if (auth.role === 'doctor') historyFilter.doctorId = callerDoctorProfile._id;

  const history = await Prescription.find(historyFilter)
    .sort({ createdAt: -1 })
    .limit(20)
    .lean();

  // Attach the appointment dates so history rows can say which visit they were for.
  const historyAppointmentIds = history.map((item: any) => item.appointmentId);
  const historyAppointments = historyAppointmentIds.length
    ? await Appointment.find({ _id: { $in: historyAppointmentIds } })
      .select('appointmentDate status serialNumber')
      .lean()
    : [];
  const dateById = new Map(historyAppointments.map((item: any) => [String(item._id), item]));
  const shapedHistory = history.map((item: any) => {
    const source = dateById.get(String(item.appointmentId)) as any;
    return {
      ...item,
      appointment: source
        ? { id: String(item.appointmentId), appointmentDate: source.appointmentDate, status: source.status, serialNumber: source.serialNumber }
        : null,
    };
  });

  const isAssignedDoctor = Boolean(callerDoctorProfile);
  return {
    prescription: auth.role === 'patient' ? (patientCanSeeCurrent ? current : null) : (current ?? null),
    history: shapedHistory,
    permissions: {
      canCreate: isAssignedDoctor && !current,
      canEdit: isAssignedDoctor && current?.status === 'DRAFT',
      canFinalize: isAssignedDoctor && current?.status === 'DRAFT',
      canPrint: auth.role === 'patient' ? Boolean(current?.status === 'FINALIZED') : Boolean(current),
    },
  };
}
