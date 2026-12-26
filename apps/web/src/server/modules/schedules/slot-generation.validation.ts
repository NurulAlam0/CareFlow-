import { z } from 'zod';
import { isHospitalDate } from '@/lib/hospital-timezone';

const hospitalDate = z.string().trim()
  .refine(isHospitalDate, 'Not a valid calendar date (use YYYY-MM-DD).');

/**
 * POST /api/v1/doctors/:id/slots/generate — an inclusive hospital-local date
 * window. Date ordering and the maximum span are checked in the service
 * (422), so the whole request is validated before any slot is written.
 */
export const generateSlotsSchema = z.object({
  fromDate: hospitalDate,
  toDate: hospitalDate,
}).strict();

export type GenerateSlotsInput = z.infer<typeof generateSlotsSchema>;
