import mongoose from 'mongoose';
import { z } from 'zod';

const objectId = z.string().trim().refine((value) => mongoose.isValidObjectId(value), 'Not a valid identifier.');

/**
 * POST /api/v1/appointments — book exactly one slot. A Patient books for
 * themselves (identity comes from the session, never from the body); a
 * Receptionist names the existing patient with `patientId`. `.strict()`
 * rejects unknown keys; the role/identity rules live in the service so the
 * same schema serves both permitted callers.
 */
export const bookAppointmentSchema = z.object({
  slotId: objectId,
  patientId: objectId.optional(),
  reason: z.string().trim().min(1, 'A reason cannot be empty.').max(500).optional(),
}).strict();

export type BookAppointmentInput = z.infer<typeof bookAppointmentSchema>;
