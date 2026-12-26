import mongoose from 'mongoose';
import { hospitalDayRange, parseHospitalInstant } from '@/lib/hospital-timezone';
import { AppError } from '../../errors/app-error';
import { AuditLog } from '../audit/audit-log.model';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import { ScheduleException } from './schedule-exception.model';
import type { CreateBlockedTimeInput, UpdateBlockedTimeInput } from './blocked-time.validation';

type Actor = { userId: string; role: string };
type Period = { startsAt: Date; endsAt: Date };

function assertValidPeriod(period: Period): void {
  if (period.startsAt.getTime() >= period.endsAt.getTime()) {
    throw new AppError(422, 'VALIDATION_ERROR', 'The end of the period must be after its start.');
  }
}

/**
 * Resolves the requested period from hospital-local input. The API never
 * interprets naive times in the server's zone: `hospitalDayRange` and
 * `parseHospitalInstant` convert with the hospital timezone configuration.
 */
function resolveCreatePeriod(input: CreateBlockedTimeInput): Period {
  if (input.fullDay) {
    const range = input.date ? hospitalDayRange(input.date) : null;
    if (!range) throw new AppError(422, 'VALIDATION_ERROR', 'Please supply a valid full-day date.');
    return range;
  }
  const startsAt = input.startsAt ? parseHospitalInstant(input.startsAt) : null;
  const endsAt = input.endsAt ? parseHospitalInstant(input.endsAt) : null;
  if (!startsAt || !endsAt) throw new AppError(422, 'VALIDATION_ERROR', 'Please supply valid start and end date-times.');
  const period = { startsAt, endsAt };
  assertValidPeriod(period);
  return period;
}

/** Merges supplied time fields with the stored period (PATCH keeps unset parts). */
function resolveUpdatePeriod(input: UpdateBlockedTimeInput, stored: Period): Period {
  const touchesTime = input.fullDay !== undefined || input.date !== undefined || input.startsAt !== undefined || input.endsAt !== undefined;
  if (!touchesTime) return stored;
  if (input.fullDay === true) {
    const range = input.date ? hospitalDayRange(input.date) : null;
    if (!range) throw new AppError(422, 'VALIDATION_ERROR', 'Please supply a valid full-day date.');
    return range;
  }
  const startsAt = input.startsAt ? parseHospitalInstant(input.startsAt) : null;
  const endsAt = input.endsAt ? parseHospitalInstant(input.endsAt) : null;
  if (!startsAt || !endsAt) throw new AppError(422, 'VALIDATION_ERROR', 'Please supply valid start and end date-times.');
  const period = { startsAt, endsAt };
  assertValidPeriod(period);
  return period;
}

/**
 * Doctor actors resolve their own profile so ownership can be enforced
 * server-side; Admin actors pass through with no profile constraint.
 */
async function requireOwnProfile(actor: Actor): Promise<string | null> {
  if (actor.role !== 'doctor') return null;
  const own = await DoctorProfile.findOne({ userId: actor.userId }).lean();
  if (!own) throw new AppError(403, 'FORBIDDEN', 'You do not have a doctor profile to manage.');
  return String(own._id);
}

