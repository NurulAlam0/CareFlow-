import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../errors/app-error';
import type { AuthContext } from '../../auth/authenticate';
import { authorize } from '../../auth/authorize';
import { AuditLog } from '../audit/audit-log.model';
import { Appointment } from '../appointments/appointment.model';
import { bookAppointment } from '../appointments/appointment.service';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import { PatientProfile } from '../patients/patient-profile.model';
import { DoctorSlot } from '../schedules/doctor-slot.model';
import { FollowUp } from './follow-up.model';
import type { BookFollowUpInput, CreateFollowUpInput } from './follow-up.validation';

/**
 * Follow-up management (Prompt 34F).
 *
 * Rules enforced here, never on the client:
 * - only the assigned doctor may recommend a follow-up for an appointment;
 * - only the owning patient may read/book their follow-up plan;
 * - booking REUSES the existing `bookAppointment` service, so slot
 *   availability, double-booking protection, serial numbers, the fee snapshot
 *   and the BOOKED status all behave exactly like a normal booking — a
 *   follow-up is never auto-confirmed (confirmation still requires the
 *   existing verified-payment flow);
 * - concurrent booking attempts are fenced, while appointment creation and
 *   follow-up linking commit together and retries return the same appointment;
 * - the booked follow-up is linked back to its original appointment through
 *   `bookedAppointmentId`.
 */

/** One appointment owns at most one live booking attempt at a time. */
const BOOKING_IN_PROGRESS = 'booking';
const BOOKING_LEASE_MS = 60_000;

function invalidId(): AppError {
  return new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
}

