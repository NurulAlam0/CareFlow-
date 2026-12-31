import mongoose from 'mongoose';
import { toHospitalWallTime } from '@/lib/hospital-timezone';
import type { AuthContext } from '@/server/auth/authenticate';
import { AppError } from '../../errors/app-error';
import { AuditLog } from '../audit/audit-log.model';
import { Department } from '../departments/department.model';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import { PatientProfile } from '../patients/patient-profile.model';
import { DoctorSlot } from '../schedules/doctor-slot.model';
import { MedicalIntake } from '../medical-intake/medical-intake.model';
import { User } from '../users/user.model';
import { Appointment } from './appointment.model';
import { QueueCounter } from './queue-counter.model';
import type { BookAppointmentInput } from './appointment.validation';

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 11000;
}

/** True when a Mongo error carries MongoDB's retryable-transaction label. */
function hasTransientLabel(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { hasErrorLabel?: (label: string) => boolean; errorLabels?: unknown };
  if (typeof candidate.hasErrorLabel === 'function') return candidate.hasErrorLabel('TransientTransactionError');
  return Array.isArray(candidate.errorLabels) && candidate.errorLabels.includes('TransientTransactionError');
}

/** The doctor side of the slot is not bookable right now (profile/user/department). */
function notBookable(): AppError {
  return new AppError(409, 'SLOT_NOT_AVAILABLE', 'This doctor is not accepting bookings right now.');
}

/**
 * Next serial for one doctor + hospital-local date: an atomic `$inc` (with
 * upsert so the first booking of the day creates the counter). A concurrent
 * duplicate-key race on the unique `{ doctorId, dateKey }` index falls back to
 * the plain `$inc` against the winner's document; if that still cannot find a
 * counter the booking conflicts and rolls back — a serial is never guessed.
 */
async function nextSerial(doctorId: mongoose.Types.ObjectId, dateKey: string, session: mongoose.ClientSession): Promise<number> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const counter = await QueueCounter.findOneAndUpdate(
        { doctorId, dateKey },
        { $inc: { lastSerial: 1 } },
        { new: true, upsert: true, session },
      );
      if (counter) return counter.lastSerial;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }
    const counter = await QueueCounter.findOneAndUpdate(
      { doctorId, dateKey },
      { $inc: { lastSerial: 1 } },
      { new: true, session },
    );
    if (counter) return counter.lastSerial;
  }
  throw new AppError(409, 'BOOKING_CONFLICT', 'The queue counter is busy. Please try again.');
}

/**
 * POST /api/v1/appointments — transaction-safe booking (architecture §6.2).
 *
 * Everything that must agree — the slot reservation, the daily serial number,
 * the appointment document, the slot's `appointmentId` and the audit record —
 * happens inside ONE MongoDB transaction and commits or rolls back together:
 *
 *  1. resolve the patient (session identity for a Patient, validated
 *     `patientId` for a Receptionist — a Patient naming someone else → 403);
 *  2. verify the slot exists, is in the future, and its doctor's profile,
 *     linked account and department are all active;
 *  3. atomically reserve the slot with a conditional `findOneAndUpdate` that
 *     only matches `AVAILABLE` + `appointmentId: null` — no match → 409;
 *  4. `$inc` the doctor's daily QueueCounter and create the Appointment with
 *     that serial (the partial unique `slotId` index is the final backstop);
 *  5. point the slot at the new appointment and write the audit record.
 *
 * Transient transaction/write-conflict errors are retried by the driver; if
 * the retry budget is exhausted the request surfaces as a 409 so the client
 * can refresh — never as a half-written booking.
 */
export type AppointmentBookingTransactionHook = (context: {
  session: mongoose.ClientSession;
  appointmentId: mongoose.Types.ObjectId;
}) => Promise<void>;

