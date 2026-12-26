import { Schema, model, models, type InferSchemaType } from 'mongoose';

/** Recurring local schedule times use the 24-hour `HH:mm` format. */
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const scheduleBreakSchema = new Schema({
  startTime: { type: String, required: true, trim: true, match: TIME_PATTERN },
  endTime: { type: String, required: true, trim: true, match: TIME_PATTERN },
}, { _id: true });

const doctorScheduleSchema = new Schema({
  doctorId: { type: Schema.Types.ObjectId, ref: 'DoctorProfile', required: true, index: true },
  /** 0 = Sunday … 6 = Saturday, matching JavaScript's `Date#getDay()`. */
  weekday: { type: Number, required: true, min: 0, max: 6 },
  startTime: { type: String, required: true, trim: true, match: TIME_PATTERN },
  endTime: { type: String, required: true, trim: true, match: TIME_PATTERN },
  slotMinutes: { type: Number, required: true, min: 5, max: 240 },
  breaks: { type: [scheduleBreakSchema], default: [] },
  isActive: { type: Boolean, default: true, required: true },
}, { timestamps: true, versionKey: false });

// Architecture index: "Find active weekly schedules" ({ doctorId, weekday, isActive }).
doctorScheduleSchema.index({ doctorId: 1, weekday: 1, isActive: 1 });

// Chosen schema rule: at most ONE active schedule per doctor/weekday. The
// index is partial so inactive (disabled/historical) rows for the same day
// remain allowed; the application maps a duplicate-key race to 409. Named
// explicitly so it can never collide with the lookup index above.
doctorScheduleSchema.index(
  { doctorId: 1, weekday: 1 },
  { name: 'doctor_schedule_active_doctor_weekday_unique', unique: true, partialFilterExpression: { isActive: true } },
);

export type DoctorScheduleDocument = InferSchemaType<typeof doctorScheduleSchema>;

function buildDoctorScheduleModel() {
  return model('DoctorSchedule', doctorScheduleSchema);
}
export const DoctorSchedule = (models.DoctorSchedule ?? buildDoctorScheduleModel()) as ReturnType<typeof buildDoctorScheduleModel>;
