import { z } from 'zod';

/**
 * POST /api/v1/appointments/:id/consultation — the assigned doctor records
 * the consultation date/time plus private notes/observations/assessment and
 * the doctor-approved patient-visible summary and instructions.
 */
export const createConsultationRecordSchema = z.object({
  consultationAt: z.coerce
    .date()
    .refine((value) => value.getTime() <= Date.now() + 60_000, 'The consultation time cannot be in the future.'),
  notes: z.string().trim().max(5000).optional(),
  clinicalObservations: z.string().trim().max(5000).optional(),
  assessment: z.string().trim().max(5000).optional(),
  treatmentPlan: z.string().trim().max(5000).optional(),
  patientSummary: z.string().trim().max(2000).optional(),
  patientInstructions: z.string().trim().max(2000).optional(),
}).strict();

/**
 * PATCH /api/v1/appointments/:id/consultation — edit the draft, finalize it,
 * or explicitly mark the consultation completed (finalize first). Identity
 * and ownership are enforced in the service; never in the body.
 */
export const updateConsultationRecordSchema = z.object({
  consultationAt: z.coerce
    .date()
    .refine((value) => value.getTime() <= Date.now() + 60_000, 'The consultation time cannot be in the future.')
    .optional(),
  notes: z.string().trim().max(5000).optional(),
  clinicalObservations: z.string().trim().max(5000).optional(),
  assessment: z.string().trim().max(5000).optional(),
  treatmentPlan: z.string().trim().max(5000).optional(),
  patientSummary: z.string().trim().max(2000).optional(),
  patientInstructions: z.string().trim().max(2000).optional(),
  status: z.enum(['DRAFT', 'FINALIZED']).optional(),
  /** Explicit doctor action — never derived from time or browser activity. */
  markCompleted: z.boolean().optional(),
}).strict();

export type CreateConsultationRecordInput = z.infer<typeof createConsultationRecordSchema>;
export type UpdateConsultationRecordInput = z.infer<typeof updateConsultationRecordSchema>;