export async function bookAppointment(
  auth: AuthContext,
  input: BookAppointmentInput,
  requestId?: string,
  onBooked?: AppointmentBookingTransactionHook,
) {
  const session = await mongoose.startSession();
  try {
    let booking: Record<string, unknown> | null = null;

    await session.withTransaction(async () => {
      // --- Patient identity: always derived from the verified session. ---
      let patientProfile: any;
      if (auth.role === 'receptionist') {
        if (!input.patientId) {
          throw new AppError(422, 'VALIDATION_ERROR', 'Please correct the highlighted fields.', {
            patientId: ['A patient id is required when booking for someone else.'],
          });
        }
        patientProfile = await PatientProfile.findById(input.patientId).session(session).lean();
        if (!patientProfile) throw new AppError(404, 'NOT_FOUND', 'The patient was not found.');
      } else {
        patientProfile = await PatientProfile.findOne({ userId: auth.userId }).session(session).lean();
        if (!patientProfile) throw new AppError(404, 'NOT_FOUND', 'Your patient profile was not found.');
        if (input.patientId && input.patientId !== String(patientProfile._id)) {
          throw new AppError(403, 'FORBIDDEN', 'You may only book appointments for yourself.');
        }
      }

      const patientUser = await User.findById(patientProfile.userId)
        .select('fullName role status').session(session).lean();
      if (!patientUser || patientUser.role !== 'patient' || patientUser.status !== 'active') {
        throw new AppError(422, 'VALIDATION_ERROR', 'That patient account cannot receive new bookings.');
      }

      // --- Slot and doctor eligibility. ---
      const slot: any = await DoctorSlot.findById(input.slotId).session(session).lean();
      if (!slot) throw new AppError(404, 'NOT_FOUND', 'The requested appointment slot was not found.');
      if (slot.startsAt.getTime() <= Date.now()) {
        throw new AppError(422, 'VALIDATION_ERROR', 'That appointment time has already passed.');
      }

      const profile: any = await DoctorProfile.findById(slot.doctorId).session(session).lean();
      if (!profile || !profile.isActive) throw notBookable();
      const doctorUser: any = await User.findById(profile.userId)
        .select('fullName role status').session(session).lean();
      if (!doctorUser || doctorUser.role !== 'doctor' || doctorUser.status !== 'active') throw notBookable();
      const departments: any[] = await Department.find({ _id: { $in: profile.departmentIds ?? [] } })
        .select('name slug isActive').session(session).lean();
      const department = departments.find((item) => item.isActive) ?? null;
      if (!department) throw notBookable();

      // Precise conflict codes for slots that are visibly taken or blocked…
      if (slot.status === 'BLOCKED') {
        throw new AppError(409, 'SLOT_NOT_AVAILABLE', 'That time is not available for booking.');
      }
      if (slot.status !== 'AVAILABLE' || slot.appointmentId) {
        throw new AppError(409, 'SLOT_ALREADY_BOOKED', 'That slot has already been booked.');
      }

      // …then the atomic reservation itself (architecture §6.2): only a slot
      // that is STILL available when this update runs can be taken, so a
      // concurrent booking of the same slot loses here with a 409.
      const reserved: any = await DoctorSlot.findOneAndUpdate(
        { _id: slot._id, doctorId: slot.doctorId, status: 'AVAILABLE', appointmentId: null },
        { $set: { status: 'BOOKED' } },
        { new: true, session },
      ).lean();
      if (!reserved) {
        const current: any = await DoctorSlot.findById(slot._id).session(session).lean();
        if (!current) throw new AppError(404, 'NOT_FOUND', 'The requested appointment slot was not found.');
        if (current.status === 'BLOCKED') {
          throw new AppError(409, 'SLOT_NOT_AVAILABLE', 'That time is not available for booking.');
        }
        throw new AppError(409, 'SLOT_ALREADY_BOOKED', 'That slot has already been booked.');
      }

      // --- Serial number (hospital-local date) + appointment + audit. ---
      const appointmentDate = toHospitalWallTime(reserved.startsAt).slice(0, 10);
      const serialNumber = await nextSerial(profile._id, appointmentDate, session);

      let appointment: any;
      try {
        const created = await Appointment.create([{
          slotId: reserved._id,
          patientId: patientProfile._id,
          doctorId: profile._id,
          appointmentDate,
          serialNumber,
          status: 'BOOKED',
          isActiveBooking: true,
          reason: input.reason,
          consultationFeeMinor: profile.consultationFeeMinor,
          currency: profile.currency ?? 'BDT',
        }], { session });
        appointment = created[0];
      } catch (error) {
        // The partial unique index is the final backstop: if another active
        // booking already owns this slot the whole transaction rolls back.
        if (isDuplicateKeyError(error)) {
          const keyPattern = (error as { keyPattern?: Record<string, unknown> }).keyPattern ?? {};
          if ('slotId' in keyPattern) {
            throw new AppError(409, 'SLOT_ALREADY_BOOKED', 'That slot has already been booked.');
          }
          if ('serialNumber' in keyPattern) {
            throw new AppError(409, 'BOOKING_CONFLICT', 'That serial number is already in use. Please try again.');
          }
          throw new AppError(409, 'DUPLICATE_RESOURCE', 'A record with this information already exists.');
        }
        throw error;
      }

      const linked = await DoctorSlot.updateOne(
        { _id: reserved._id, status: 'BOOKED' },
        { $set: { appointmentId: appointment._id } },
        { session },
      );
      if (linked.matchedCount === 0) {
        throw new AppError(409, 'BOOKING_CONFLICT', 'The slot changed while booking. Please try again.');
      }

      await AuditLog.create([{
        actorUserId: auth.userId,
        action: 'appointment.created',
        resourceType: 'appointment',
        resourceId: String(appointment._id),
        summary: {
          slotId: String(reserved._id),
          doctorId: String(profile._id),
          patientId: String(patientProfile._id),
          appointmentDate,
          serialNumber,
        },
        requestId,
      }], { session });

      await onBooked?.({ session, appointmentId: appointment._id });

      booking = {
        appointment: {
          id: String(appointment._id),
          serialNumber,
          status: appointment.status,
          isActiveBooking: appointment.isActiveBooking,
          appointmentDate,
          startsAt: reserved.startsAt.toISOString(),
          endsAt: reserved.endsAt.toISOString(),
          reason: appointment.reason ?? null,
          consultationFeeMinor: appointment.consultationFeeMinor ?? null,
          currency: appointment.currency ?? 'BDT',
          doctor: {
            id: String(profile._id),
            fullName: doctorUser.fullName,
            doctorCode: profile.doctorCode,
            specialty: profile.specialty ?? null,
          },
          department: { id: String(department._id), name: department.name },
          patient: {
            id: String(patientProfile._id),
            fullName: patientUser.fullName,
            patientNumber: patientProfile.patientNumber,
          },
          createdAt: appointment.createdAt,
        },
      };
    });

    if (!booking) throw new AppError(500, 'INTERNAL_ERROR', 'The booking could not be completed. Please try again.');
    return booking;
  } catch (error) {
    if (error instanceof AppError) throw error;
    // Duplicate-key races are conflicts, not crashes.
    if (isDuplicateKeyError(error)) {
      const keyPattern = (error as { keyPattern?: Record<string, unknown> }).keyPattern ?? {};
      if ('slotId' in keyPattern) {
        throw new AppError(409, 'SLOT_ALREADY_BOOKED', 'That slot has already been booked.');
      }
      throw new AppError(409, 'DUPLICATE_RESOURCE', 'A record with this information already exists.');
    }
    // Retry budget exhausted on write conflicts: report a conflict the client
    // can act on (refresh availability) rather than an opaque 500.
    if (hasTransientLabel(error)) {
      throw new AppError(409, 'SLOT_ALREADY_BOOKED', 'That slot is being booked by someone else. Please try again.');
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

export async function listAppointments(auth: AuthContext, options: {
  status?: string;
  fromDate?: string;
  toDate?: string;
  /** Staff-only narrowing (Admin/Receptionist) to one patient or doctor. */
  patientId?: string;
  doctorId?: string;
  page: number;
  limit: number;
}) {
  const filter: Record<string, unknown> = {};

  if ((options.patientId || options.doctorId) && auth.role !== 'admin' && auth.role !== 'receptionist') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
  }
  if (options.patientId) filter.patientId = options.patientId;
  if (options.doctorId) filter.doctorId = options.doctorId;

  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
    if (!profile) return { items: [], pagination: { page: options.page, limit: options.limit, total: 0, pages: 0 } };
    filter.patientId = profile._id;
  } else if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile) return { items: [], pagination: { page: options.page, limit: options.limit, total: 0, pages: 0 } };
    filter.doctorId = profile._id;
  } else if (auth.role !== 'admin' && auth.role !== 'receptionist') {
    return { items: [], pagination: { page: options.page, limit: options.limit, total: 0, pages: 0 } };
  }

  if (options.status) filter.status = options.status;
  if (options.fromDate || options.toDate) {
    const dateFilter: Record<string, string> = {};
    if (options.fromDate) dateFilter.$gte = options.fromDate;
    if (options.toDate) dateFilter.$lte = options.toDate;
    filter.appointmentDate = dateFilter;
  }

  const [items, total] = await Promise.all([
    Appointment.find(filter)
      .sort({ appointmentDate: -1, serialNumber: -1 })
      .skip((options.page - 1) * options.limit)
      .limit(options.limit)
      .populate('slotId', 'startsAt endsAt')
      .populate('patientId', 'patientNumber userId')
      .populate('doctorId', 'doctorCode specialty departmentIds userId')
      .lean(),
    Appointment.countDocuments(filter),
  ]);

  const intakeStatuses = await loadIntakeStatuses(items.map((item: any) => item._id), auth.role);
  const shaped = await Promise.all(items.map((item: any) => shapeAppointment(item, intakeStatuses.get(String(item._id)) ?? null)));
  return { items: shaped, pagination: { page: options.page, limit: options.limit, total, pages: Math.ceil(total / options.limit) } };
}

