import { Schema, model, models, type InferSchemaType } from 'mongoose';

export const roles = ['admin', 'doctor', 'receptionist', 'patient'] as const;
export type Role = (typeof roles)[number];
export const accountStatuses = ['active', 'suspended', 'invited'] as const;

const userSchema = new Schema({
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, trim: true, lowercase: true, sparse: true },
  phone: { type: String, trim: true, sparse: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: roles, required: true, index: true },
  status: { type: String, enum: accountStatuses, default: 'active', required: true },
  emailVerifiedAt: Date,
  phoneVerifiedAt: Date,
  avatarUrl: String,
  lastLoginAt: Date,
}, { timestamps: true, versionKey: false });

userSchema.index({ email: 1 }, { unique: true, sparse: true });
userSchema.index({ phone: 1 }, { unique: true, sparse: true });
userSchema.index({ role: 1, status: 1 });

export type UserDocument = InferSchemaType<typeof userSchema>;
export const User = models.User || model('User', userSchema);
