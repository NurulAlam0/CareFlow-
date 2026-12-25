import { Schema, model, models } from 'mongoose';

const sessionSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  refreshTokenHash: { type: String, required: true, unique: true, select: false },
  familyId: { type: String, required: true, index: true },
  deviceInfo: { type: String, maxlength: 300 },
  expiresAt: { type: Date, required: true },
  revokedAt: Date,
}, { timestamps: true, versionKey: false });

sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

function buildSessionModel() {
  return model('Session', sessionSchema);
}
export const Session = (models.Session ?? buildSessionModel()) as ReturnType<typeof buildSessionModel>;