export async function getAppointmentById(auth: AuthContext, id: string) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');

  const appointment: any = await Appointment.findById(id)
    .populate('slotId', 'startsAt endsAt')
    .populate('patientId', 'patientNumber userId')
    .populate('doctorId', 'doctorCode specialty departmentIds userId')
    .lean();
  if (!appointment) throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');

  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(appointment.patientId?._id ?? appointment.patientId) !== String(profile._id)) {
      throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');
    }
  } else if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(appointment.doctorId?._id ?? appointment.doctorId) !== String(profile._id)) {
      throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');
    }
  } else if (auth.role !== 'admin' && auth.role !== 'receptionist') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
  }

  const intakeStatuses = await loadIntakeStatuses([appointment._id], auth.role);
  return shapeAppointment(appointment, intakeStatuses.get(String(appointment._id)) ?? null);
}

/**
 * PATCH /api/v1/appointments/:id — cancel a booking (Admin/Receptionist).
 *
 * ONE transaction (architecture §6.2 style): flip the appointment to
 * CANCELLED and clear `isActiveBooking` (freeing the partial unique slot
 * index), release a still-future slot back to AVAILABLE so the time becomes
 * bookable again, and write the audit record — all-or-nothing. Past slots
 * keep their historical state; the daily serial is never reused.
 */
