import { Schema, model, models, type InferSchemaType } from 'mongoose';

export const roles = ['admin', 'doctor', 'receptionist', 'patient'] as const;
export type Role = (typeof roles)[number];
export const accountStatuses = ['active', 'suspended', 'invited'] as const;
export type AccountStatus = (typeof accountStatuses)[number];

const userSchema = new Schema({
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  // NOTE: `sparse` intentionally lives only on the explicit schema.index() calls
  // below. Declaring it here as well made Mongoose register TWO index definitions
  // for the same key, and it silently dropped the `unique` option from the second
  // one (Mongoose logs "Duplicate schema index" and keeps the first definition).
  email: { type: String, trim: true, lowercase: true },
  phone: { type: String, trim: true },
  passwordHash: { type: String, select: false },
  googleSub: { type: String, trim: true },
  role: { type: String, enum: roles, required: true, index: true },
  status: { type: String, enum: accountStatuses, default: 'active', required: true },
  emailVerifiedAt: Date,
  phoneVerifiedAt: Date,
  avatarUrl: String,
  lastLoginAt: Date,
}, { timestamps: true, versionKey: false });

userSchema.index({ email: 1 }, { unique: true, sparse: true });
userSchema.index({ phone: 1 }, { unique: true, sparse: true });
userSchema.index({ googleSub: 1 }, { unique: true, sparse: true });
userSchema.index({ role: 1, status: 1 });

export type UserDocument = InferSchemaType<typeof userSchema>;

// Re-registering the same schema name would throw in Next.js dev hot reload, so the
// already-compiled model is reused when present (same pattern as the Express app).
function buildUserModel() {
  return model('User', userSchema);
}
export const User = (models.User ?? buildUserModel()) as ReturnType<typeof buildUserModel>;
