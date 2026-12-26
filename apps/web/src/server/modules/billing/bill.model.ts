import { Schema, model, models, type InferSchemaType } from 'mongoose';

export const BILL_STATUSES = ['UNPAID', 'PARTIALLY_PAID', 'PAID', 'VOID'] as const;
export const PAYMENT_METHODS = ['CASH', 'CARD', 'BANK_TRANSFER', 'MOBILE_WALLET', 'OTHER'] as const;

const itemSchema = new Schema({
  description: { type: String, required: true, trim: true, maxlength: 200 },
  quantity: { type: Number, required: true, min: 1 },
  unitPriceMinor: { type: Number, required: true, min: 0 },
  lineTotalMinor: { type: Number, required: true, min: 0 },
}, { _id: false });

const paymentSchema = new Schema({
  amountMinor: { type: Number, required: true, min: 1 },
  method: { type: String, enum: [...PAYMENT_METHODS], required: true },
  reference: { type: String, trim: true, maxlength: 200 },
  paidAt: { type: Date, required: true, default: Date.now },
}, { _id: false });

const billSchema = new Schema({
  appointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', required: true },
  patientId: { type: Schema.Types.ObjectId, ref: 'PatientProfile', required: true },
  invoiceNumber: { type: String, required: true, unique: true, trim: true },
  items: { type: [itemSchema], default: [] },
  subtotalMinor: { type: Number, required: true, min: 0, default: 0 },
  discountMinor: { type: Number, required: true, min: 0, default: 0 },
  totalMinor: { type: Number, required: true, min: 0, default: 0 },
  paidAmountMinor: { type: Number, required: true, min: 0, default: 0 },
  status: { type: String, enum: [...BILL_STATUSES], default: 'UNPAID', required: true },
  payments: { type: [paymentSchema], default: [] },
  currency: { type: String, enum: ['BDT'], default: 'BDT', required: true },
}, { timestamps: true, versionKey: false });

billSchema.index({ appointmentId: 1 }, { unique: true, name: 'uniq_bill_per_appointment' });
billSchema.index({ patientId: 1, createdAt: -1 });

export type BillDocument = InferSchemaType<typeof billSchema>;

function buildBillModel() {
  return model('Bill', billSchema);
}
export const Bill = (models.Bill ?? buildBillModel()) as ReturnType<typeof buildBillModel>;
