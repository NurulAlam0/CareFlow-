import { z } from 'zod';

export const appointmentNavigationSchema = z.object({
  departmentId: z.string().min(1, 'Department is required.'),
  date: z.string().min(1, 'Date is required.'),
  timePreference: z.enum(['morning', 'afternoon', 'evening']).optional(),
  doctorId: z.string().optional(),
});

export type AppointmentNavigationInput = z.infer<typeof appointmentNavigationSchema>;
