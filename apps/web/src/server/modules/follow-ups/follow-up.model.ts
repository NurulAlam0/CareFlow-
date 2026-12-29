import { Schema, model, models, type InferSchemaType } from 'mongoose';

/**
 * Lifecycle of a follow-up recommendation (Prompt 34F).
 *
 * `recommended` -> `booking` (leased guard while the appointment booking
 * transaction runs) -> `booked`. Appointment creation and linking commit in
 * one transaction; failed attempts can be retried safely.
 */
export const FOLLOW_UP_STATUSES = ['recommended', 'booking', 'booked'] as const;

/**
 * Smallest reusable follow-up backend addition: a recommendation document that
 * points at its ORIGINAL appointment and, once the patient books through the
 * existing appointment workflow, at the BOOKED follow-up appointment. Booking
 * still goes through `bookAppointment` with its existing slot, serial and
 * transaction protections.
 */
const followUpSchema = new Schema({
  /** The original appointment this follow-up was recommended on. */
  appointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', required: true },
  /** The assigned doctor who recommended it (and who the follow-up is with). */
  doctorId: { type: Schema.Types.ObjectId, ref: 'DoctorProfile', required: true },
  patientId: { type: Schema.Types.ObjectId, ref: 'PatientProfile', required: true },
  /** Suggested date/time for the follow-up (UTC instant). */
  suggestedAt: { type: Date, required: true },
  reason: { type: String, required: true, trim: true, maxlength: 500 },
  instructions: { type: String, trim: true, maxlength: 2000 },
  status: { type: String, enum: [...FOLLOW_UP_STATUSES], default: 'recommended', required: true },
  /** Set when the patient books the follow-up appointment. */
  bookedAppointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', default: null },
  bookingSlotId: { type: Schema.Types.ObjectId, ref: 'DoctorSlot' },
  bookingAttemptId: { type: String },
  bookingStartedAt: { type: Date },
}, { timestamps: true, versionKey: false });

followUpSchema.index({ appointmentId: 1, createdAt: -1 });
followUpSchema.index({ patientId: 1, status: 1 });
followUpSchema.index({ doctorId: 1, status: 1 });

export type FollowUpDocument = InferSchemaType<typeof followUpSchema>;

function buildFollowUpModel() {
  return model('FollowUp', followUpSchema);
}
export const FollowUp = (models.FollowUp ?? buildFollowUpModel()) as ReturnType<typeof buildFollowUpModel>;
