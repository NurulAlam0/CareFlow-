import { hospitalDayRange, toHospitalWallTime } from '@/lib/hospital-timezone';
import { AppError } from '../../errors/app-error';
import { AuditLog } from '../audit/audit-log.model';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import { DoctorSchedule } from './doctor-schedule.model';
import { DoctorSlot } from './doctor-slot.model';
import { ScheduleException } from './schedule-exception.model';
import type { GenerateSlotsInput } from './slot-generation.validation';

type Actor = { userId: string; role: string };

/** Inclusive cap on one generation request, so a runaway range cannot flood the collection. */
export const MAX_GENERATION_DAYS = 31;

const DAY_MS = 24 * 60 * 60 * 1000;

function isDuplicateKey(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 11000;
}

function toMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

/**
 * Doctor actors resolve their own profile so ownership can be enforced
 * server-side; Admin actors pass through with no profile constraint.
 * Returns the actor's own DoctorProfile id, or `null` for Admin.
 */
async function requireOwnProfile(actor: Actor): Promise<string | null> {
  if (actor.role !== 'doctor') return null;
  const own = await DoctorProfile.findOne({ userId: actor.userId }).lean();
  if (!own) throw new AppError(403, 'FORBIDDEN', 'You do not have a doctor profile to manage.');
  return String(own._id);
}

