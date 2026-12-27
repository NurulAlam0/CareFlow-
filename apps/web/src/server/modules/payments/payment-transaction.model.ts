import { Schema, model, models, type InferSchemaType } from 'mongoose';

export const PAYMENT_STATUSES = [
  'created', 'session_pending', 'awaiting_payment', 'validation_pending',
  'paid', 'failed', 'cancelled', 'expired', 'review_required',
] as const;
export type PaymentStatus = typeof PAYMENT_STATUSES[number];

export const PAYMENT_PROVIDERS = ['sslcommerz'] as const;
export type PaymentProvider = typeof PAYMENT_PROVIDERS[number];

const schema = new Schema({
  merchantTransactionId: { type: String, required: true, unique: true, trim: true },
  appointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', required: true },
  patientId: { type: Schema.Types.ObjectId, ref: 'PatientProfile', required: true },
  provider: { type: String, enum: [...PAYMENT_PROVIDERS], required: true, default: 'sslcommerz' },
  amountMinor: { type: Number, required: true, min: 1 },
  currency: { type: String, enum: ['BDT'], required: true, default: 'BDT' },
  status: { type: String, enum: [...PAYMENT_STATUSES], required: true, default: 'created' },
  gatewaySessionKey: { type: String, trim: true },
  gatewayValidationId: { type: String, trim: true },
  bankTransactionReference: { type: String, trim: true },
  riskLevel: { type: Number, min: 0, max: 1 },
  reviewStatus: { type: String, enum: ['none', 'pending', 'approved', 'rejected'], default: 'none' },
  idempotencyKey: { type: String, trim: true },
  gatewayDiagnostics: { type: Schema.Types.Mixed },
  paidAt: { type: Date },
  validatedAt: { type: Date },
  expiredAt: { type: Date },
}, { timestamps: true, versionKey: false });

schema.index({ appointmentId: 1, status: 1 });
schema.index({ patientId: 1, createdAt: -1 });
schema.index({ idempotencyKey: 1 }, { unique: true, sparse: true, name: 'uniq_payment_idempotency' });

export type PaymentTransactionDocument = InferSchemaType<typeof schema>;

function build() { return model('PaymentTransaction', schema); }
export const PaymentTransaction = (models.PaymentTransaction ?? build()) as ReturnType<typeof build>;
