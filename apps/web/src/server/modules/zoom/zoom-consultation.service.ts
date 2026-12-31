import mongoose from 'mongoose';
import { AppError } from '@/server/errors/app-error';
import type { AuthContext } from '@/server/auth/authenticate';
import { authorize } from '@/server/auth/authorize';
import { HOSPITAL_TIMEZONE } from '@/lib/hospital-timezone';
import { Appointment } from '../appointments/appointment.model';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import { PatientProfile } from '../patients/patient-profile.model';
import { DoctorSlot } from '../schedules/doctor-slot.model';
import { PaymentTransaction } from '../payments/payment-transaction.model';
import { AuditLog } from '../audit/audit-log.model';
import { ZoomMeeting } from './zoom-meeting.model';
import {
  createZoomClient,
  isZoomConfigured,
  loadZoomConfig,
  resolveZoomHostEmail,
  type ZoomClient,
  type ZoomConfig,
  type ZoomMeetingSnapshot,
} from './zoom-client';

/**
 * Zoom consultation domain service (Prompt 34E).
 *
 * Rules enforced here, never on the client:
 * - only the assigned doctor may create a meeting or read a host start link;
 * - only the owning patient and the assigned doctor may read the consultation;
 * - a meeting needs a CONFIRMED appointment with a verified `paid` payment;
 * - one live meeting per appointment (unique partial index + reservation);
 * - the meeting follows the appointment's real slot time, and is retired
 *   instead of left live when the appointment is cancelled or rescheduled and
 *   Zoom cannot be updated;
 * - the host `start_url` is fetched from Zoom on demand and returned only from
 *   `getStartLink`, never through `getConsultation`.
 */

const TERMINAL_APPOINTMENT_STATUSES = new Set(['CANCELLED', 'NO_SHOW', 'COMPLETED']);
/** Patient join window: 30 minutes before the slot until an hour after it ends. */
const JOIN_EARLY_MS = 30 * 60_000;
const JOIN_LATE_MS = 60 * 60_000;
/** The host may open the meeting up to two hours before the slot. */
const HOST_START_EARLY_MS = 120 * 60_000;
/** How long a second creator waits for an in-flight reservation. */
const CREATION_WAIT_MS = 3_000;
const CREATION_POLL_MS = 50;
/** A reservation older than this is assumed abandoned and is released. */
const STALE_CREATION_MS = 5 * 60_000;
const MIN_DURATION_MINUTES = 1;
const MAX_DURATION_MINUTES = 1440;

export type ConsultationState =
  | 'none'
  | 'creating'
  | 'upcoming'
  | 'waiting'
  | 'in_progress'
  | 'ended'
  | 'stale'
  | 'cancelled';

export type ConsultationMeetingDto = {
  zoomMeetingId: string;
  topic: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  timezone: string;
  /** Participant link. Null once the meeting is retired — never joinable again. */
  joinUrl: string | null;
  zoomStatus: 'waiting' | 'started' | 'finished' | null;
  createdAt: string;
};

export type ConsultationDto = {
  appointment: {
    id: string;
    status: string;
    appointmentDate: string;
    startsAt: string | null;
    endsAt: string | null;
    timezone: string;
  };
  meeting: ConsultationMeetingDto | null;
  state: ConsultationState;
  permissions: { canCreate: boolean; canStart: boolean; canJoin: boolean };
  eligibility: { eligible: boolean; confirmed: boolean; paymentVerified: boolean; reason: string | null };
  setup: { configured: boolean; hostReady: boolean };
  notice: string | null;
};

export type ConsultationOptions = {
  requestId?: string;
  /** Injectable for tests; defaults to a client built from the server env. */
  client?: ZoomClient;
};

type MeetingRecord = {
  _id: mongoose.Types.ObjectId;
  appointmentId: mongoose.Types.ObjectId;
  zoomMeetingId?: string | null;
  joinUrl?: string | null;
  topic?: string | null;
  hostEmail?: string | null;
  scheduledStartsAt: Date;
  scheduledEndsAt: Date;
  durationMinutes: number;
  timezone: string;
  status: string;
  zoomStatus?: 'waiting' | 'started' | 'finished' | null;
  active: boolean;
  createdAt: Date;
};

