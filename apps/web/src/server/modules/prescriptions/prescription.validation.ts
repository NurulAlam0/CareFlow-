import mongoose from 'mongoose';
import { z } from 'zod';

const objectId = z.string().trim().refine((v) => mongoose.isValidObjectId(v), 'Not a valid identifier.');

const itemSchema = z.object({
  medicineName: z.string().trim().min(1).max(200),
  dosage: z.string().trim().min(1).max(100),
  frequency: z.string().trim().min(1).max(100),
  duration: z.string().trim().min(1).max(100),
  instructions: z.string().trim().max(500).optional(),
}).strict();

export const createPrescriptionSchema = z.object({
  appointmentId: objectId,
  notes: z.string().trim().max(2000).optional(),
  items: z.array(itemSchema).min(1, 'At least one medicine is required.'),
}).strict();

export const updatePrescriptionSchema = z.object({
  notes: z.string().trim().max(2000).optional(),
  items: z.array(itemSchema).min(1).optional(),
  status: z.enum(['DRAFT', 'FINALIZED']).optional(),
}).strict();

export type CreatePrescriptionInput = z.infer<typeof createPrescriptionSchema>;
export type UpdatePrescriptionInput = z.infer<typeof updatePrescriptionSchema>;
