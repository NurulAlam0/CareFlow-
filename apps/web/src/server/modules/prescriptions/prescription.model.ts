import { Schema, model, models, type InferSchemaType } from 'mongoose';

export const PRESCRIPTION_STATUSES = ['DRAFT', 'FINALIZED'] as const;

const itemSchema = new Schema({
  medicineName: { type: String, required: true, trim: true, maxlength: 200 },
  dosage: { type: String, required: true, trim: true, maxlength: 100 },
  frequency: { type: String, required: true, trim: true, maxlength: 100 },
  duration: { type: String, required: true, trim: true, maxlength: 100 },
  instructions: { type: String, trim: true, maxlength: 500 },
}, { _id: false });

const prescriptionSchema = new Schema({
  appointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', required: true },
  doctorId: { type: Schema.Types.ObjectId, ref: 'DoctorProfile', required: true },
  patientId: { type: Schema.Types.ObjectId, ref: 'PatientProfile', required: true },
  notes: { type: String, trim: true, maxlength: 2000 },
  items: { type: [itemSchema], default: [] },
  status: { type: String, enum: [...PRESCRIPTION_STATUSES], default: 'DRAFT', required: true },
}, { timestamps: true, versionKey: false });

prescriptionSchema.index({ appointmentId: 1 }, { unique: true, name: 'uniq_prescription_per_appointment' });
prescriptionSchema.index({ patientId: 1, createdAt: -1 });
prescriptionSchema.index({ doctorId: 1, createdAt: -1 });

export type PrescriptionDocument = InferSchemaType<typeof prescriptionSchema>;

function buildPrescriptionModel() {
  return model('Prescription', prescriptionSchema);
}
export const Prescription = (models.Prescription ?? buildPrescriptionModel()) as ReturnType<typeof buildPrescriptionModel>;
