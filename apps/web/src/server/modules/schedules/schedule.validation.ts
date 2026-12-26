import { z } from 'zod';

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier.');
const time = z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must use the 24-hour HH:mm format.');

function toMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

const scheduleBreak = z.object({
  startTime: time,
  endTime: time,
}).strict();

/** Shared schedule fields (everything that may be written to a schedule). */
const scheduleFields = {
  weekday: z.number().int().min(0, 'Weekday must be 0 (Sunday) through 6 (Saturday).').max(6, 'Weekday must be 0 (Sunday) through 6 (Saturday).'),
  startTime: time,
  endTime: time,
  slotMinutes: z.number().int().min(5, 'Slot duration must be at least 5 minutes.').max(240, 'Slot duration cannot exceed 240 minutes.'),
  breaks: z.array(scheduleBreak).max(10, 'At most 10 break periods are allowed.').optional(),
  isActive: z.boolean().optional(),
};

/** Cross-field checks that only need the values present in the request. */
function checkRequestTimes(value: { startTime?: string; endTime?: string; breaks?: { startTime: string; endTime: string }[] }, ctx: z.RefinementCtx): void {
  if (value.startTime && value.endTime && toMinutes(value.startTime) >= toMinutes(value.endTime)) {
    ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'End time must be after the start time.' });
  }
  const breaks = [...(value.breaks ?? [])].sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
  let previousEnd = -1;
  breaks.forEach((item, index) => {
    if (toMinutes(item.startTime) >= toMinutes(item.endTime)) {
      ctx.addIssue({ code: 'custom', path: ['breaks', index, 'endTime'], message: 'Each break must end after it starts.' });
      return;
    }
    if (toMinutes(item.startTime) < previousEnd) {
      ctx.addIssue({ code: 'custom', path: ['breaks', index, 'startTime'], message: 'Break periods must not overlap.' });
    }
    previousEnd = toMinutes(item.endTime);
  });
}

/**
 * POST /api/v1/doctors/:id/schedules — Admin (any doctor) or the doctor whose
 * profile owns the schedule. `.strict()` rejects unknown keys.
 */
export const createScheduleSchema = z.object(scheduleFields).strict().superRefine(checkRequestTimes);

/**
 * PATCH /api/v1/schedules/:id — same writers; partial and `.strict()` so
 * `doctorId` can never be rewritten through this endpoint.
 */
export const updateScheduleSchema = z.object(scheduleFields).partial().strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field must be supplied.' })
  .superRefine(checkRequestTimes);

export type CreateScheduleInput = z.infer<typeof createScheduleSchema>;
export type UpdateScheduleInput = z.infer<typeof updateScheduleSchema>;