/** Weekday (0 = Sunday … 6 = Saturday) of a hospital-local calendar date (`YYYY-MM-DD`). */
function weekdayOfWallDate(wallDate: string): number {
  const [year, month, day] = wallDate.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/**
 * POST /api/v1/doctors/:id/slots/generate — materializes bookable slots from
 * the doctor's active weekly schedules for an inclusive hospital-local date
 * window:
 *
 * - weekdays and dates are interpreted in the hospital timezone (never the
 *   server's or browser's zone) and stored as UTC BSON Dates;
 * - working hours are split into `slotMinutes` chunks that never extend past
 *   `endTime` (schedules are same-day only, so no slot crosses midnight);
 * - chunks overlapping a schedule break or a ScheduleException are skipped
 *   (`blocked`) and never created;
 * - writes are `upsert`s guarded by the unique `{ doctorId, startsAt }`
 *   index with `$setOnInsert` only, so repeated generation is idempotent and
 *   an existing slot — whatever its status — is never modified: a BOOKED
 *   slot is never reset to AVAILABLE and its `appointmentId` is never touched;
 * - stale slots (previously generated, no longer valid, still AVAILABLE with
 *   no appointment) are removed so schedule/exception changes reconcile;
 *   booked or appointment-linked slots are never deleted.
 */
export async function generateSlots(doctorId: string, input: GenerateSlotsInput, actor: Actor, requestId?: string) {
  const profile = await DoctorProfile.findById(doctorId).lean();
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');

  const ownProfileId = await requireOwnProfile(actor);
  if (ownProfileId && ownProfileId !== String(profile._id)) {
    throw new AppError(403, 'FORBIDDEN', 'You can only generate slots for your own schedule.');
  }
  if (!profile.isActive) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Slots can only be generated for active doctor profiles.');
  }

  const rangeStart = hospitalDayRange(input.fromDate);
  const rangeEnd = hospitalDayRange(input.toDate);
  if (!rangeStart || !rangeEnd) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Please supply valid from and to dates.');
  }
  if (rangeStart.startsAt.getTime() > rangeEnd.startsAt.getTime()) {
    throw new AppError(422, 'VALIDATION_ERROR', 'fromDate must not be after toDate.');
  }
  const days = Math.round((rangeEnd.startsAt.getTime() - rangeStart.startsAt.getTime()) / DAY_MS) + 1;
  if (days > MAX_GENERATION_DAYS) {
    throw new AppError(422, 'VALIDATION_ERROR', `Generation ranges are limited to ${MAX_GENERATION_DAYS} days.`);
  }

  const schedules = await DoctorSchedule.find({ doctorId: profile._id, isActive: true }).lean();
  const scheduleByWeekday = new Map<number, (typeof schedules)[number]>(schedules.map((item) => [item.weekday, item]));

  // Exceptions overlapping the requested window (an exception may start
  // before the window and still block slots inside it).
  const exceptions = await ScheduleException.find({
    doctorId: profile._id,
    startsAt: { $lt: rangeEnd.endsAt },
    endsAt: { $gt: rangeStart.startsAt },
  }).lean();

  let generated = 0;
  let existing = 0;
  let blocked = 0;
  const validStarts = new Set<number>();

  for (let dayOffset = 0; dayOffset < days; dayOffset += 1) {
    // Full days are safe: Asia/Dhaka has no daylight saving time.
    const dayStart = rangeStart.startsAt.getTime() + dayOffset * DAY_MS;
    const schedule = scheduleByWeekday.get(weekdayOfWallDate(toHospitalWallTime(new Date(dayStart))));
    if (!schedule) continue; // no schedule for this weekday → no slots

    const windowStart = dayStart + toMinutes(schedule.startTime) * 60_000;
    const windowEnd = dayStart + toMinutes(schedule.endTime) * 60_000;
    const breaks = (schedule.breaks ?? []).map((item) => ({
      start: dayStart + toMinutes(item.startTime) * 60_000,
      end: dayStart + toMinutes(item.endTime) * 60_000,
    }));
    const duration = schedule.slotMinutes * 60_000;

    // Whole slots only: the loop stops before any chunk would pass endTime,
    // so partial remainders are not materialized and nothing lies outside
    // the working hours.
    for (let startsAt = windowStart; startsAt + duration <= windowEnd; startsAt += duration) {
      const endsAt = startsAt + duration;
      const inBreak = breaks.some((item) => startsAt < item.end && endsAt > item.start);
      const inException = exceptions.some(
        (item) => startsAt < item.endsAt.getTime() && endsAt > item.startsAt.getTime(),
      );
      if (inBreak || inException) {
        blocked += 1;
        continue;
      }

      validStarts.add(startsAt);
      try {
        // $setOnInsert only: an existing slot is counted, never rewritten.
        const result = await DoctorSlot.updateOne(
          { doctorId: profile._id, startsAt: new Date(startsAt) },
          { $setOnInsert: { endsAt: new Date(endsAt), status: 'AVAILABLE', appointmentId: null } },
          { upsert: true },
        );
        if (result.upsertedCount > 0) generated += 1;
        else existing += 1;
      } catch (error) {
        // Concurrent upsert race on the unique { doctorId, startsAt } index:
        // the other request created the slot, so it simply exists.
        if (isDuplicateKey(error)) existing += 1;
        else throw error;
      }
    }
  }

  // Reconcile stale slots in the window: previously generated rows that are
  // no longer valid (schedule shortened/moved/deactivated, exception added).
  // The filter only ever matches untouched slots — AVAILABLE with no
  // appointment — so booked slots and appointment history are never deleted.
  const stale = await DoctorSlot.deleteMany({
    doctorId: profile._id,
    startsAt: {
      $gte: rangeStart.startsAt,
      $lt: rangeEnd.endsAt,
      $nin: [...validStarts].map((startsAt) => new Date(startsAt)),
    },
    status: 'AVAILABLE',
    appointmentId: null,
  });

  await AuditLog.create([{
    actorUserId: actor.userId,
    action: 'slots.generated',
    resourceType: 'slot',
    resourceId: String(profile._id),
    summary: { fromDate: input.fromDate, toDate: input.toDate, generated, existing, blocked, removed: stale.deletedCount ?? 0 },
    requestId,
  }]);

  return {
    generation: {
      fromDate: input.fromDate,
      toDate: input.toDate,
      generated,
      existing,
      blocked,
      removed: stale.deletedCount ?? 0,
    },
  };
}