export async function cancelAppointment(auth: AuthContext, id: string, requestId?: string) {
  if (auth.role !== 'admin' && auth.role !== 'receptionist') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
  }
  if (!mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');

  const session = await mongoose.startSession();
  try {
    let result: Record<string, unknown> | null = null;

    await session.withTransaction(async () => {
      const appointment: any = await Appointment.findById(id).session(session).lean();
      if (!appointment) throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');
      if (!['BOOKED', 'CONFIRMED'].includes(appointment.status)) {
        throw new AppError(409, 'INVALID_TRANSITION', 'Only booked or confirmed appointments can be cancelled.');
      }

      const updated: any = await Appointment.findOneAndUpdate(
        { _id: appointment._id, status: { $in: ['BOOKED', 'CONFIRMED'] } },
        { $set: { status: 'CANCELLED', isActiveBooking: false } },
        { new: true, session },
      ).lean();
      if (!updated) {
        throw new AppError(409, 'INVALID_TRANSITION', 'The appointment changed while cancelling. Please refresh.');
      }

      // Release only a future slot that this appointment still owns, so the
      // time returns to the public availability list without touching slots
      // that other records point at.
      let slotReleased = false;
      const slot: any = await DoctorSlot.findById(updated.slotId).session(session).lean();
      if (slot && slot.startsAt.getTime() > Date.now() && String(slot.appointmentId) === String(updated._id)) {
        const released = await DoctorSlot.updateOne(
          { _id: slot._id, appointmentId: updated._id, status: 'BOOKED' },
          { $set: { status: 'AVAILABLE', appointmentId: null } },
          { session },
        );
        slotReleased = released.matchedCount > 0;
      }

      await AuditLog.create([{
        actorUserId: auth.userId,
        action: 'appointment.cancelled',
        resourceType: 'appointment',
        resourceId: String(updated._id),
        summary: {
          slotId: String(updated.slotId),
          doctorId: String(updated.doctorId),
          appointmentDate: updated.appointmentDate,
          serialNumber: updated.serialNumber,
          slotReleased,
        },
        requestId,
      }], { session });

      result = {
        appointment: {
          id: String(updated._id),
          status: 'CANCELLED',
          isActiveBooking: false,
          appointmentDate: updated.appointmentDate,
          serialNumber: updated.serialNumber,
          slotReleased,
        },
      };
    });

    if (!result) throw new AppError(500, 'INTERNAL_ERROR', 'The appointment could not be cancelled. Please try again.');
    return result;
  } finally {
    await session.endSession();
  }
}

