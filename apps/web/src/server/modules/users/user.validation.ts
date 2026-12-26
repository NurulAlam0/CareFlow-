import { z } from 'zod';

/** POST /api/v1/users — invite a staff account (Doctor or Receptionist only). */
export const inviteSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  role: z.enum(['doctor', 'receptionist']),
});

/** PATCH /api/v1/users/:id — only a status transition between active and suspended. */
export const updateUserStatusSchema = z.object({
  status: z.enum(['active', 'suspended']),
}).strict();

/** POST /api/v1/auth/accept-invitation — redeem a single-use invitation token. */
export const acceptInvitationSchema = z.object({
  token: z.string().trim().min(1).max(300),
  password: z.string().min(10).max(128),
});

export type InviteInput = z.infer<typeof inviteSchema>;
export type UpdateStatusInput = z.infer<typeof updateUserStatusSchema>;
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
