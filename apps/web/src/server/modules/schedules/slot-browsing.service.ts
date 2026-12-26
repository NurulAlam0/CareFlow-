import { hospitalDayRange, hospitalWeekday } from '@/lib/hospital-timezone';
import { AppError } from '../../errors/app-error';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import { DoctorSchedule } from './doctor-schedule.model';
import { DoctorSlot } from './doctor-slot.model';
import { ScheduleException } from './schedule-exception.model';

function toMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

/**
 * Always-safe doctor details for the booking flow: identity, public profile
 * fields and department names only. Email, role, account status, password or
 * session material are never part of this shape (the caller may be a patient).
 */
function shapeSlotDoctor(profile: any) {
  const user = profile.userId && typeof profile.userId === 'object' ? profile.userId : null;
  const departments = (profile.departmentIds ?? [])
    .filter((item: any) => item && typeof item === 'object')
    .map((item: any) => ({ _id: String(item._id), name: item.name, slug: item.slug, isActive: item.isActive }));
  return {
    _id: String(profile._id),
    doctorCode: profile.doctorCode,
    user: user ? { id: String(user._id), fullName: user.fullName } : null,
    departmentIds: departments,
    specialty: profile.specialty ?? '',
    consultationFeeMinor: profile.consultationFeeMinor ?? null,
    currency: profile.currency ?? 'BDT',
  };
}

/**
 * GET /api/v1/slots — read-only availability browsing for one doctor and one
 * hospital-local day (`Asia/Dhaka` boundaries, UTC BSON Date queries):
 *
 * - only `AVAILABLE` slots with no `appointmentId` are candidates, and slots
 *   that have already started are never offered;
 * - the doctor must have an active profile, an active linked account and at
 *   least one active department — otherwise the result is an empty list;
 * - candidates are then re-checked against the CURRENT weekly schedule,
 *   its breaks and any overlapping ScheduleException, so stale `AVAILABLE`
 *   rows left behind by a schedule/exception change are hidden as well;
 * - this endpoint never generates, rewrites or deletes anything: it only
 *   reads, filters and returns the surviving slots in chronological order.
 */
export async function listAvailableSlots(doctorId: string, date: string) {
  const dayRange = hospitalDayRange(date);
  if (!dayRange) throw new AppError(400, 'VALIDATION_ERROR', 'Please supply a valid hospital-local date (YYYY-MM-DD).');

  const profile: any = await DoctorProfile.findById(doctorId)
    .populate('userId', 'fullName role status')
    .populate('departmentIds', 'name slug isActive')
    .lean();
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');

  const doctor = shapeSlotDoctor(profile);
  const user = profile.userId && typeof profile.userId === 'object' ? profile.userId : null;
  const departments = (profile.departmentIds ?? []).filter((item: any) => item && typeof item === 'object');
  const userIsActive = Boolean(user && user.role === 'doctor' && user.status === 'active');
  const hasActiveDepartment = departments.some((item: any) => item.isActive === true);
  if (!profile.isActive || !userIsActive || !hasActiveDepartment) {
    return { date, doctor, items: [] as Array<{ _id: string; startsAt: string; endsAt: string }> };
  }

  const schedules = await DoctorSchedule.find({ doctorId: profile._id, isActive: true }).lean();
  const schedule = schedules.find((item) => item.weekday === hospitalWeekday(date)) ?? null;

  const exceptions = await ScheduleException.find({
    doctorId: profile._id,
    startsAt: { $lt: dayRange.endsAt },
    endsAt: { $gt: dayRange.startsAt },
  }).lean();

  const candidates = await DoctorSlot.find({
    doctorId: profile._id,
    status: 'AVAILABLE',
    appointmentId: null,
    startsAt: { $gte: dayRange.startsAt, $lt: dayRange.endsAt, $gt: new Date() },
  }).sort({ startsAt: 1 }).lean();

  // Re-validate every candidate against the CURRENT rules: a slot outside the
  // working window, overlapping a break, or overlapping a schedule exception
  // is stale and must not be offered even though its row still says AVAILABLE.
  const windowStart = schedule ? dayRange.startsAt.getTime() + toMinutes(schedule.startTime) * 60_000 : 0;
  const windowEnd = schedule ? dayRange.startsAt.getTime() + toMinutes(schedule.endTime) * 60_000 : 0;
  const breaks = schedule
    ? (schedule.breaks ?? []).map((item) => ({
        start: dayRange.startsAt.getTime() + toMinutes(item.startTime) * 60_000,
        end: dayRange.startsAt.getTime() + toMinutes(item.endTime) * 60_000,
      }))
    : [];

  const items = (schedule ? candidates : [])
    .filter((slot) => {
      const startsAt = slot.startsAt.getTime();
      const endsAt = slot.endsAt.getTime();
      if (startsAt < windowStart || endsAt > windowEnd) return false;
      if (breaks.some((item) => startsAt < item.end && endsAt > item.start)) return false;
      return !exceptions.some(
        (item) => startsAt < item.endsAt.getTime() && endsAt > item.startsAt.getTime(),
      );
    })
    .map((slot) => ({ _id: String(slot._id), startsAt: slot.startsAt.toISOString(), endsAt: slot.endsAt.toISOString() }));

  return { date, doctor, items };
}
