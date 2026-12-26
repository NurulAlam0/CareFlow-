import { Schema, model, models, type InferSchemaType } from 'mongoose';

/** Slot lifecycle states from the architecture: bookable, taken, or blocked. */
export const SLOT_STATUSES = ['AVAILABLE', 'BOOKED', 'BLOCKED'] as const;

/**
 * One bookable time slot for one doctor (architecture §6.1 `doctorSlots`:
 * `_id`, `doctorId`, `startsAt`, `endsAt`, `status`, `appointmentId`).
 * Timestamps are UTC BSON Dates; conversion to hospital wall time happens
 * only at the API/UI edges (`src/lib/hospital-timezone.ts`).
 */
const doctorSlotSchema = new Schema({
  doctorId: { type: Schema.Types.ObjectId, ref: 'DoctorProfile', required: true },
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  status: { type: String, required: true, enum: [...SLOT_STATUSES], default: 'AVAILABLE' },
  /** Null until an appointment owns this slot; slot generation never touches it. */
  appointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', default: null },
}, { versionKey: false });

// Architecture §6.1/§9.3: unique { doctorId, startsAt } so the same doctor
// never receives duplicate slot documents for the same start time — this is
// what makes repeated generation idempotent. Name taken from the
// architecture's createIndex example.
doctorSlotSchema.index(
  { doctorId: 1, startsAt: 1 },
  { unique: true, name: 'uniq_doctor_slot_start' },
);

// Architecture §16: find available slots ({ doctorId, startsAt, status }).
doctorSlotSchema.index({ doctorId: 1, startsAt: 1, status: 1 });

export type DoctorSlotDocument = InferSchemaType<typeof doctorSlotSchema>;

function buildDoctorSlotModel() {
  return model('DoctorSlot', doctorSlotSchema);
}
export const DoctorSlot = (models.DoctorSlot ?? buildDoctorSlotModel()) as ReturnType<typeof buildDoctorSlotModel>;
