import { Schema, model, models, type InferSchemaType } from 'mongoose';

/**
 * Lifecycle of a consultation record (Prompt 34G).
 *
 * `DRAFT -> FINALIZED`: the assigned doctor drafts the record during/after the
 * visit and finalizes it to issue the patient-visible summary. A FINALIZED
 * record is immutable, so consultation history is preserved exactly as issued.
 */
export const CONSULTATION_RECORD_STATUSES = ['DRAFT', 'FINALIZED'] as const;

/**
 * One consultation record per appointment (Prompt 34G).
 *
 * The record links the appointment, its patient and the assigned doctor.
 * Content is split by visibility: `notes`, `clinicalObservations`,
 * `assessment` and `treatmentPlan` are PRIVATE doctor-side material that is
 * never sent to a patient, while `patientSummary` and `patientInstructions`
 * are the doctor-approved fields the patient may read once finalized.
 *
 * `completedAt` is written only by the doctor's explicit "mark consultation
 * completed" action — never from meeting time or browser activity.
 */
const consultationRecordSchema = new Schema({
  appointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', required: true },
  doctorId: { type: Schema.Types.ObjectId, ref: 'DoctorProfile', required: true },
  patientId: { type: Schema.Types.ObjectId, ref: 'PatientProfile', required: true },
  /** When the consultation took place (UTC instant, chosen by the doctor). */
  consultationAt: { type: Date, required: true },
  /** Private internal doctor notes. */
  notes: { type: String, trim: true, maxlength: 5000 },
  /** Private clinical observations. */
  clinicalObservations: { type: String, trim: true, maxlength: 5000 },
  /** Private assessment. */
  assessment: { type: String, trim: true, maxlength: 5000 },
  /** Private treatment plan. */
  treatmentPlan: { type: String, trim: true, maxlength: 5000 },
  /** Doctor-approved patient-visible summary. */
  patientSummary: { type: String, trim: true, maxlength: 2000 },
  /** Doctor-approved patient-visible instructions. */
  patientInstructions: { type: String, trim: true, maxlength: 2000 },
  status: { type: String, enum: [...CONSULTATION_RECORD_STATUSES], default: 'DRAFT', required: true },
  /** Set only by the doctor's explicit completion action. */
  completedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

// One record owns one appointment (mirrors `uniq_prescription_per_appointment`).
consultationRecordSchema.index(
  { appointmentId: 1 },
  { unique: true, name: 'uniq_consultation_per_appointment' },
);
consultationRecordSchema.index({ patientId: 1, createdAt: -1 });
consultationRecordSchema.index({ doctorId: 1, status: 1 });

export type ConsultationRecordDocument = InferSchemaType<typeof consultationRecordSchema>;

function buildConsultationRecordModel() {
  return model('ConsultationRecord', consultationRecordSchema);
}
export const ConsultationRecord = (models.ConsultationRecord ?? buildConsultationRecordModel()) as ReturnType<typeof buildConsultationRecordModel>;
