import { Schema, model, models, type InferSchemaType } from 'mongoose';

export const MEDICAL_DOCUMENT_CATEGORIES = [
  'medical-image',
  'blood-test',
  'x-ray',
  'prescription',
  'other-report',
] as const;

const medicalDocumentSchema = new Schema(
  {
    intakeId: {
      type: Schema.Types.ObjectId,
      ref: 'MedicalIntake',
      required: true,
      index: true,
    },
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Appointment',
      required: true,
      index: true,
    },
    patientId: {
      type: Schema.Types.ObjectId,
      ref: 'PatientProfile',
      required: true,
      index: true,
    },
    originalName: { type: String, required: true, trim: true, maxlength: 255 },
    storageName: { type: String, required: true, trim: true, maxlength: 255 },
    mimeType: { type: String, required: true, trim: true, maxlength: 100 },
    size: { type: Number, required: true, min: 0 },
    category: {
      type: String,
      enum: [...MEDICAL_DOCUMENT_CATEGORIES],
      required: true,
    },
    filePath: { type: String, required: true, trim: true },
  },
  { timestamps: true, versionKey: false },
);

medicalDocumentSchema.index({ appointmentId: 1, createdAt: -1 }, { name: 'documents_by_appointment' });
medicalDocumentSchema.index({ patientId: 1, createdAt: -1 }, { name: 'documents_by_patient' });

export type MedicalDocumentDocument = InferSchemaType<typeof medicalDocumentSchema>;

function buildMedicalDocumentModel() {
  return model('MedicalDocument', medicalDocumentSchema);
}
export const MedicalDocument =
  (models.MedicalDocument ?? buildMedicalDocumentModel()) as ReturnType<typeof buildMedicalDocumentModel>;
