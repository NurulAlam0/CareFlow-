import { Schema, model, models, type InferSchemaType } from 'mongoose';

/**
 * Schedule exception (leave / blocked period), per architecture:
 * `scheduleExceptions` = `_id`, `doctorId`, `startsAt`, `endsAt`, `reason`,
 * `type`. Timestamps are stored as UTC BSON Date values; conversion to and
 * from hospital-local wall time happens only at the API edges
 * (`src/lib/hospital-timezone.ts`).
 */
const scheduleExceptionSchema = new Schema({
  doctorId: { type: Schema.Types.ObjectId, ref: 'DoctorProfile', required: true, index: true },
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  reason: { type: String, required: true, trim: true, maxlength: 500 },
  type: { type: String, required: true, enum: ['leave', 'unavailable'] },
}, { timestamps: true, versionKey: false });

// Architecture index: "Find blocked periods" ({ doctorId, startsAt, endsAt }).
scheduleExceptionSchema.index({ doctorId: 1, startsAt: 1, endsAt: 1 });

export type ScheduleExceptionDocument = InferSchemaType<typeof scheduleExceptionSchema>;

function buildScheduleExceptionModel() {
  return model('ScheduleException', scheduleExceptionSchema);
}
export const ScheduleException = (models.ScheduleException ?? buildScheduleExceptionModel()) as ReturnType<typeof buildScheduleExceptionModel>;
