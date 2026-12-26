import mongoose, { type QueryFilter } from 'mongoose';
import { AppError } from '../../errors/app-error';
import { AuditLog } from '../audit/audit-log.model';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import { DoctorSchedule, type DoctorScheduleDocument } from './doctor-schedule.model';
import type { CreateScheduleInput, UpdateScheduleInput } from './schedule.validation';

type Actor = { userId: string; role: string };

function toMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function isDuplicateKey(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 11000;
}

type ScheduleWindow = {
  startTime: string;
  endTime: string;
  breaks?: { startTime: string; endTime: string }[];
};

/**
 * Full cross-field validation of a working window: start before end, every
 * break inside the working hours, and no two breaks overlapping. Used on the
 * merged (stored + supplied) values so PATCH is checked exactly like POST.
 */
function assertWindowValid(window: ScheduleWindow): void {
  if (toMinutes(window.startTime) >= toMinutes(window.endTime)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'End time must be after the start time.');
  }
  const breaks = [...(window.breaks ?? [])].sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
  let previousEnd = -1;
  for (const item of breaks) {
    const start = toMinutes(item.startTime);
    const end = toMinutes(item.endTime);
    if (start >= end) throw new AppError(422, 'VALIDATION_ERROR', 'Each break must end after it starts.');
    if (start < toMinutes(window.startTime) || end > toMinutes(window.endTime)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Break periods must fall within the working hours.');
    }
    if (start < previousEnd) throw new AppError(422, 'VALIDATION_ERROR', 'Break periods must not overlap.');
    previousEnd = end;
  }
}

/**
 * A schedule may only be created/updated for an available doctor profile:
 * the profile itself is active (the linked-user/department halves of the
 * availability policy are enforced by the doctor listing/detail endpoints).
 */
function assertProfileAvailable(profile: { isActive?: boolean }): void {
  if (!profile.isActive) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Schedules can only be managed for active doctor profiles.');
  }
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

