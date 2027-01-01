import { Schema, model, models, type InferSchemaType } from 'mongoose';

// Register the DoctorSlot model so populate('slotId') works in serverless
// routes that import Appointment without importing the schedules module.
import '../schedules/doctor-slot.model';

/** Appointment lifecycle from the architecture §4.5 (booking starts at BOOKED). */
export const APPOINTMENT_STATUSES = ['BOOKED', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'] as const;
export const QUEUE_STATUSES = ['NOT_CHECKED_IN', 'WAITING', 'CALLED', 'IN_CONSULTATION', 'COMPLETED', 'NO_SHOW'] as const;

/**
 * One appointment (architecture §9.4): the slot it owns, the patient it is
 * for, the doctor it is with, the hospital-local date, and the per-doctor
 * serial number that drives the queue. `isActiveBooking` is what the partial
 * unique `slotId` index keys on, so cancelled history can stay in the
 * collection while only one live booking may own a slot (architecture §6.1).
 */
const appointmentSchema = new Schema({
  slotId: { type: Schema.Types.ObjectId, ref: 'DoctorSlot', required: true },
  patientId: { type: Schema.Types.ObjectId, ref: 'PatientProfile', required: true },
  doctorId: { type: Schema.Types.ObjectId, ref: 'DoctorProfile', required: true },
  /** Hospital-local `YYYY-MM-DD` (Asia/Dhaka) of the slot start. */
  appointmentDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  serialNumber: { type: Number, required: true, min: 1 },
  status: { type: String, enum: [...APPOINTMENT_STATUSES], default: 'BOOKED', required: true },
  isActiveBooking: { type: Boolean, required: true, default: true },
  reason: { type: String, trim: true, maxlength: 500 },
  /** Immutable consultation fee snapshot (minor units) captured at booking. */
  consultationFeeMinor: { type: Number, min: 0 },
  /** Currency of the consultation fee snapshot. */
  currency: { type: String, enum: ['BDT'], default: 'BDT' },
  queueStatus: { type: String, enum: [...QUEUE_STATUSES], default: 'NOT_CHECKED_IN', required: true },
  checkedInAt: { type: Date },
  calledAt: { type: Date },
  consultationStartedAt: { type: Date },
  queueUpdatedAt: { type: Date },
}, { timestamps: true, versionKey: false });

// Architecture §6.1/§9.3: only ONE active appointment may own a slot — the
// cancelled history of a slot stays queryable but never conflicts. Name from
// the architecture's createIndex example.
appointmentSchema.index(
  { slotId: 1 },
  { unique: true, partialFilterExpression: { isActiveBooking: true }, name: 'uniq_active_appointment_per_slot' },
);

// Architecture §9.3: one serial per doctor per appointment date.
appointmentSchema.index(
  { doctorId: 1, appointmentDate: 1, serialNumber: 1 },
  { unique: true, name: 'uniq_doctor_date_serial' },
);

// Architecture §9.3: patient history and the doctor's daily queue lookup.
appointmentSchema.index({ patientId: 1, createdAt: -1 });
appointmentSchema.index({ doctorId: 1, appointmentDate: 1, status: 1 });

export type AppointmentDocument = InferSchemaType<typeof appointmentSchema>;

function buildAppointmentModel() {
  return model('Appointment', appointmentSchema);
}
export const Appointment = (models.Appointment ?? buildAppointmentModel()) as ReturnType<typeof buildAppointmentModel>;
