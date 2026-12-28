import { Schema, model, models, type InferSchemaType, type Types } from 'mongoose';
import {
  PAYMENT_STATUSES,
  PAYMENT_PROVIDERS,
  REVIEW_STATUSES,
  type PaymentProvider,
  type PaymentStatus,
  type ReviewStatus,
} from './payment-state';
import { sanitizeGatewayDiagnostics } from './payment-sanitizer';

export { PAYMENT_STATUSES, PAYMENT_PROVIDERS, REVIEW_STATUSES };
export type { PaymentProvider, PaymentStatus, ReviewStatus };

/**
 * Dedicated gateway transaction document (Prompt 34A).
 *
 * The legacy payment record is the embedded `payments` array on `Bill` for
 * manual cash/card/transfer collection. It is not a gateway transaction ledger:
 * it has no provider, session/validation identifiers, risk review state, or
 * idempotency key. A new model keeps the two workflows independent and leaves
 * manual billing behavior untouched.
 *
 * Money is stored as an integer minor-unit amount (1 BDT = 100 paisa) and is
 * immutable once created. Gateway diagnostics are sanitised before persistence.
 */
const schema = new Schema({
  merchantTransactionId: { type: String, required: true, trim: true, immutable: true },
  appointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', required: true, immutable: true },
  patientId: { type: Schema.Types.ObjectId, ref: 'PatientProfile', required: true, immutable: true },
  provider: { type: String, enum: [...PAYMENT_PROVIDERS], required: true, default: 'sslcommerz', immutable: true },
  /** Exact amount in integer minor units; never client-supplied at creation. */
  amountMinor: { type: Number, required: true, min: 1, integer: true, immutable: true },
  currency: { type: String, enum: ['BDT'], required: true, default: 'BDT', immutable: true },
  status: { type: String, enum: [...PAYMENT_STATUSES], required: true, default: 'created' },
  gatewaySessionKey: { type: String, trim: true },
  gatewayPageURL: { type: String, trim: true },
  gatewayValidationId: { type: String, trim: true },
  bankTransactionReference: { type: String, trim: true },
  /** 0 = normal, 1 = requires manual review; risk 1 is never auto-paid. */
  riskLevel: { type: Number, min: 0, max: 1, integer: true, default: 0 },
  reviewStatus: { type: String, enum: [...REVIEW_STATUSES], default: 'none' },
  idempotencyKey: { type: String, trim: true },
  /** Sanitised provider diagnostics; no credentials or PANs. */
  gatewayDiagnostics: { type: Schema.Types.Mixed },
  paidAt: { type: Date },
  validatedAt: { type: Date },
  expiredAt: { type: Date },
}, { timestamps: true, versionKey: false });

schema.pre('validate', function (this: any) {
  this.gatewayDiagnostics = sanitizeGatewayDiagnostics(this.gatewayDiagnostics);
});

// Explicit indexes (no inline `unique` duplicates, per the User model convention).
schema.index({ merchantTransactionId: 1 }, { unique: true, name: 'uniq_payment_merchant_txn' });
schema.index({ idempotencyKey: 1 }, { unique: true, sparse: true, name: 'uniq_payment_idempotency' });
schema.index({ appointmentId: 1, status: 1 }, { name: 'payment_appointment_status' });
schema.index({ patientId: 1, createdAt: -1 }, { name: 'payment_patient_recent' });

export type PaymentTransactionDocument = InferSchemaType<typeof schema>;
export type PaymentTransactionRecord = PaymentTransactionDocument & { _id: Types.ObjectId };

function build() {
  return model<PaymentTransactionDocument>('PaymentTransaction', schema);
}
export const PaymentTransaction = (models.PaymentTransaction ?? build()) as ReturnType<typeof build>;