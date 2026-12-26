import { Schema, model, models, type InferSchemaType } from 'mongoose';

/**
 * One queue counter per doctor per hospital-local day (architecture §7.1/§9.3:
 * serial numbers are assigned per doctor per appointment date and must never
 * repeat for that doctor/date). `lastSerial` is incremented atomically with
 * `$inc` inside the booking transaction, so a rolled-back booking never
 * consumes a serial number.
 */
const queueCounterSchema = new Schema({
  doctorId: { type: Schema.Types.ObjectId, ref: 'DoctorProfile', required: true },
  /** Hospital-local `YYYY-MM-DD` (Asia/Dhaka) the serials belong to. */
  dateKey: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  lastSerial: { type: Number, required: true, min: 0, default: 0 },
}, { versionKey: false });

// Architecture §9.3: exactly one counter per doctor/date.
queueCounterSchema.index(
  { doctorId: 1, dateKey: 1 },
  { unique: true, name: 'uniq_doctor_date_key' },
);

export type QueueCounterDocument = InferSchemaType<typeof queueCounterSchema>;

function buildQueueCounterModel() {
  return model('QueueCounter', queueCounterSchema);
}
export const QueueCounter = (models.QueueCounter ?? buildQueueCounterModel()) as ReturnType<typeof buildQueueCounterModel>;