type AppointmentRecord = {
  _id: mongoose.Types.ObjectId;
  slotId: mongoose.Types.ObjectId;
  patientId: mongoose.Types.ObjectId;
  doctorId: mongoose.Types.ObjectId;
  appointmentDate: string;
  serialNumber: number;
  status: string;
  consultationFeeMinor?: number | null;
};

type SlotTimes = { startsAt: Date; endsAt: Date };

type Eligibility = {
  eligible: boolean;
  confirmed: boolean;
  paymentVerified: boolean;
  reason: string | null;
};

type SetupContext = {
  config: ZoomConfig | null;
  configured: boolean;
  hostReady: boolean;
  error: AppError | null;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 11000;
}

async function loadAuthorizedAppointment(auth: AuthContext, appointmentId: string): Promise<{
  appointment: AppointmentRecord;
  /** Zoom host mapping key; only known when the caller is the assigned doctor. */
  callerDoctorCode: string | null;
}> {
  if (!mongoose.isValidObjectId(appointmentId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  }

  const appointment = await Appointment.findById(appointmentId).lean() as unknown as AppointmentRecord | null;
  if (!appointment) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');

  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).select('_id').lean();
    if (!profile || String(profile._id) !== String(appointment.patientId)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only open consultations for your own appointments.');
    }
    return { appointment, callerDoctorCode: null };
  }

  if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).select('_id doctorCode').lean();
    if (!profile || String(profile._id) !== String(appointment.doctorId)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only open consultations for your assigned appointments.');
    }
    return { appointment, callerDoctorCode: profile.doctorCode };
  }

  // Admin and receptionist can manage appointments and payments, but a video
  // consultation is private clinical contact between the patient and doctor.
  throw new AppError(403, 'FORBIDDEN', 'Private consultation details are not available to this role.');
}

async function loadSlotTimes(appointment: AppointmentRecord): Promise<SlotTimes | null> {
  const slotId = String(appointment.slotId ?? '');
  if (!slotId || !mongoose.isValidObjectId(slotId)) return null;
  const slot = await DoctorSlot.findById(slotId).select('startsAt endsAt').lean();
  if (!slot) return null;
  return { startsAt: new Date(slot.startsAt), endsAt: new Date(slot.endsAt) };
}

function durationBetween(times: SlotTimes): number {
  const minutes = Math.round((times.endsAt.getTime() - times.startsAt.getTime()) / 60_000);
  if (!Number.isFinite(minutes)) return MIN_DURATION_MINUTES;
  return Math.min(MAX_DURATION_MINUTES, Math.max(MIN_DURATION_MINUTES, minutes));
}

async function evaluateEligibility(appointment: AppointmentRecord): Promise<Eligibility> {
  const confirmed = appointment.status === 'CONFIRMED';
  const feePayable = typeof appointment.consultationFeeMinor === 'number' && appointment.consultationFeeMinor > 0;
  const paid = await PaymentTransaction
    .findOne({ appointmentId: appointment._id, status: 'paid' })
    .select('_id')
    .lean();
  // A fee-free appointment never passes through the gateway, so there is
  // nothing to verify — BOOKED is its final, payable state.
  const paymentVerified = !feePayable || Boolean(paid);
  // Paid appointments must be CONFIRMED by the payment callback; free ones
  // stay BOOKED forever and would otherwise never be able to consult.
  const stateOk = confirmed || (!feePayable && appointment.status === 'BOOKED');

  if (TERMINAL_APPOINTMENT_STATUSES.has(appointment.status)) {
    return { eligible: false, confirmed, paymentVerified, reason: 'This consultation is closed.' };
  }
  if (!stateOk) {
    return {
      eligible: false,
      confirmed,
      paymentVerified,
      reason: 'The appointment must be confirmed before a video consultation can be created.',
    };
  }
  if (!paymentVerified) {
    return {
      eligible: false,
      confirmed,
      paymentVerified,
      reason: 'The consultation fee must be paid and verified before a video consultation can be created.',
    };
  }
  return { eligible: true, confirmed, paymentVerified, reason: null };
}

