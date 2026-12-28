import mongoose from 'mongoose';
import { z } from 'zod';

const objectId = z.string().trim().refine((value) => mongoose.isValidObjectId(value), 'Not a valid identifier.');

/**
 * POST /api/v1/appointments/:id/follow-ups — the assigned doctor suggests a
 * date/time plus reason and instructions. The date must be in the future.
 */
export const createFollowUpSchema = z.object({
  suggestedAt: z.coerce
    .date()
    .refine((value) => value.getTime() > Date.now() - 60_000, 'Please choose a future date and time.'),
  reason: z.string().trim().min(1).max(500),
  instructions: z.string().trim().max(2000).optional(),
}).strict();

/**
 * POST /api/v1/follow-ups/:id/book — the owning patient names an existing
 * AVAILABLE slot for the recommended doctor. Everything else (slot
 * availability, double-booking, serial numbers, fee snapshot) is decided by
 * the existing `bookAppointment` service.
 */
export const bookFollowUpSchema = z.object({
  slotId: objectId,
}).strict();

export type CreateFollowUpInput = z.infer<typeof createFollowUpSchema>;
export type BookFollowUpInput = z.infer<typeof bookFollowUpSchema>;