/**
 * Confirm a BOOKED appointment after a verified payment (idempotent).
 *
 * Only BOOKED -> CONFIRMED is allowed; CONFIRMED is a no-op and any other
 * terminal/non-confirmable state is SKIPPED (e.g. a slot cancelled while the
 * gateway settled). The update is conditional on BOOKED + isActiveBooking so a
 * concurrent confirmation cannot create a second transition. No serial, slot,
 * queue-status or date changes, and the audit actor is the paying patient.
 */
export async function confirmAppointmentForPayment(
  appointmentId: string,
  actorUserId: string,
  requestId?: string,
): Promise<{ appointmentId: string; status: 'CONFIRMED' | 'ALREADY_CONFIRMED' | 'SKIPPED'; auditLogged: boolean }> {
  if (!mongoose.isValidObjectId(appointmentId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  }
  if (!mongoose.isValidObjectId(actorUserId)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'The payment actor must be a valid user.');
  }

  const session = await mongoose.startSession();
  try {
    let result:
      | { appointmentId: string; status: 'CONFIRMED' | 'ALREADY_CONFIRMED' | 'SKIPPED'; auditLogged: boolean }
      | null = null;

    await session.withTransaction(async () => {
      const appointment = await Appointment.findById(appointmentId).session(session).lean();
      if (!appointment) {
        throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
      }
      if (appointment.status === 'CONFIRMED') {
        result = { appointmentId: String(appointment._id), status: 'ALREADY_CONFIRMED', auditLogged: false };
        return;
      }
      if (appointment.status !== 'BOOKED' || !appointment.isActiveBooking) {
        result = { appointmentId: String(appointment._id), status: 'SKIPPED', auditLogged: false };
        return;
      }

      const updated = await Appointment.findOneAndUpdate(
        { _id: appointment._id, status: 'BOOKED', isActiveBooking: true },
        { $set: { status: 'CONFIRMED' } },
        { new: true, session },
      ).lean();
      if (!updated) {
        throw new AppError(409, 'APPOINTMENT_CONFIRMATION_CONFLICT', 'The appointment changed while confirming. Please retry.');
      }

      await AuditLog.create([{
        actorUserId: new mongoose.Types.ObjectId(actorUserId),
        action: 'appointment.confirmed',
        resourceType: 'appointment',
        resourceId: String(updated._id),
        summary: { previousStatus: 'BOOKED', confirmedBy: 'payment' },
        requestId,
      }], { session });

      result = { appointmentId: String(updated._id), status: 'CONFIRMED', auditLogged: true };
    });

    if (!result) {
      throw new AppError(500, 'INTERNAL_ERROR', 'The appointment confirmation could not be completed. Please try again.');
    }
    return result;
  } finally {
    await session.endSession();
  }
}