/**
 * Reads the Zoom configuration and resolves the host for the ASSIGNED doctor.
 * Both the credential check and the host mapping are reported as booleans here
 * so a read can explain the setup problem, while create/start throw the
 * underlying AppError so the caller sees one clear setup message.
 */
async function loadSetup(appointment: AppointmentRecord, callerDoctorCode: string | null): Promise<SetupContext> {
  let config: ZoomConfig;
  try {
    config = loadZoomConfig();
  } catch (error) {
    if (error instanceof AppError) {
      return { config: null, configured: false, hostReady: false, error };
    }
    throw error;
  }

  const configured = isZoomConfigured(config);
  if (!configured) {
    return {
      config,
      configured: false,
      hostReady: false,
      error: new AppError(
        503,
        'ZOOM_CREDENTIALS_MISSING',
        'Zoom credentials are not configured. Set ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID and ZOOM_CLIENT_SECRET on the server.',
      ),
    };
  }

  const doctorCode = callerDoctorCode
    ?? (await DoctorProfile.findById(appointment.doctorId).select('doctorCode').lean())?.doctorCode
    ?? null;
  if (!doctorCode) {
    return {
      config,
      configured: true,
      hostReady: false,
      error: new AppError(503, 'ZOOM_HOST_NOT_CONFIGURED', 'The assigned doctor has no Zoom host mapping.'),
    };
  }

  try {
    resolveZoomHostEmail(config, doctorCode);
    return { config, configured: true, hostReady: true, error: null };
  } catch (error) {
    return {
      config,
      configured: true,
      hostReady: false,
      error: error instanceof AppError
        ? error
        : new AppError(503, 'ZOOM_HOST_NOT_CONFIGURED', 'No Zoom host account is configured for this doctor.'),
    };
  }
}

function requireUsableSetup(setup: SetupContext, doctorCode: string | null): ZoomConfig {
  if (setup.error) throw setup.error;
  if (!setup.config || !setup.configured) {
    throw new AppError(
      503,
      'ZOOM_CREDENTIALS_MISSING',
      'Zoom credentials are not configured. Set ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID and ZOOM_CLIENT_SECRET on the server.',
    );
  }
  if (!setup.hostReady) {
    throw new AppError(
      503,
      'ZOOM_HOST_NOT_CONFIGURED',
      `No Zoom host account is configured for doctor ${doctorCode ?? 'unknown'}. Add the doctor to ZOOM_DOCTOR_HOST_MAP or set ZOOM_DEFAULT_HOST_EMAIL.`,
    );
  }
  return setup.config;
}

async function findLatestMeeting(appointmentId: mongoose.Types.ObjectId): Promise<MeetingRecord | null> {
  const record = await ZoomMeeting
    .findOne({ appointmentId })
    .sort({ createdAt: -1 })
    .lean() as unknown as MeetingRecord | null;
  return record;
}

async function findActiveMeeting(appointmentId: mongoose.Types.ObjectId): Promise<MeetingRecord | null> {
  const record = await ZoomMeeting
    .findOne({ appointmentId, active: true })
    .sort({ createdAt: -1 })
    .lean() as unknown as MeetingRecord | null;
  return record;
}

function hasDrift(record: MeetingRecord, times: SlotTimes): boolean {
  return record.scheduledStartsAt.getTime() !== times.startsAt.getTime()
    || record.scheduledEndsAt.getTime() !== times.endsAt.getTime();
}

/**
 * Retires a meeting so it can never be joined again: the local row stops being
 * `active` (freeing the one-meeting-per-appointment index) and, for meetings
 * that must not stay live on Zoom, the Zoom meeting is deleted best-effort.
 */
