import { z } from 'zod';

const phoneSchema = z.string().trim().min(7).max(25).regex(/^\+?[0-9 ()-]+$/, 'Enter a valid phone number.');

export const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254).optional().or(z.literal('')),
  phone: phoneSchema.optional().or(z.literal('')),
  password: z.string().min(10).max(128),
}).superRefine((value, ctx) => {
  if (!value.email && !value.phone) {
    ctx.addIssue({ code: 'custom', path: ['email'], message: 'Provide an email address or phone number.' });
  }
});

export const loginSchema = z.object({
  identifier: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(128),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
