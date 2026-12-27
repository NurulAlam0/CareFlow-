import { z } from 'zod';

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier.');

/** Shared profile fields (everything that may be written to a doctor profile). */
const profileFields = {
  departmentIds: z.array(objectId).min(1, 'At least one department is required.').max(20),
  specialty: z.string().trim().min(2).max(120),
  qualifications: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  consultationFeeMinor: z.number().int().min(0).max(100_000_000),
  bio: z.string().trim().max(2000).optional(),
  profileImageUrl: z.string().trim().max(500).optional(),
  isActive: z.boolean().optional(),
};

/** POST /api/v1/doctors — Admin; link a profile to an existing Doctor user. */
export const createDoctorSchema = z.object({
  userId: objectId,
  ...profileFields,
});

/**
 * PATCH /api/v1/doctors/:id — Admin; profile fields and activate/deactivate
 * only. `.strict()` keeps `userId`/`doctorCode` out of the request so the link
 * to the Doctor user can never be rewritten through this endpoint.
 */
export const updateDoctorSchema = z.object(profileFields).partial().strict().refine((value) => Object.keys(value).length > 0, {
  message: 'At least one field must be supplied.',
});

export type CreateDoctorInput = z.infer<typeof createDoctorSchema>;
export type UpdateDoctorInput = z.infer<typeof updateDoctorSchema>;