async function retireMeeting(
  record: MeetingRecord,
  status: 'ended' | 'cancelled' | 'stale' | 'failed',
  client?: ZoomClient,
): Promise<MeetingRecord> {
  const updated = await ZoomMeeting
    .findOneAndUpdate({ _id: record._id, active: true }, { $set: { active: false, status } }, { new: true })
    .lean() as unknown as MeetingRecord | null;
  const target = updated ?? record;

  if (target.zoomMeetingId && (status === 'cancelled' || status === 'stale')) {
    try {
      await (client ?? createZoomClient()).deleteMeeting(target.zoomMeetingId);
    } catch {
      // Best effort: the local row is already retired, so CareFlow will not
      // hand out this meeting's links even if Zoom is unreachable.
    }
  }
  return { ...target, active: false, status };
}

/**
 * Re-aligns a live meeting with the appointment's current slot after a
 * reschedule. If Zoom cannot be updated, the meeting is retired rather than
 * left live at the wrong time.
 */
async function resyncSchedule(
  record: MeetingRecord,
  times: SlotTimes,
  client?: ZoomClient,
): Promise<{ record: MeetingRecord; notice: string | null }> {
  const durationMinutes = durationBetween(times);

  try {
    const zoomClient = client ?? createZoomClient();
    if (!record.zoomMeetingId) throw new AppError(409, 'ZOOM_MEETING_MISSING', 'This meeting has no Zoom meeting id.');
    await zoomClient.updateMeetingTime(record.zoomMeetingId, {
      startsAt: times.startsAt,
      durationMinutes,
      timezone: HOSPITAL_TIMEZONE,
    });
    const updated = await ZoomMeeting
      .findOneAndUpdate(
        { _id: record._id },
        {
          $set: {
            scheduledStartsAt: times.startsAt,
            scheduledEndsAt: times.endsAt,
            durationMinutes,
            lastSyncedAt: new Date(),
          },
        },
        { new: true },
      )
      .lean() as unknown as MeetingRecord | null;
    return {
      record: updated ?? { ...record, scheduledStartsAt: times.startsAt, scheduledEndsAt: times.endsAt, durationMinutes },
      notice: 'The consultation time was updated to match the rescheduled appointment.',
    };
  } catch {
    const retired = await retireMeeting(record, 'stale', client);
    return {
      record: retired,
      notice: 'The appointment time changed and the Zoom meeting could not be updated. Create a new meeting for this appointment.',
    };
  }
}

/** Best-effort status refresh; a read must never fail because Zoom is down. */
async function syncZoomStatus(
  record: MeetingRecord,
  client: ZoomClient,
): Promise<{ record: MeetingRecord; notice: string | null }> {
  try {
    const snapshot = await client.getMeeting(record.zoomMeetingId!);
    const patch: Record<string, unknown> = { lastSyncedAt: new Date() };
    if (snapshot.status) patch.zoomStatus = snapshot.status;
    if (snapshot.joinUrl) patch.joinUrl = snapshot.joinUrl;
    if (snapshot.status === 'started') patch.status = 'started';
    if (snapshot.status === 'finished') patch.status = 'ended';
    const updated = await ZoomMeeting
      .findOneAndUpdate({ _id: record._id }, { $set: patch }, { new: true })
      .lean() as unknown as MeetingRecord | null;
    return { record: updated ?? { ...record, ...patch } as MeetingRecord, notice: null };
  } catch (error) {
    if (error instanceof AppError && error.code === 'ZOOM_MEETING_MISSING') {
      const retired = await retireMeeting(record, 'stale');
      return {
        record: retired,
        notice: 'Zoom no longer has this meeting. Create a new meeting for this appointment.',
      };
    }
    // Timeout, rejection or missing credentials: keep the local state.
    return { record, notice: null };
  }
}

async function writeAudit(
  auth: AuthContext,
  action: string,
  resourceId: string,
  summary: Record<string, unknown>,
  requestId?: string,
): Promise<void> {
  try {
    await AuditLog.create({
      actorUserId: auth.userId,
      action,
      resourceType: 'zoom-meeting',
      resourceId,
      summary,
      requestId,
    });
  } catch {
    // Auditing must never break a consultation action.
  }
}

