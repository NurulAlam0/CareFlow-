import { z } from 'zod';

export const receptionQueueBriefSchema = z.object({
  date: z
    .string()
    .min(1, 'Date is required.')
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD.')
    .optional(),
});

export type ReceptionQueueBriefInput = z.infer<typeof receptionQueueBriefSchema>;
