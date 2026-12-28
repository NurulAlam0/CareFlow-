import { Schema, model, models, type InferSchemaType } from 'mongoose';

/** Local lifecycle of the one Zoom meeting owned by an appointment. */
export const ZOOM_MEETING_STATUSES = [
  /** Placeholder row reserved before Zoom is called (guards concurrent creates). */
  'creating',
  'scheduled',
  'started',
  'ended',
  'cancelled',
  /** The appointment time changed and Zoom could not be updated. */
  'stale',
  /** Zoom rejected the create call; the reservation was released. */
  'failed',
] as const;

/**
 * One Zoom meeting per appointment (Prompt 34E).
 *
 * `active` plus the unique partial index below is what makes meeting creation
 * idempotent at the database level: a concurrent second creator loses on the
 * index instead of producing a second Zoom meeting.
 *
 * Deliberately NOT stored: the OAuth access token, and the host `start_url`.
 * The start link expires every two hours anyway, so the assigned doctor
 * retrieves a fresh one from Zoom through the authorized start action.
 */
const zoomMeetingSchema = new Schema({
  appointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', required: true },
  doctorId: { type: Schema.Types.ObjectId, ref: 'DoctorProfile', required: true },
  patientId: { type: Schema.Types.ObjectId, ref: 'PatientProfile', required: true },
  /** Zoom meeting id in long format; stored as a string per Zoom's guidance. */
  zoomMeetingId: { type: String, trim: true },
  joinUrl: { type: String, trim: true },
  topic: { type: String, trim: true, maxlength: 200 },
  /** Zoom user (email) the meeting was created for — the meeting's host. */
  hostEmail: { type: String, trim: true },
  /** UTC copy of the appointment slot at creation time; drift triggers a sync. */
  scheduledStartsAt: { type: Date, required: true },
  scheduledEndsAt: { type: Date, required: true },
  durationMinutes: { type: Number, required: true, min: 1, max: 1440 },
  timezone: { type: String, required: true, default: 'Asia/Dhaka' },
  status: { type: String, enum: [...ZOOM_MEETING_STATUSES], required: true, default: 'creating' },
  /** Latest status Zoom reported: waiting / started / finished. */
  zoomStatus: { type: String, enum: ['waiting', 'started', 'finished'] },
  lastSyncedAt: { type: Date },
  active: { type: Boolean, required: true, default: true },
}, { timestamps: true, versionKey: false });

// Architecture-style naming: only ONE live meeting may own an appointment.
// Retired meetings (cancelled/stale/failed) keep their history in the
// collection while freeing the slot for a replacement meeting.
zoomMeetingSchema.index(
  { appointmentId: 1 },
  { unique: true, partialFilterExpression: { active: true }, name: 'uniq_active_zoom_meeting_per_appointment' },
);

zoomMeetingSchema.index({ doctorId: 1, status: 1 });
zoomMeetingSchema.index({ appointmentId: 1, createdAt: -1 });

export type ZoomMeetingDocument = InferSchemaType<typeof zoomMeetingSchema>;

function buildZoomMeetingModel() {
  return model('ZoomMeeting', zoomMeetingSchema);
}
export const ZoomMeeting = (models.ZoomMeeting ?? buildZoomMeetingModel()) as ReturnType<typeof buildZoomMeetingModel>;