function computeState(
  record: MeetingRecord | null,
  appointment: AppointmentRecord,
  now: Date,
): ConsultationState {
  if (!record) return 'none';
  if (record.status === 'stale') return 'stale';
  if (record.status === 'creating') return 'creating';
  if (record.status === 'failed') return 'none';
  if (record.status === 'cancelled') return 'cancelled';
  if (record.status === 'ended') return 'ended';
  if (appointment.status === 'CANCELLED' || appointment.status === 'NO_SHOW') return 'cancelled';
  if (appointment.status === 'COMPLETED') return 'ended';
  if (now.getTime() < record.scheduledStartsAt.getTime() - JOIN_EARLY_MS) return 'upcoming';
  if (now.getTime() > record.scheduledEndsAt.getTime() + JOIN_LATE_MS) return 'ended';
  if (record.status === 'started' || record.zoomStatus === 'started') return 'in_progress';
  return 'waiting';
}

function buildMeetingDto(record: MeetingRecord | null): ConsultationMeetingDto | null {
  if (!record || !record.zoomMeetingId) return null;
  return {
    zoomMeetingId: record.zoomMeetingId,
    topic: record.topic ?? '',
    startsAt: record.scheduledStartsAt.toISOString(),
    endsAt: record.scheduledEndsAt.toISOString(),
    durationMinutes: record.durationMinutes,
    timezone: record.timezone,
    joinUrl: record.active ? (record.joinUrl ?? null) : null,
    zoomStatus: record.zoomStatus ?? null,
    createdAt: record.createdAt.toISOString(),
  };
}

function buildConsultation(params: {
  appointment: AppointmentRecord;
  record: MeetingRecord | null;
  slotTimes: SlotTimes | null;
  eligibility: Eligibility;
  setup: SetupContext;
  notice: string | null;
  isDoctor: boolean;
  now: Date;
}): ConsultationDto {
  const { appointment, record, slotTimes, eligibility, setup, notice, isDoctor, now } = params;

  const startsAt = record?.scheduledStartsAt ?? slotTimes?.startsAt ?? null;
  const endsAt = record?.scheduledEndsAt ?? slotTimes?.endsAt ?? null;
  const state = computeState(record, appointment, now);

  const liveMeeting = Boolean(record && record.active && record.zoomMeetingId);
  const withinHostWindow = Boolean(
    startsAt && endsAt
    && now.getTime() >= startsAt.getTime() - HOST_START_EARLY_MS
    && now.getTime() <= endsAt.getTime() + JOIN_LATE_MS,
  );

  return {
    appointment: {
      id: String(appointment._id),
      status: appointment.status,
      appointmentDate: appointment.appointmentDate,
      startsAt: startsAt ? startsAt.toISOString() : null,
      endsAt: endsAt ? endsAt.toISOString() : null,
      timezone: HOSPITAL_TIMEZONE,
    },
    meeting: buildMeetingDto(record),
    state,
    permissions: {
      canCreate: isDoctor && eligibility.eligible && setup.configured && setup.hostReady && !(record && record.active),
      canStart: isDoctor && eligibility.eligible && setup.configured && setup.hostReady
        && liveMeeting && withinHostWindow && state !== 'stale',
      canJoin: Boolean(liveMeeting && (state === 'waiting' || state === 'in_progress')),
    },
    eligibility,
    setup: { configured: setup.configured, hostReady: setup.hostReady },
    notice,
  };
}

function meetingTopic(appointment: AppointmentRecord): string {
  return `CareFlow Consultation — ${appointment.appointmentDate}`;
}

/**
 * Read path. Refreshes schedule/status on the way, but never throws because
 * Zoom is unreachable: the caller always gets the locally known truth.
 */