function shapeSchedule(item: any) {
  return {
    _id: String(item._id),
    doctorId: String(item.doctorId),
    weekday: item.weekday,
    startTime: item.startTime,
    endTime: item.endTime,
    slotMinutes: item.slotMinutes,
    breaks: (item.breaks ?? []).map((item: any) => ({ startTime: item.startTime, endTime: item.endTime })),
    isActive: item.isActive,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

/** Availability check mirroring the doctor profile visibility policy. */
function isProfileAvailable(profile: any): boolean {
  if (!profile?.isActive) return false;
  const user = profile.userId;
  if (!user || typeof user !== 'object' || user.role !== 'doctor' || user.status !== 'active') return false;
  return Array.isArray(profile.departmentIds) && profile.departmentIds.some((department: any) => department?.isActive);
}

/**
 * GET /api/v1/doctors/:id/schedules — Admin sees every schedule of the
 * profile (including inactive rows); everyone else only sees active
 * schedules of a doctor that is available under the patient-facing policy.
 * Patients/Receptionists may read (needed for booking) but never write.
 */
export async function listSchedules(doctorId: string, options: { isAdmin: boolean }) {
  const profile = await DoctorProfile.findById(doctorId)
    .populate('userId', 'fullName email role status')
    .populate('departmentIds', 'name slug isActive')
    .lean();
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');
  if (!options.isAdmin && !isProfileAvailable(profile)) {
    // Not visible to this caller: answer exactly like a missing profile so
    // unavailable doctors' schedules are not discoverable.
    throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');
  }

  const filter: QueryFilter<DoctorScheduleDocument> = { doctorId: profile._id };
  if (!options.isAdmin) filter.isActive = true;
  const items = await DoctorSchedule.find(filter).sort({ weekday: 1, startTime: 1, _id: 1 }).lean();
  return { items: items.map(shapeSchedule) };
}

export async function createSchedule(doctorId: string, input: CreateScheduleInput, actor: Actor, requestId?: string) {
  const profile = await DoctorProfile.findById(doctorId).lean();
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');

  const ownProfileId = await requireOwnProfile(actor);
  if (ownProfileId && ownProfileId !== String(profile._id)) {
    throw new AppError(403, 'FORBIDDEN', 'You can only manage your own schedule.');
  }
  assertProfileAvailable(profile);

  const breaks = input.breaks ?? [];
  const isActive = input.isActive ?? true;
  assertWindowValid({ startTime: input.startTime, endTime: input.endTime, breaks });

  if (isActive) {
    const duplicate = await DoctorSchedule.findOne({ doctorId: profile._id, weekday: input.weekday, isActive: true }).lean();
    if (duplicate) {
      throw new AppError(409, 'DUPLICATE_RESOURCE', 'An active schedule already exists for this doctor and weekday.');
    }
  }

  const session = await mongoose.startSession();
  let createdId = '';
  try {
    await session.withTransaction(async () => {
      const [created] = await DoctorSchedule.create([{
        doctorId: profile._id,
        weekday: input.weekday,
        startTime: input.startTime,
        endTime: input.endTime,
        slotMinutes: input.slotMinutes,
        breaks,
        isActive,
      }], { session });
      await AuditLog.create([{
        actorUserId: actor.userId,
        action: 'schedule.created',
        resourceType: 'schedule',
        resourceId: String(created._id),
        summary: { doctorId: String(profile._id), weekday: input.weekday, startTime: input.startTime, endTime: input.endTime },
        requestId,
      }], { session });
      createdId = String(created._id);
    });
  } catch (error) {
    // The partial unique index backstops the duplicate check under races.
    if (isDuplicateKey(error)) {
      throw new AppError(409, 'DUPLICATE_RESOURCE', 'An active schedule already exists for this doctor and weekday.');
    }
    throw error;
  } finally {
    await session.endSession();
  }
  return getSchedule(createdId);
}

export async function getSchedule(id: string) {
  const schedule = await DoctorSchedule.findById(id).lean();
  if (!schedule) throw new AppError(404, 'NOT_FOUND', 'Schedule was not found.');
  return shapeSchedule(schedule);
}

export async function updateSchedule(id: string, input: UpdateScheduleInput, actor: Actor, requestId?: string) {
  const schedule = await DoctorSchedule.findById(id).lean();
  if (!schedule) throw new AppError(404, 'NOT_FOUND', 'Schedule was not found.');

  const ownProfileId = await requireOwnProfile(actor);
  if (ownProfileId && ownProfileId !== String(schedule.doctorId)) {
    throw new AppError(403, 'FORBIDDEN', 'You can only manage your own schedule.');
  }

  const merged: ScheduleWindow & { weekday: number; slotMinutes: number; isActive: boolean } = {
    weekday: input.weekday ?? schedule.weekday,
    startTime: input.startTime ?? schedule.startTime,
    endTime: input.endTime ?? schedule.endTime,
    slotMinutes: input.slotMinutes ?? schedule.slotMinutes,
    breaks: input.breaks ?? schedule.breaks ?? [],
    isActive: input.isActive ?? schedule.isActive,
  };
  assertWindowValid(merged);

  if (merged.isActive) {
    // Reactivating must respect the one-active-schedule-per-day rule too.
    const profile = await DoctorProfile.findById(schedule.doctorId).lean();
    if (!profile) throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');
    assertProfileAvailable(profile);

    const duplicate = await DoctorSchedule.findOne({
      doctorId: schedule.doctorId,
      weekday: merged.weekday,
      isActive: true,
      _id: { $ne: schedule._id },
    }).lean();
    if (duplicate) {
      throw new AppError(409, 'DUPLICATE_RESOURCE', 'An active schedule already exists for this doctor and weekday.');
    }
  }

  const update: Record<string, unknown> = { ...input };
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const updated = await DoctorSchedule.findByIdAndUpdate(id, { $set: update }, { new: true, runValidators: true, session });
      if (!updated) throw new AppError(404, 'NOT_FOUND', 'Schedule was not found.');
      await AuditLog.create([{
        actorUserId: actor.userId,
        action: 'schedule.updated',
        resourceType: 'schedule',
        resourceId: String(id),
        summary: { changedFields: Object.keys(input), doctorId: String(schedule.doctorId) },
        requestId,
      }], { session });
    });
  } catch (error) {
    if (isDuplicateKey(error)) {
      throw new AppError(409, 'DUPLICATE_RESOURCE', 'An active schedule already exists for this doctor and weekday.');
    }
    throw error;
  } finally {
    await session.endSession();
  }
  return getSchedule(id);
}
