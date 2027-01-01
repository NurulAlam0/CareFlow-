import { z } from 'zod';

const isoDate = z.string().trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be formatted as YYYY-MM-DD.')
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Date is not a valid calendar date.')
  .refine((value) => new Date(value).getTime() <= Date.now(), 'Date of birth cannot be in the future.');

const addressSchema = z.object({
  line1: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().max(100).nullable().optional(),
  postalCode: z.string().trim().max(20).nullable().optional(),
}).strict();

const emergencyContactSchema = z.object({
  name: z.string().trim().max(120).nullable().optional(),
  relationship: z.string().trim().max(60).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
}).strict();

/**
 * PATCH /api/v1/patients/me — the authenticated patient's own profile fields
 * only. `.strict()` at both levels rejects any attempt to smuggle protected
 * fields (`patientNumber`, `userId`, `role`, `status`, …) or extra address
 * keys through the request; `null` clears an optional value.
 */
export const updatePatientProfileSchema = z.object({
  phone: z.string().trim().min(7).max(25).regex(/^\+?[0-9 ()-]+$/, 'Enter a valid phone number.').nullable().optional(),
  dateOfBirth: isoDate.nullable().optional(),
  gender: z.enum(['female', 'male', 'other', 'undisclosed']).nullable().optional(),
  bloodGroup: z.string().trim().max(5).nullable().optional(),
  address: addressSchema.nullable().optional(),
  emergencyContact: emergencyContactSchema.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: 'At least one field must be supplied.',
});

export type UpdatePatientProfileInput = z.infer<typeof updatePatientProfileSchema>;