export async function getConsultation(
  auth: AuthContext,
  appointmentId: string,
  options: ConsultationOptions = {},
): Promise<ConsultationDto> {
  const { appointment, callerDoctorCode } = await loadAuthorizedAppointment(auth, appointmentId);
  const eligibility = await evaluateEligibility(appointment);
  const setup = await loadSetup(appointment, callerDoctorCode);
  const slotTimes = await loadSlotTimes(appointment);
  const isDoctor = auth.role === 'doctor';
  const now = new Date();
  let notice = setup.error && setup.error.code === 'ZOOM_CONFIGURATION_INVALID' ? setup.error.message : null;

  let record = await findLatestMeeting(appointment._id);

  // An abandoned reservation must not block the UI forever.
  if (record && record.active && record.status === 'creating'
    && now.getTime() - record.createdAt.getTime() > STALE_CREATION_MS) {
    record = await retireMeeting(record, 'failed');
  }

  // A closed consultation must not leave a joinable meeting behind.
  if (record && record.active && TERMINAL_APPOINTMENT_STATUSES.has(appointment.status)) {
    record = await retireMeeting(record, appointment.status === 'COMPLETED' ? 'ended' : 'cancelled', options.client);
  }

  const client = options.client ?? (setup.configured && setup.config ? createZoomClient(setup.config) : null);

  // Reschedule handling: follow the appointment, or retire the meeting.
  if (record && record.active && record.zoomMeetingId && slotTimes && hasDrift(record, slotTimes)) {
    const resynced = await resyncSchedule(record, slotTimes, client ?? undefined);
    record = resynced.record;
    if (resynced.notice) notice = resynced.notice;
  }

  // Live status refresh only while the meeting can actually be joined.
  if (record && record.active && record.zoomMeetingId && client) {
    const windowOpen = now.getTime() >= record.scheduledStartsAt.getTime() - JOIN_EARLY_MS
      && now.getTime() <= record.scheduledEndsAt.getTime() + JOIN_LATE_MS;
    if (windowOpen) {
      const synced = await syncZoomStatus(record, client);
      record = synced.record;
      if (synced.notice) notice = synced.notice;
    }
  }

  return buildConsultation({ appointment, record, slotTimes, eligibility, setup, notice, isDoctor, now });
}

/**
 * Doctor-only, idempotent creation. A reservation row is written first so that
 * concurrent callers collide on the unique active-meeting index instead of
 * creating two Zoom meetings.
 */
