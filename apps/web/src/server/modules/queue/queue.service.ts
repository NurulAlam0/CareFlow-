import mongoose from 'mongoose';
import { AppError } from '../../errors/app-error';
import { AuditLog } from '../audit/audit-log.model';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import { PatientProfile } from '../patients/patient-profile.model';
import { User } from '../users/user.model';
import { Appointment } from '../appointments/appointment.model';
import { QUEUE_STATUSES } from '../appointments/appointment.model';
import type { AuthContext } from '../../auth/authenticate';

const VALID_TRANSITIONS: Record<string, string[]> = {
  NOT_CHECKED_IN: ['WAITING', 'NO_SHOW'],
  WAITING: ['CALLED', 'NO_SHOW'],
  CALLED: ['IN_CONSULTATION', 'NO_SHOW'],
  IN_CONSULTATION: ['COMPLETED'],
  COMPLETED: [],
  NO_SHOW: [],
};

function notFound() { return new AppError(404, 'NOT_FOUND', 'The appointment was not found.'); }

async function loadAppointment(id: string) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  const appt = await Appointment.findById(id).lean();
  if (!appt) throw notFound();
  return appt;
}

async function assertDoctorOwns(auth: AuthContext, appointment: any) {
  if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(appointment.doctorId) !== String(profile._id)) throw notFound();
  }
}

export async function getQueue(auth: AuthContext, doctorId: string, date: string, requestId?: string) {
  if (!mongoose.isValidObjectId(doctorId)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid doctor identifier.');
  // Access: patient only own; doctor only own profile; receptionist/admin any
  if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(profile._id) !== doctorId) throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  }
  if (auth.role === 'patient') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  }

  const filter: Record<string, unknown> = { doctorId, appointmentDate: date };

  const items = await Appointment.find(filter)
    .sort({ serialNumber: 1 })
    .populate('patientId', 'patientNumber userId')
    .lean();

  const shaped = await Promise.all(items.map(async (item: any) => {
    let patientUser = null;
    if (item.patientId && typeof item.patientId === 'object' && item.patientId.userId) {
      patientUser = await User.findById(item.patientId.userId).select('fullName').lean();
    }
    return {
      id: String(item._id),
      serialNumber: item.serialNumber,
      status: item.status,
      queueStatus: item.queueStatus,
      appointmentDate: item.appointmentDate,
      checkedInAt: item.checkedInAt ?? null,
      calledAt: item.calledAt ?? null,
      consultationStartedAt: item.consultationStartedAt ?? null,
      queueUpdatedAt: item.queueUpdatedAt ?? null,
      patient: auth.role === 'patient' ? null : (item.patientId ? {
        id: String(item.patientId._id),
        patientNumber: item.patientId.patientNumber,
        fullName: patientUser?.fullName ?? null,
      } : null),
    };
  }));
  return { items: shaped };
}

export async function checkIn(auth: AuthContext, appointmentId: string, requestId?: string) {
  const appt = await loadAppointment(appointmentId);
  await assertDoctorOwns(auth, appt);
  if (auth.role !== 'admin' && auth.role !== 'receptionist' && auth.role !== 'doctor') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  }
  if (appt.queueStatus !== 'NOT_CHECKED_IN') {
    throw new AppError(409, 'INVALID_TRANSITION', 'This appointment cannot be checked in.');
  }
  const updated = await Appointment.findOneAndUpdate(
    { _id: appointmentId, queueStatus: 'NOT_CHECKED_IN' },
    { $set: { queueStatus: 'WAITING', checkedInAt: new Date(), queueUpdatedAt: new Date() } },
    { new: true }
  ).lean();
  if (!updated) throw new AppError(409, 'INVALID_TRANSITION', 'This appointment cannot be checked in.');
  await AuditLog.create({ actorUserId: auth.userId, action: 'queue.checked_in', resourceType: 'appointment', resourceId: appointmentId, summary: { queueStatus: 'WAITING' }, requestId });
  return { appointment: updated };
}

export async function callPatient(auth: AuthContext, appointmentId: string, requestId?: string) {
  const appt = await loadAppointment(appointmentId);
  await assertDoctorOwns(auth, appt);
  if (auth.role !== 'admin' && auth.role !== 'receptionist' && auth.role !== 'doctor') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  }
  if (appt.queueStatus !== 'WAITING') {
    throw new AppError(409, 'INVALID_TRANSITION', 'This patient is not waiting.');
  }
  const updated = await Appointment.findOneAndUpdate(
    { _id: appointmentId, queueStatus: 'WAITING' },
    { $set: { queueStatus: 'CALLED', calledAt: new Date(), queueUpdatedAt: new Date() } },
    { new: true }
  ).lean();
  if (!updated) throw new AppError(409, 'INVALID_TRANSITION', 'This patient is not waiting.');
  await AuditLog.create({ actorUserId: auth.userId, action: 'queue.called', resourceType: 'appointment', resourceId: appointmentId, summary: { queueStatus: 'CALLED' }, requestId });
  return { appointment: updated };
}

export async function callNext(auth: AuthContext, doctorId: string, date: string, requestId?: string) {
  if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(profile._id) !== doctorId) throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  }
  if (auth.role !== 'admin' && auth.role !== 'receptionist' && auth.role !== 'doctor') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  }
  // Find the lowest serial WAITING appointment
  const next = await Appointment.findOne({ doctorId, appointmentDate: date, queueStatus: 'WAITING' })
    .sort({ serialNumber: 1 }).lean();
  if (!next) throw new AppError(404, 'NOT_FOUND', 'No waiting patients.');
  const updated = await Appointment.findOneAndUpdate(
    { _id: next._id, queueStatus: 'WAITING' },
    { $set: { queueStatus: 'CALLED', calledAt: new Date(), queueUpdatedAt: new Date() } },
    { new: true }
  ).lean();
  if (!updated) throw new AppError(409, 'INVALID_TRANSITION', 'No waiting patients.');
  await AuditLog.create({ actorUserId: auth.userId, action: 'queue.called_next', resourceType: 'appointment', resourceId: String(next._id), summary: { serialNumber: next.serialNumber }, requestId });
  return { appointment: updated };
}

export async function updateQueueStatus(auth: AuthContext, appointmentId: string, newStatus: string, requestId?: string) {
  if (!QUEUE_STATUSES.includes(newStatus as any)) throw new AppError(422, 'VALIDATION_ERROR', 'Invalid queue status.');
  const appt = await loadAppointment(appointmentId);
  await assertDoctorOwns(auth, appt);
  if (auth.role !== 'admin' && auth.role !== 'receptionist' && auth.role !== 'doctor') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  }
  const allowed = VALID_TRANSITIONS[appt.queueStatus] || [];
  if (!allowed.includes(newStatus)) {
    throw new AppError(409, 'INVALID_TRANSITION', 'Invalid status transition.');
  }
  const set: Record<string, unknown> = { queueStatus: newStatus, queueUpdatedAt: new Date() };
  if (newStatus === 'IN_CONSULTATION') set.consultationStartedAt = new Date();
  const updated = await Appointment.findOneAndUpdate(
    { _id: appointmentId, queueStatus: appt.queueStatus },
    { $set: set },
    { new: true }
  ).lean();
  if (!updated) throw new AppError(409, 'INVALID_TRANSITION', 'Status changed concurrently.');
  await AuditLog.create({ actorUserId: auth.userId, action: 'queue.status_changed', resourceType: 'appointment', resourceId: appointmentId, summary: { from: appt.queueStatus, to: newStatus }, requestId });
  return { appointment: updated };
}