function shapeException(item: any) {
  return {
    _id: String(item._id),
    doctorId: String(item.doctorId),
    startsAt: item.startsAt,
    endsAt: item.endsAt,
    reason: item.reason,
    type: item.type,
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
 * GET /api/v1/doctors/:id/blocked-times — Admin sees every exception of the
 * profile; everyone else (patients/receptionists included) may read the
 * availability information of an available doctor only, else 404.
 */
export async function listBlockedTimes(doctorId: string, options: { isAdmin: boolean }) {
  const profile = await DoctorProfile.findById(doctorId)
    .populate('userId', 'fullName email role status')
    .populate('departmentIds', 'name slug isActive')
    .lean();
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');
  if (!options.isAdmin && !isProfileAvailable(profile)) {
    throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');
  }
  const items = await ScheduleException.find({ doctorId: profile._id }).sort({ startsAt: 1, _id: 1 }).lean();
  return { items: items.map(shapeException) };
}

export async function createBlockedTime(doctorId: string, input: CreateBlockedTimeInput, actor: Actor, requestId?: string) {
  const profile = await DoctorProfile.findById(doctorId).lean();
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');

  const ownProfileId = await requireOwnProfile(actor);
  if (ownProfileId && ownProfileId !== String(profile._id)) {
    throw new AppError(403, 'FORBIDDEN', 'You can only manage exceptions for your own schedule.');
  }
  if (!profile.isActive) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Exceptions can only be managed for active doctor profiles.');
  }
  const period = resolveCreatePeriod(input);

  const session = await mongoose.startSession();
  let createdId = '';
  try {
    await session.withTransaction(async () => {
      const [created] = await ScheduleException.create([{
        doctorId: profile._id,
        startsAt: period.startsAt,
        endsAt: period.endsAt,
        reason: input.reason,
        type: input.type,
      }], { session });
      await AuditLog.create([{
        actorUserId: actor.userId,
        action: 'scheduleException.created',
        resourceType: 'scheduleException',
        resourceId: String(created._id),
        summary: { doctorId: String(profile._id), type: input.type, startsAt: period.startsAt, endsAt: period.endsAt },
        requestId,
      }], { session });
      createdId = String(created._id);
    });
  } finally {
    await session.endSession();
  }
  return getBlockedTime(createdId);
}

export async function getBlockedTime(id: string) {
  const exception = await ScheduleException.findById(id).lean();
  if (!exception) throw new AppError(404, 'NOT_FOUND', 'Blocked period was not found.');
  return shapeException(exception);
}

export async function updateBlockedTime(id: string, input: UpdateBlockedTimeInput, actor: Actor, requestId?: string) {
  const exception = await ScheduleException.findById(id).lean();
  if (!exception) throw new AppError(404, 'NOT_FOUND', 'Blocked period was not found.');

  const ownProfileId = await requireOwnProfile(actor);
  if (ownProfileId && ownProfileId !== String(exception.doctorId)) {
    throw new AppError(403, 'FORBIDDEN', 'You can only manage exceptions for your own schedule.');
  }
  const period = resolveUpdatePeriod(input, { startsAt: exception.startsAt, endsAt: exception.endsAt });

  const update: Record<string, unknown> = { ...input };
  delete update.fullDay;
  delete update.date;
  if (input.fullDay !== undefined || input.date !== undefined || input.startsAt !== undefined || input.endsAt !== undefined) {
    update.startsAt = period.startsAt;
    update.endsAt = period.endsAt;
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const updated = await ScheduleException.findByIdAndUpdate(id, { $set: update }, { new: true, runValidators: true, session });
      if (!updated) throw new AppError(404, 'NOT_FOUND', 'Blocked period was not found.');
      await AuditLog.create([{
        actorUserId: actor.userId,
        action: 'scheduleException.updated',
        resourceType: 'scheduleException',
        resourceId: String(id),
        summary: { changedFields: Object.keys(update), doctorId: String(exception.doctorId) },
        requestId,
      }], { session });
    });
  } finally {
    await session.endSession();
  }
  return getBlockedTime(id);
}

export async function deleteBlockedTime(id: string, actor: Actor, requestId?: string) {
  const exception = await ScheduleException.findById(id).lean();
  if (!exception) throw new AppError(404, 'NOT_FOUND', 'Blocked period was not found.');

  const ownProfileId = await requireOwnProfile(actor);
  if (ownProfileId && ownProfileId !== String(exception.doctorId)) {
    throw new AppError(403, 'FORBIDDEN', 'You can only manage exceptions for your own schedule.');
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const deleted = await ScheduleException.findByIdAndDelete(id, { session });
      if (!deleted) throw new AppError(404, 'NOT_FOUND', 'Blocked period was not found.');
      // The record is gone: the audit keeps a full copy of what was removed.
      await AuditLog.create([{
        actorUserId: actor.userId,
        action: 'scheduleException.deleted',
        resourceType: 'scheduleException',
        resourceId: String(id),
        summary: { doctorId: String(exception.doctorId), type: exception.type, startsAt: exception.startsAt, endsAt: exception.endsAt, reason: exception.reason },
        requestId,
      }], { session });
    });
  } finally {
    await session.endSession();
  }
  return { deleted: true };
}
