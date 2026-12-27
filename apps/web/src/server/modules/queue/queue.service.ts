import mongoose from 'mongoose';
import { AppError } from '../../errors/app-error';
import { AuditLog } from '../audit/audit-log.model';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import { PatientProfile } from '../patients/patient-profile.model';
import { User } from '../users/user.model';
import { Appointment } from '../appointments/appointment.model';
import { QUEUE_STATUSES } from '../appointments/appointment.model';
import { toHospitalWallTime } from '@/lib/hospital-timezone';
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

/**
 * GET /api/v1/queue/me — the signed-in patient's own queue status for the
 * current hospital-local day: their appointment(s), serial, queue state and
 * how many checked-in patients are still ahead of them in the doctor's line.
 * Only the session's own patient profile is ever read; other roles → 403.
 */
export async function getMyQueue(auth: AuthContext) {
  if (auth.role !== 'patient') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
  }
  const date = toHospitalWallTime(new Date()).slice(0, 10);
  const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
  if (!profile) return { date, items: [] as unknown[] };

  const items = await Appointment.find({ patientId: profile._id, appointmentDate: date, status: { $ne: 'CANCELLED' } })
    .sort({ serialNumber: 1 })
    .populate('slotId', 'startsAt endsAt')
    .populate('doctorId', 'doctorCode specialty userId')
    .lean();

  // Day roster per involved doctor: positions are computed against the whole
  // line, never against the caller's own filtered view.
  const doctorIds = [...new Set(items.map((item: any) => String(item.doctorId?._id ?? item.doctorId)))];
  const rosters = await Promise.all(doctorIds.map(async (doctorId) => ({
    doctorId,
    rows: await Appointment.find({ doctorId, appointmentDate: date, status: { $ne: 'CANCELLED' } })
      .sort({ serialNumber: 1 }).lean(),
  })));
  const rosterByDoctor = new Map(rosters.map((roster) => [roster.doctorId, roster.rows]));

  const shaped = await Promise.all(items.map(async (item: any) => {
    const slot = item.slotId && typeof item.slotId === 'object' ? item.slotId : null;
    const doctor = item.doctorId && typeof item.doctorId === 'object' ? item.doctorId : null;
    const doctorUser = doctor?.userId ? await User.findById(doctor.userId).select('fullName').lean() : null;
    const roster = rosterByDoctor.get(String(doctor?._id ?? item.doctorId)) ?? [];
    const aheadStatuses = ['WAITING', 'CALLED', 'IN_CONSULTATION'];
    const waitingAhead = roster.filter((row: any) =>
      row.serialNumber < item.serialNumber && aheadStatuses.includes(row.queueStatus)).length;
    const nowServing = roster.find((row: any) => ['CALLED', 'IN_CONSULTATION'].includes(row.queueStatus))?.serialNumber ?? null;

    return {
      id: String(item._id),
      serialNumber: item.serialNumber,
      status: item.status,
      queueStatus: item.queueStatus,
      appointmentDate: item.appointmentDate,
      startsAt: slot?.startsAt ? new Date(slot.startsAt).toISOString() : null,
      endsAt: slot?.endsAt ? new Date(slot.endsAt).toISOString() : null,
      checkedInAt: item.checkedInAt ?? null,
      calledAt: item.calledAt ?? null,
      consultationStartedAt: item.consultationStartedAt ?? null,
      queueUpdatedAt: item.queueUpdatedAt ?? null,
      waitingAhead,
      nowServing,
      doctor: doctor ? {
        id: String(doctor._id),
        fullName: doctorUser?.fullName ?? null,
        doctorCode: doctor.doctorCode,
        specialty: doctor.specialty ?? null,
      } : null,
    };
  }));

  return { date, items: shaped };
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
