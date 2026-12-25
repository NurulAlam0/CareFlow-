import { z } from 'zod';

export const createDepartmentSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(1000).optional(),
  imageUrl: z.string().url().max(2048).optional().or(z.literal('')),
  sortOrder: z.coerce.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
});

export const updateDepartmentSchema = createDepartmentSchema.partial().refine((value) => Object.keys(value).length > 0, {
  message: 'At least one field must be supplied.',
});
