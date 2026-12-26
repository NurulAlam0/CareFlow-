import { z } from 'zod';
import { isHospitalDate, parseHospitalInstant } from '@/lib/hospital-timezone';

/** Naive hospital wall time or a full ISO instant with `Z`/offset. */
const instant = z.string().trim()
  .refine((value) => parseHospitalInstant(value) !== null, 'Not a valid date and time (use YYYY-MM-DDTHH:mm).');

const hospitalDate = z.string().trim()
  .refine(isHospitalDate, 'Not a valid calendar date (use YYYY-MM-DD).');

const exceptionType = z.enum(['leave', 'unavailable']);

/** Shared exception fields (everything writable on a schedule exception). */
const exceptionFields = {
  type: exceptionType,
  reason: z.string().trim().min(1, 'A reason is required.').max(500),
  /** `fullDay: true` + `date` blocks a whole hospital-local day… */
  fullDay: z.boolean().optional(),
  date: hospitalDate.optional(),
  /** …while `startsAt`/`endsAt` block an explicit range (supplied together). */
  startsAt: instant.optional(),
  endsAt: instant.optional(),
};

function requirePair(value: { startsAt?: string; endsAt?: string }, ctx: z.RefinementCtx): void {
  if (!value.startsAt) ctx.addIssue({ code: 'custom', path: ['startsAt'], message: 'A start date and time is required.' });
  if (!value.endsAt) ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'An end date and time is required.' });
}

/**
 * POST /api/v1/doctors/:id/blocked-times — either a full hospital-local day
 * (`fullDay: true` + `date`) or an explicit `startsAt`/`endsAt` range.
 * `.strict()` rejects unknown keys.
 */
export const createBlockedTimeSchema = z.object(exceptionFields).strict().superRefine((value, ctx) => {
  if (value.fullDay) {
    if (!value.date) ctx.addIssue({ code: 'custom', path: ['date'], message: 'A date is required for a full-day block.' });
    if (value.startsAt || value.endsAt) {
      ctx.addIssue({ code: 'custom', path: ['startsAt'], message: 'Use either a full-day date or an explicit start/end range, not both.' });
    }
    return;
  }
  if (value.date) ctx.addIssue({ code: 'custom', path: ['date'], message: 'A date requires fullDay: true.' });
  requirePair(value, ctx);
});

/**
 * PATCH /api/v1/blocked-times/:id — partial; when a time field is supplied
 * it must form a complete range (or a complete full-day block), otherwise the
 * stored period is kept. `doctorId` is never writable.
 */
export const updateBlockedTimeSchema = z.object(exceptionFields).partial().strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field must be supplied.' })
  .superRefine((value, ctx) => {
    const hasFullDay = value.fullDay !== undefined;
    const hasDate = value.date !== undefined;
    const hasStart = value.startsAt !== undefined;
    const hasEnd = value.endsAt !== undefined;
    if (!hasFullDay && !hasDate && !hasStart && !hasEnd) return; // type/reason only: keep the stored period

    if (hasFullDay && value.fullDay) {
      if (!hasDate) ctx.addIssue({ code: 'custom', path: ['date'], message: 'A date is required for a full-day block.' });
      if (hasStart || hasEnd) {
        ctx.addIssue({ code: 'custom', path: ['startsAt'], message: 'Use either a full-day date or an explicit start/end range, not both.' });
      }
      return;
    }
    if (hasFullDay && !value.fullDay) {
      requirePair(value, ctx);
      return;
    }
    if (hasDate) ctx.addIssue({ code: 'custom', path: ['date'], message: 'A date requires fullDay: true.' });
    if (hasStart !== hasEnd) requirePair(value, ctx);
  });

export type CreateBlockedTimeInput = z.infer<typeof createBlockedTimeSchema>;
export type UpdateBlockedTimeInput = z.infer<typeof updateBlockedTimeSchema>;