function shapeFollowUp(doc: any) {
  return {
    id: String(doc._id),
    appointmentId: String(doc.appointmentId),
    doctorId: String(doc.doctorId),
    patientId: String(doc.patientId),
    suggestedAt: new Date(doc.suggestedAt).toISOString(),
    reason: doc.reason,
    instructions: doc.instructions ?? null,
    status: doc.status,
    bookedAppointmentId: doc.bookedAppointmentId ? String(doc.bookedAppointmentId) : null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

async function shapeBookedAppointment(appointment: any) {
  const slot = appointment.slotId && typeof appointment.slotId === 'object' ? appointment.slotId : null;
  return {
    id: String(appointment._id),
    status: appointment.status,
    appointmentDate: appointment.appointmentDate,
    serialNumber: appointment.serialNumber,
    startsAt: slot?.startsAt ? new Date(slot.startsAt).toISOString() : null,
    endsAt: slot?.endsAt ? new Date(slot.endsAt).toISOString() : null,
    consultationFeeMinor: appointment.consultationFeeMinor ?? null,
    currency: appointment.currency ?? 'BDT',
    reason: appointment.reason ?? null,
  };
}

async function getBookedFollowUpResponse(followUp: any) {
  if (!followUp.bookedAppointmentId) {
    throw new AppError(409, 'FOLLOW_UP_BOOKING_RECOVERY_REQUIRED', 'The completed follow-up booking could not be loaded. Please contact support.');
  }

  const appointment = await Appointment.findById(followUp.bookedAppointmentId)
    .populate('slotId', 'startsAt endsAt')
    .lean() as any;
  if (
    !appointment
    || String(appointment.patientId) !== String(followUp.patientId)
    || String(appointment.doctorId) !== String(followUp.doctorId)
  ) {
    throw new AppError(409, 'FOLLOW_UP_BOOKING_RECOVERY_REQUIRED', 'The completed follow-up booking could not be loaded. Please contact support.');
  }

  return {
    followUp: shapeFollowUp(followUp),
    appointment: await shapeBookedAppointment(appointment),
  };
}

/**
 * Read access mirrors the appointment workspace rules: the owning patient
 * (404 when not theirs), the assigned doctor (403), admin for read-only;
 * receptionist and other roles never see follow-up plans.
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
    throw new AppError(403, 'FORBIDDEN', 'Follow-up plans are not available to this role.');
  }
  return appointment;
}

/** POST /api/v1/appointments/:id/follow-ups — assigned doctor only. */
export async function createFollowUp(
  auth: AuthContext,
  appointmentId: string,
  input: CreateFollowUpInput,
  requestId?: string,
) {
  authorize(auth, 'doctor');
  const appointment = await loadAppointmentForRead(auth, appointmentId);
  const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
  if (!profile || String(appointment.doctorId) !== String(profile._id)) {
    throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this appointment.');
  }

  const created = await FollowUp.create({
    appointmentId: appointment._id,
    doctorId: profile._id,
    patientId: appointment.patientId,
    suggestedAt: input.suggestedAt,
    reason: input.reason,
    instructions: input.instructions,
    status: 'recommended',
  });

  await AuditLog.create({
    actorUserId: auth.userId,
    action: 'followup.created',
    resourceType: 'follow-up',
    resourceId: String(created._id),
    summary: { appointmentId: String(appointment._id), suggestedAt: created.suggestedAt },
    requestId,
  });

  return { followUp: shapeFollowUp(created) };
}

/** GET /api/v1/appointments/:id/follow-ups — plan, booking status, permissions. */
export async function listFollowUps(auth: AuthContext, appointmentId: string) {
  const appointment = await loadAppointmentForRead(auth, appointmentId);

  const items = await FollowUp.find({ appointmentId: appointment._id })
    .sort({ createdAt: -1 })
    .lean();

  // Resolve the appointment created from a booked recommendation, if any.
  const bookedIds = items
    .filter((item: any) => item.bookedAppointmentId)
    .map((item: any) => item.bookedAppointmentId);
  const bookedDocs = bookedIds.length
    ? await Appointment.find({ _id: { $in: bookedIds } }).populate('slotId', 'startsAt endsAt').lean()
    : [];
  const bookedById = new Map(bookedDocs.map((doc: any) => [String(doc._id), doc]));

  const shaped = await Promise.all(items.map(async (item: any) => {
    const shapedItem = shapeFollowUp(item);
    const booked = item.bookedAppointmentId ? bookedById.get(String(item.bookedAppointmentId)) : null;
    return {
      ...shapedItem,
      bookedAppointment: booked ? await shapeBookedAppointment(booked) : null,
    };
  }));

  const isAssignedDoctor = auth.role === 'doctor';
  const hasLiveBooking = items.some((item: any) => item.status === 'booked' || item.status === BOOKING_IN_PROGRESS);
  const hasRecommended = items.some((item: any) => item.status === 'recommended');

  const latestBooked = shaped.find((item) => item.status === 'booked') ?? null;

  return {
    items: shaped,
    bookedAppointment: latestBooked?.bookedAppointment ?? null,
    permissions: {
      canRecommend: isAssignedDoctor,
      canBook: auth.role === 'patient' && hasRecommended && !hasLiveBooking,
    },
  };
}

/**
 * POST /api/v1/follow-ups/:id/book — owning patient books through the
 * existing appointment workflow. A leased claim fences concurrent attempts;
 * appointment creation and the follow-up link commit in the same transaction.
 */
export async function bookFollowUp(
  auth: AuthContext,
  followUpId: string,
  input: BookFollowUpInput,
  requestId?: string,
) {
  authorize(auth, 'patient');
  if (!mongoose.isValidObjectId(followUpId)) throw invalidId();

  const followUp = await FollowUp.findById(followUpId).lean() as any;
  if (!followUp) throw new AppError(404, 'NOT_FOUND', 'The follow-up plan was not found.');

  const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
  if (!profile || String(followUp.patientId) !== String(profile._id)) {
    throw new AppError(403, 'FORBIDDEN', 'You can only book follow-ups for your own appointments.');
  }

  if (followUp.status === 'booked') {
    return getBookedFollowUpResponse(followUp);
  }

  if (!mongoose.isValidObjectId(input.slotId)) throw invalidId();

  // The follow-up stays with the doctor who recommended it.
  const slot = await DoctorSlot.findById(input.slotId).lean() as any;
  if (!slot) throw new AppError(404, 'NOT_FOUND', 'The requested appointment slot was not found.');
  if (String(slot.doctorId) !== String(followUp.doctorId)) {
    throw new AppError(409, 'FOLLOW_UP_SLOT_MISMATCH', 'Please choose a slot with the doctor who recommended this follow-up.');
  }

  const attemptId = randomUUID();
  const now = new Date();
  if (followUp.status === 'recommended') {
    const claimed = await FollowUp.findOneAndUpdate(
      { _id: followUp._id, status: 'recommended' },
      {
        $set: {
          status: BOOKING_IN_PROGRESS,
          bookingSlotId: slot._id,
          bookingAttemptId: attemptId,
          bookingStartedAt: now,
        },
      },
      { new: true },
    ).lean();
    if (!claimed) {
      const current = await FollowUp.findById(followUp._id).lean() as any;
      if (current?.status === 'booked') return getBookedFollowUpResponse(current);
      throw new AppError(409, 'FOLLOW_UP_BOOKING_IN_PROGRESS', 'This follow-up is already being booked. Please try again in a moment.');
    }
  } else if (followUp.status === BOOKING_IN_PROGRESS) {
    const startedAt = followUp.bookingStartedAt ? new Date(followUp.bookingStartedAt).getTime() : 0;
    if (startedAt && Date.now() - startedAt < BOOKING_LEASE_MS) {
      if (followUp.bookingSlotId && String(followUp.bookingSlotId) !== String(slot._id)) {
        throw new AppError(409, 'FOLLOW_UP_BOOKING_IN_PROGRESS', 'This follow-up is being booked for another slot. Please try again in a moment.');
      }
      throw new AppError(409, 'FOLLOW_UP_BOOKING_IN_PROGRESS', 'This follow-up is already being booked. Please try again in a moment.');
    }

    const staleAttemptFilter: Record<string, unknown> = {
      _id: followUp._id,
      status: BOOKING_IN_PROGRESS,
      bookingSlotId: followUp.bookingSlotId ?? { $exists: false },
      bookingAttemptId: followUp.bookingAttemptId ?? { $exists: false },
      bookingStartedAt: followUp.bookingStartedAt ?? { $exists: false },
    };
    const resumed = await FollowUp.findOneAndUpdate(
      staleAttemptFilter,
      {
        $set: {
          bookingSlotId: slot._id,
          bookingAttemptId: attemptId,
          bookingStartedAt: now,
        },
      },
      { new: true },
    ).lean();
    if (!resumed) {
      const current = await FollowUp.findById(followUp._id).lean() as any;
      if (current?.status === 'booked') return getBookedFollowUpResponse(current);
      throw new AppError(409, 'FOLLOW_UP_BOOKING_IN_PROGRESS', 'This follow-up is already being booked. Please try again in a moment.');
    }
  } else {
    throw new AppError(409, 'FOLLOW_UP_ALREADY_BOOKED', 'This follow-up is no longer available for booking.');
  }

  try {
    const reason = `Follow-up: ${followUp.reason}`.slice(0, 500);
    await bookAppointment(
      auth,
      { slotId: input.slotId, reason },
      requestId,
      async ({ session, appointmentId }) => {
        const updated = await FollowUp.findOneAndUpdate(
          {
            _id: followUp._id,
            status: BOOKING_IN_PROGRESS,
            bookingAttemptId: attemptId,
            bookingSlotId: slot._id,
          },
          {
            $set: { status: 'booked', bookedAppointmentId: appointmentId },
            $unset: { bookingAttemptId: '', bookingStartedAt: '' },
          },
          { new: true, session },
        ).lean();
        if (!updated) {
          throw new AppError(409, 'FOLLOW_UP_BOOKING_IN_PROGRESS', 'The follow-up changed while booking. Please refresh.');
        }

        await AuditLog.create([{
          actorUserId: auth.userId,
          action: 'followup.booked',
          resourceType: 'follow-up',
          resourceId: String(followUp._id),
          summary: {
            originalAppointmentId: String(followUp.appointmentId),
            bookedAppointmentId: String(appointmentId),
            slotId: String(slot._id),
          },
          requestId,
        }], { session });
      },
    );

    const completed = await FollowUp.findById(followUp._id).lean() as any;
    if (!completed || completed.status !== 'booked') {
      throw new AppError(409, 'FOLLOW_UP_BOOKING_RECOVERY_REQUIRED', 'The follow-up booking could not be confirmed. Please retry.');
    }
    return getBookedFollowUpResponse(completed);
  } catch (error) {
    const current = await FollowUp.findById(followUp._id).lean() as any;
    if (current?.status === 'booked') return getBookedFollowUpResponse(current);

    await FollowUp.updateOne(
      { _id: followUp._id, status: BOOKING_IN_PROGRESS, bookingAttemptId: attemptId },
      {
        $set: { status: 'recommended' },
        $unset: { bookingSlotId: '', bookingAttemptId: '', bookingStartedAt: '' },
      },
    );
    throw error;
  }
}