/**
 * Intake submission status for the given appointments, used to tell the patient
 * "still to send" vs "sent" and the doctor "symptoms received" without a second
 * request per row. Only the owning patient and the assigned doctor may see it —
 * admin/receptionist are denied intake access by the medical-intake service, so
 * they get an empty map here too.
 */
async function loadIntakeStatuses(
  ids: unknown[],
  role: string,
): Promise<Map<string, 'draft' | 'submitted' | 'reviewed'>> {
  const map = new Map<string, 'draft' | 'submitted' | 'reviewed'>();
  if (role !== 'patient' && role !== 'doctor') return map;
  const objectIds = ids
    .filter((id) => id && mongoose.isValidObjectId(String(id)))
    .map((id) => new mongoose.Types.ObjectId(String(id)));
  if (!objectIds.length) return map;
  const rows = await MedicalIntake
    .find({ appointmentId: { $in: objectIds } })
    .select('appointmentId status')
    .lean();
  for (const row of rows) map.set(String(row.appointmentId), row.status as 'draft' | 'submitted' | 'reviewed');
  return map;
}

async function shapeAppointment(item: any, intakeStatus: string | null = null) {
  const slot = item.slotId && typeof item.slotId === 'object' ? item.slotId : null;
  const patient = item.patientId && typeof item.patientId === 'object' ? item.patientId : null;
  const doctor = item.doctorId && typeof item.doctorId === 'object' ? item.doctorId : null;

  let patientUser = null;
  if (patient?.userId) {
    patientUser = await User.findById(patient.userId).select('fullName').lean();
  }
  let doctorUser = null;
  if (doctor?.userId) {
    doctorUser = await User.findById(doctor.userId).select('fullName').lean();
  }

  let department = null;
  if (doctor?.departmentIds?.length) {
    const dept = await Department.findById(doctor.departmentIds[0]).select('name slug').lean();
    if (dept) department = { id: String(dept._id), name: dept.name };
  }

  return {
    id: String(item._id),
    slotId: slot ? String(slot._id) : String(item.slotId),
    serialNumber: item.serialNumber,
    status: item.status,
    isActiveBooking: item.isActiveBooking,
    appointmentDate: item.appointmentDate,
    queueStatus: item.queueStatus,
    checkedInAt: item.checkedInAt ?? null,
    calledAt: item.calledAt ?? null,
    consultationStartedAt: item.consultationStartedAt ?? null,
    queueUpdatedAt: item.queueUpdatedAt ?? null,
    reason: item.reason ?? null,
    intakeStatus,
    startsAt: slot?.startsAt ? new Date(slot.startsAt).toISOString() : null,
    endsAt: slot?.endsAt ? new Date(slot.endsAt).toISOString() : null,
    consultationFeeMinor: item.consultationFeeMinor ?? null,
    currency: item.currency ?? 'BDT',
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    patient: patient ? {
      id: String(patient._id),
      patientNumber: patient.patientNumber,
      fullName: patientUser?.fullName ?? null,
    } : null,
    doctor: doctor ? {
      id: String(doctor._id),
      doctorCode: doctor.doctorCode,
      specialty: doctor.specialty ?? null,
      fullName: doctorUser?.fullName ?? null,
    } : null,
    department,
  };
}