export async function createConsultation(
  auth: AuthContext,
  appointmentId: string,
  options: ConsultationOptions = {},
): Promise<{ consultation: ConsultationDto; created: boolean }> {
  authorize(auth, 'doctor');
  const { appointment, callerDoctorCode } = await loadAuthorizedAppointment(auth, appointmentId);

  const eligibility = await evaluateEligibility(appointment);
  if (!eligibility.eligible) {
    const code = eligibility.confirmed ? 'PAYMENT_NOT_VERIFIED' : 'APPOINTMENT_NOT_CONFIRMED';
    throw new AppError(409, code, eligibility.reason ?? 'This appointment cannot host a video consultation.');
  }

  const setup = await loadSetup(appointment, callerDoctorCode);
  const config = requireUsableSetup(setup, callerDoctorCode);
  const client = options.client ?? createZoomClient(config);

  const slotTimes = await loadSlotTimes(appointment);
  if (!slotTimes) {
    throw new AppError(409, 'APPOINTMENT_HAS_NO_SCHEDULE', 'This appointment has no scheduled time, so a consultation cannot be created.');
  }

  const durationMinutes = durationBetween(slotTimes);
  const topic = meetingTopic(appointment);
  const hostEmail = resolveZoomHostEmail(config, callerDoctorCode ?? '');

  let record = await findActiveMeeting(appointment._id);

  if (record && record.zoomMeetingId) {
    if (hasDrift(record, slotTimes)) {
      const resynced = await resyncSchedule(record, slotTimes, client);
      if (resynced.record.active) {
        return {
          consultation: buildConsultation({
            appointment, record: resynced.record, slotTimes, eligibility, setup,
            notice: resynced.notice, isDoctor: true, now: new Date(),
          }),
          created: false,
        };
      }
      // Retired as stale: fall through and create a replacement.
      record = null;
    } else {
      return {
        consultation: buildConsultation({
          appointment, record, slotTimes, eligibility, setup, notice: null, isDoctor: true, now: new Date(),
        }),
        created: false,
      };
    }
  } else if (record) {
    // Another request is creating the meeting right now: wait for it instead of
    // starting a second one.
    const completed = await waitForActiveMeeting(appointment._id, CREATION_WAIT_MS);
    if (completed) {
      return {
        consultation: buildConsultation({
          appointment, record: completed, slotTimes, eligibility, setup, notice: null, isDoctor: true, now: new Date(),
        }),
        created: false,
      };
    }
    const stillPending = await findActiveMeeting(appointment._id);
    if (stillPending) {
      throw new AppError(409, 'MEETING_CREATION_IN_PROGRESS', 'A meeting is already being created for this appointment. Please try again in a moment.');
    }
    record = null;
  }

  let reservation: MeetingRecord | null = null;
  for (let attempt = 0; attempt < 2 && !reservation; attempt += 1) {
    try {
      reservation = await ZoomMeeting.create({
        appointmentId: appointment._id,
        doctorId: appointment.doctorId,
        patientId: appointment.patientId,
        status: 'creating',
        active: true,
        scheduledStartsAt: slotTimes.startsAt,
        scheduledEndsAt: slotTimes.endsAt,
        durationMinutes,
        timezone: HOSPITAL_TIMEZONE,
        topic,
      }) as unknown as MeetingRecord;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      const winner = await findActiveMeeting(appointment._id);
      if (winner?.zoomMeetingId) {
        return {
          consultation: buildConsultation({
            appointment, record: winner, slotTimes, eligibility, setup, notice: null, isDoctor: true, now: new Date(),
          }),
          created: false,
        };
      }
      if (!winner) continue; // the winner finished and retired between calls
      await waitForActiveMeeting(appointment._id, CREATION_WAIT_MS);
      const settled = await findActiveMeeting(appointment._id);
      if (settled?.zoomMeetingId) {
        return {
          consultation: buildConsultation({
            appointment, record: settled, slotTimes, eligibility, setup, notice: null, isDoctor: true, now: new Date(),
          }),
          created: false,
        };
      }
      throw new AppError(409, 'MEETING_CREATION_IN_PROGRESS', 'A meeting is already being created for this appointment. Please try again in a moment.');
    }
  }

  if (!reservation) {
    throw new AppError(409, 'MEETING_CREATION_IN_PROGRESS', 'A meeting is already being created for this appointment. Please try again in a moment.');
  }

  let snapshot: ZoomMeetingSnapshot;
  try {
    snapshot = await client.createMeeting({
      hostEmail,
      topic,
      agenda: `CareFlow video consultation for appointment ${appointment.appointmentDate}.`,
      startsAt: slotTimes.startsAt,
      durationMinutes,
      timezone: HOSPITAL_TIMEZONE,
    });
  } catch (error) {
    // Release the reservation so a corrected configuration can retry.
    await ZoomMeeting.updateOne({ _id: reservation._id, active: true }, { $set: { active: false, status: 'failed' } });
    throw error;
  }

  const created = await ZoomMeeting
    .findOneAndUpdate(
      { _id: reservation._id },
      {
        $set: {
          zoomMeetingId: snapshot.meetingId,
          joinUrl: snapshot.joinUrl,
          topic: snapshot.topic || topic,
          hostEmail,
          zoomStatus: snapshot.status ?? 'waiting',
          status: 'scheduled',
          lastSyncedAt: new Date(),
        },
      },
      { new: true },
    )
    .lean() as unknown as MeetingRecord | null;
  if (!created) throw new AppError(500, 'INTERNAL_ERROR', 'The consultation could not be saved. Please try again.');

  await writeAudit(auth, 'zoom.meeting.created', String(created._id), {
    appointmentId: String(appointment._id),
    zoomMeetingId: created.zoomMeetingId,
  }, options.requestId);

  return {
    consultation: buildConsultation({
      appointment, record: created, slotTimes, eligibility, setup, notice: null, isDoctor: true, now: new Date(),
    }),
    created: true,
  };
}

/**
 * Doctor-only host start link. Zoom rotates `start_url` every two hours, so it
 * is always fetched fresh and returned only from this action — it is never
 * stored and never part of the consultation read payload.
 */
