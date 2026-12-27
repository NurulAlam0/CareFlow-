import { randomUUID } from 'crypto';
import { PaymentTransaction, type PaymentTransactionDocument } from './payment-transaction.model';
import { canTransition } from './payment-state';

export interface CreatePaymentInput {
  appointmentId: string;
  patientId: string;
  amountMinor: number;
  currency?: string;
  idempotencyKey?: string;
}

export async function createPaymentTransaction(input: CreatePaymentInput): Promise<PaymentTransactionDocument> {
  if (input.idempotencyKey) {
    const existing = await PaymentTransaction.findOne({ idempotencyKey: input.idempotencyKey }).lean();
    if (existing) return existing as unknown as PaymentTransactionDocument;
  }
  const merchantTransactionId = `CF-${Date.now()}-${randomUUID().slice(0, 8)}`;
  return PaymentTransaction.create({
    merchantTransactionId,
    appointmentId: input.appointmentId,
    patientId: input.patientId,
    amountMinor: input.amountMinor,
    currency: (input.currency ?? 'BDT') as 'BDT',
    status: 'created',
    idempotencyKey: input.idempotencyKey,
  }) as unknown as PaymentTransactionDocument;
}

export async function transitionPayment(
  id: string,
  to: string,
  patch?: Record<string, unknown>,
): Promise<PaymentTransactionDocument | null> {
  const doc = await PaymentTransaction.findById(id);
  if (!doc) return null;
  if (!canTransition(doc.status, to)) return null;
  if (doc.status === to) return doc;
  Object.assign(doc, patch ?? {}, { status: to });
  if (to === 'paid') doc.paidAt = new Date();
  if (to === 'validation_pending') doc.validatedAt = new Date();
  if (to === 'expired') doc.expiredAt = new Date();
  await doc.save();
  return doc;
}
