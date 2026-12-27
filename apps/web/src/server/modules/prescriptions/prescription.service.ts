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
    status: 'DRAFT',
  });
  await AuditLog.create({ actorUserId: auth.userId, action: 'prescription.created', resourceType: 'prescription', resourceId: String(created._id), summary: { appointmentId: String(appointment._id) }, requestId });
  return { prescription: created.toObject() };
}

export async function listPrescriptions(auth: AuthContext, page: number, limit: number) {
  const filter: Record<string, unknown> = {};
  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
    if (!profile) return { items: [], pagination: { page, limit, total: 0, pages: 0 } };
    filter.patientId = profile._id;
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
    if (!profile || String(p.patientId) !== String(profile._id)) throw notFound();
  } else if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(p.doctorId) !== String(profile._id)) throw notFound();
  } else if (auth.role !== 'admin') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  }
  return { prescription: p };
}

export async function updatePrescription(auth: AuthContext, id: string, input: UpdatePrescriptionInput, requestId?: string) {
  if (auth.role !== 'doctor' && auth.role !== 'admin') throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  const p: any = await Prescription.findById(id).lean();
  if (!p) throw notFound();
  if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(p.doctorId) !== String(profile._id)) throw notFound();
  }
  const set: Record<string, unknown> = {};
  if (input.notes !== undefined) set.notes = input.notes;
  if (input.items !== undefined) set.items = input.items;
  if (input.status !== undefined) set.status = input.status;
  const updated = await Prescription.findByIdAndUpdate(id, { $set: set }, { new: true }).lean();
  await AuditLog.create({ actorUserId: auth.userId, action: 'prescription.updated', resourceType: 'prescription', resourceId: id, summary: { fields: Object.keys(set) }, requestId });
  return { prescription: updated };
}