export async function getStartLink(
  auth: AuthContext,
  appointmentId: string,
  options: ConsultationOptions = {},
): Promise<{ startUrl: string; consultation: ConsultationDto }> {
  authorize(auth, 'doctor');
  const { appointment, callerDoctorCode } = await loadAuthorizedAppointment(auth, appointmentId);

  const eligibility = await evaluateEligibility(appointment);
  if (!eligibility.eligible) {
    const code = eligibility.confirmed ? 'PAYMENT_NOT_VERIFIED' : 'APPOINTMENT_NOT_CONFIRMED';
    throw new AppError(409, code, eligibility.reason ?? 'This appointment cannot host a video consultation.');
  }

  const setup = await loadSetup(appointment, callerDoctorCode);
  const config = requireUsableSetup(setup, callerDoctorCode);
  const client = options.client ?? createZoomClient(config);

  let record = await findActiveMeeting(appointment._id);
  const meetingId = record?.zoomMeetingId ?? null;
  if (!record || !meetingId) {
    throw new AppError(404, 'ZOOM_MEETING_NOT_FOUND', 'Create the Zoom meeting before starting the consultation.');
  }

  const slotTimes = await loadSlotTimes(appointment);
  const now = new Date();
  if (slotTimes && hasDrift(record, slotTimes)) {
    const resynced = await resyncSchedule(record, slotTimes, client);
    if (!resynced.record.active) {
      throw new AppError(409, 'ZOOM_MEETING_STALE', resynced.notice ?? 'The meeting could not be updated for the new appointment time.');
    }
    record = resynced.record;
  }

  const startsAt = record.scheduledStartsAt.getTime();
  const endsAt = record.scheduledEndsAt.getTime();
  if (now.getTime() < startsAt - HOST_START_EARLY_MS) {
    throw new AppError(409, 'CONSULTATION_WINDOW_CLOSED', 'The consultation window has not opened yet.');
  }
  if (now.getTime() > endsAt + JOIN_LATE_MS) {
    throw new AppError(409, 'CONSULTATION_WINDOW_CLOSED', 'This consultation window has passed.');
  }

  const snapshot = await client.getMeeting(meetingId);
  if (!snapshot.startUrl) {
    throw new AppError(502, 'ZOOM_INVALID_RESPONSE', 'Zoom did not return a host start link for this meeting.');
  }

  const refreshed = await applySnapshot(record, snapshot);
  await writeAudit(auth, 'zoom.consultation.start_link_issued', String(record._id), {
    appointmentId: String(appointment._id),
    zoomMeetingId: meetingId,
  }, options.requestId);

  return {
    startUrl: snapshot.startUrl,
    consultation: buildConsultation({
      appointment, record: refreshed, slotTimes, eligibility, setup, notice: null, isDoctor: true, now,
    }),
  };
}

async function applySnapshot(record: MeetingRecord, snapshot: ZoomMeetingSnapshot): Promise<MeetingRecord> {
  const patch: Record<string, unknown> = { lastSyncedAt: new Date() };
  if (snapshot.status) patch.zoomStatus = snapshot.status;
  if (snapshot.joinUrl) patch.joinUrl = snapshot.joinUrl;
  if (snapshot.status === 'started') patch.status = 'started';
  if (snapshot.status === 'finished') patch.status = 'ended';

  const updated = await ZoomMeeting
    .findOneAndUpdate({ _id: record._id }, { $set: patch }, { new: true })
    .lean() as unknown as MeetingRecord | null;
  return updated ?? ({ ...record, ...patch } as MeetingRecord);
}

/** Polls an in-flight reservation until it completes, fails, or times out. */
async function waitForActiveMeeting(
  appointmentId: mongoose.Types.ObjectId,
  timeoutMs: number,
): Promise<MeetingRecord | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const record = await findActiveMeeting(appointmentId);
    if (!record) return null;
    if (record.zoomMeetingId) return record;
    if (Date.now() - record.createdAt.getTime() > STALE_CREATION_MS) {
      await ZoomMeeting.updateOne({ _id: record._id, active: true }, { $set: { active: false, status: 'failed' } });
      return null;
    }
    if (Date.now() >= deadline) return null;
    await sleep(CREATION_POLL_MS);
  }
}
