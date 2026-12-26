import { Schema, model, models } from 'mongoose';

/**
 * Single-use invitation tokens for staff accounts (Doctor/Receptionist).
 *
 * Only the SHA-256 hash of the token is stored; the raw token is returned only
 * through the development-only preview (never in production responses).
 */
const invitationSchema = new Schema({
  tokenHash: { type: String, required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  email: { type: String, required: true, trim: true, lowercase: true },
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  role: { type: String, enum: ['doctor', 'receptionist'], required: true },
  expiresAt: { type: Date, required: true },
  usedAt: Date,
}, { timestamps: true, versionKey: false });

invitationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

function buildInvitationModel() {
  return model('Invitation', invitationSchema);
}
export const Invitation = (models.Invitation ?? buildInvitationModel()) as ReturnType<typeof buildInvitationModel>;
