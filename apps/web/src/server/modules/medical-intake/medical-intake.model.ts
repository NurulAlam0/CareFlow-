import { Schema, model, models, type InferSchemaType } from 'mongoose';

export const MEDICAL_INTAKE_STATUSES = ['draft', 'submitted', 'reviewed'] as const;
export const SYMPTOM_SEVERITY_LEVELS = ['mild', 'moderate', 'severe'] as const;

const medicalIntakeSchema = new Schema(
  {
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
    chiefComplaint: { type: String, required: true, trim: true, maxlength: 1000 },
    symptoms: { type: String, required: true, trim: true, maxlength: 3000 },
    symptomDuration: { type: String, required: true, trim: true, maxlength: 200 },
    symptomSeverity: { type: String, enum: [...SYMPTOM_SEVERITY_LEVELS], trim: true },
    currentMedications: { type: String, trim: true, maxlength: 2000 },
    allergies: { type: String, trim: true, maxlength: 1000 },
    medicalHistory: { type: String, trim: true, maxlength: 3000 },
    previousTreatment: { type: String, trim: true, maxlength: 2000 },
    additionalInformation: { type: String, trim: true, maxlength: 2000 },
    status: {
      type: String,
      enum: [...MEDICAL_INTAKE_STATUSES],
      default: 'draft',
      required: true,
    },
    submittedAt: { type: Date },
    reviewedAt: { type: Date },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    /** Doctor-only review notes; never exposed to patients through the intake API. */
    reviewNotes: { type: String, trim: true, maxlength: 2000 },
    documentUploadRevision: { type: Number, default: 0, select: false },
  },
  { timestamps: true, versionKey: false },
);

medicalIntakeSchema.index({ appointmentId: 1, patientId: 1 }, { unique: true, name: 'uniq_medical_intake_per_appointment' });

export type MedicalIntakeDocument = InferSchemaType<typeof medicalIntakeSchema>;

function buildMedicalIntakeModel() {
  return model('MedicalIntake', medicalIntakeSchema);
}
export const MedicalIntake =
  (models.MedicalIntake ?? buildMedicalIntakeModel()) as ReturnType<typeof buildMedicalIntakeModel>;
