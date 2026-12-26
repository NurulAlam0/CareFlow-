import mongoose from 'mongoose';
import { z } from 'zod';

const objectId = z.string().trim().refine((v) => mongoose.isValidObjectId(v), 'Not a valid identifier.');

const itemSchema = z.object({
  description: z.string().trim().min(1).max(200),
  quantity: z.number().int().min(1),
  unitPriceMinor: z.number().int().min(0),
}).strict();

export const createBillSchema = z.object({
  appointmentId: objectId,
  items: z.array(itemSchema).min(1),
  discountMinor: z.number().int().min(0).default(0),
}).strict();

export const paymentSchema = z.object({
  amountMinor: z.number().int().min(1),
  method: z.enum(['CASH', 'CARD', 'BANK_TRANSFER', 'MOBILE_WALLET', 'OTHER']),
  reference: z.string().trim().max(200).optional(),
}).strict();

export type CreateBillInput = z.infer<typeof createBillSchema>;
export type PaymentInput = z.infer<typeof paymentSchema>;
