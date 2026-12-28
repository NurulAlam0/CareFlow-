import { z } from 'zod';

export const SYMPTOM_SEVERITY_LEVELS = ['mild', 'moderate', 'severe'] as const;
export const MEDICAL_DOCUMENT_CATEGORIES = [
  'medical-image',
  'blood-test',
  'x-ray',
  'prescription',
  'other-report',
] as const;

const severitySchema = z.enum(['mild', 'moderate', 'severe']);
const categorySchema = z.enum([
  'medical-image',
  'blood-test',
  'x-ray',
  'prescription',
  'other-report',
]);

export const createMedicalIntakeSchema = z
  .object({
    appointmentId: z.string().trim().min(1, 'Appointment is required.'),
    chiefComplaint: z.string().trim().min(1, 'Please describe your main health problem.').max(1000),
    symptoms: z.string().trim().min(1, 'Please describe your symptoms.').max(3000),
    symptomDuration: z.string().trim().min(1, 'Please specify how long symptoms have been present.').max(200),
    symptomSeverity: severitySchema.optional(),
    currentMedications: z.string().trim().max(2000).optional().default(''),
    allergies: z.string().trim().max(1000).optional().default(''),
    medicalHistory: z.string().trim().max(3000).optional().default(''),
    previousTreatment: z.string().trim().max(2000).optional().default(''),
    additionalInformation: z.string().trim().max(2000).optional().default(''),
  })
  .strict();

export const updateMedicalIntakeSchema = z
  .object({
    chiefComplaint: z.string().trim().min(1).max(1000).optional(),
    symptoms: z.string().trim().min(1).max(3000).optional(),
    symptomDuration: z.string().trim().min(1).max(200).optional(),
    symptomSeverity: severitySchema.optional(),
    currentMedications: z.string().trim().max(2000).optional(),
    allergies: z.string().trim().max(1000).optional(),
    medicalHistory: z.string().trim().max(3000).optional(),
    previousTreatment: z.string().trim().max(2000).optional(),
    additionalInformation: z.string().trim().max(2000).optional(),
    status: z.enum(['draft', 'submitted']).optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided.',
  });

export const reviewMedicalIntakeSchema = z
  .object({
    status: z.enum(['reviewed']),
    reviewNotes: z.string().trim().max(2000).optional().default(''),
  })
  .strict();

export type CreateMedicalIntakeInput = z.infer<typeof createMedicalIntakeSchema>;
export type UpdateMedicalIntakeInput = z.infer<typeof updateMedicalIntakeSchema>;
export type ReviewMedicalIntakeInput = z.infer<typeof reviewMedicalIntakeSchema>;
export type MedicalDocumentCategory = z.infer<typeof categorySchema>;
