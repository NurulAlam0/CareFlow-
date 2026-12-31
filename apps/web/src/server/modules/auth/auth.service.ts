import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { env } from '../../config/env';
import { AppError } from '../../errors/app-error';
import { createOpaqueToken, hashToken } from '../../security/crypto';
import { createReference } from '../../utils/references';
import { PatientProfile } from '../patients/patient-profile.model';
import { Session } from './session.model';
import { User, type Role } from '../users/user.model';
import type { LoginInput, RegisterInput } from './auth.validation';

type SafeUser = {
  id: string;
  fullName: string;
  email?: string;
  phone?: string;
  role: Role;
  status: string;
  avatarUrl?: string;
  patientNumber?: string;
};

type AuthResult = { user: SafeUser; accessToken: string; refreshToken: string };

function normalizeEmail(value?: string): string | undefined {
  const normalized = value?.trim().toLowerCase();
  return normalized || undefined;
}

function normalizePhone(value?: string): string | undefined {
  const normalized = value?.trim().replace(/[\s()-]/g, '');
  return normalized || undefined;
}

export function publicUser(user: any, patientNumber?: string): SafeUser {
  return {
    id: String(user._id),
    fullName: user.fullName,
    ...(user.email ? { email: user.email } : {}),
    ...(user.phone ? { phone: user.phone } : {}),
    role: user.role,
    status: user.status,
    ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
    ...(patientNumber ? { patientNumber } : {}),
  };
}

function createAccessToken(user: { _id: unknown; role: Role }): string {
  return jwt.sign({ role: user.role }, env.JWT_ACCESS_SECRET, {
    subject: String(user._id),
    expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'],
    issuer: 'careflow-api',
    audience: 'careflow-web',
  });
}

async function createSession(user: any, deviceInfo?: string, familyId = randomUUID()): Promise<AuthResult> {
  const refreshToken = createOpaqueToken();
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  await Session.create({
    userId: user._id,
    refreshTokenHash: hashToken(refreshToken),
    familyId,
    deviceInfo: deviceInfo?.slice(0, 300),
    expiresAt,
  });
  const patient = user.role === 'patient' ? await PatientProfile.findOne({ userId: user._id }).select('patientNumber').lean() : null;
  return { user: publicUser(user, patient?.patientNumber), accessToken: createAccessToken(user), refreshToken };
}

export async function registerPatient(input: RegisterInput, deviceInfo?: string): Promise<AuthResult> {
  const email = normalizeEmail(input.email);
  const phone = normalizePhone(input.phone);
  const passwordHash = await bcrypt.hash(input.password, 12);
  const mongoSession = await mongoose.startSession();
  let createdUser: any;
  let patientNumber = '';

  try {
    await mongoSession.withTransaction(async () => {
      const [user] = await User.create([{
        fullName: input.fullName.trim(),
        ...(email ? { email } : {}),
        ...(phone ? { phone } : {}),
        passwordHash,
        role: 'patient',
        status: 'active',
      }], { session: mongoSession });
      patientNumber = createReference('PAT');
      await PatientProfile.create([{
        userId: user._id,
        patientNumber,
      }], { session: mongoSession });
      createdUser = user;
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      throw new AppError(409, 'DUPLICATE_RESOURCE', 'An account already exists with this email address or phone number.');
    }
    throw error;
  } finally {
    await mongoSession.endSession();
  }

  return createSession(createdUser, deviceInfo);
}

export async function login(input: LoginInput, deviceInfo?: string): Promise<AuthResult> {
  const identifier = input.identifier.trim();
  const normalizedEmail = normalizeEmail(identifier);
  const normalizedPhone = normalizePhone(identifier);
  const user = await User.findOne({
    $or: [
      ...(normalizedEmail ? [{ email: normalizedEmail }] : []),
      ...(normalizedPhone ? [{ phone: normalizedPhone }] : []),
    ],
  }).select('+passwordHash');

  if (!user || !user.passwordHash || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email/phone or password is incorrect.');
  }
  if (user.status !== 'active') {
    throw new AppError(403, 'ACCOUNT_UNAVAILABLE', 'This account is not active. Please contact the administrator.');
  }

  user.lastLoginAt = new Date();
  await user.save();
  return createSession(user, deviceInfo);
}

export type GooglePatientIdentity = {
  sub: string;
  email: string;
  name?: string;
};

type GoogleLoginUser = NonNullable<Awaited<ReturnType<typeof User.findOne>>>;

async function createGooglePatientSession(user: GoogleLoginUser, deviceInfo?: string): Promise<AuthResult> {
  if (user.role !== 'patient') {
    throw new AppError(403, 'GOOGLE_PATIENT_ONLY', 'Google sign-in is available for patient accounts only.');
  }
  if (user.status !== 'active') {
    throw new AppError(403, 'ACCOUNT_UNAVAILABLE', 'This account is not active. Please contact the administrator.');
  }
  user.lastLoginAt = new Date();
  await user.save();
  return createSession(user, deviceInfo);
}

export async function loginWithGoogle(
  identity: GooglePatientIdentity,
  deviceInfo?: string,
): Promise<AuthResult> {
  const email = normalizeEmail(identity.email);
  if (!email || !identity.sub.trim()) {
    throw new AppError(502, 'GOOGLE_PROFILE_INVALID', 'Google did not provide a verified account profile.');
  }

  const linkedUser = await User.findOne({ googleSub: identity.sub });
  if (linkedUser) return createGooglePatientSession(linkedUser, deviceInfo);

  const existingEmailUser = await User.findOne({ email }).select('_id').lean();
  if (existingEmailUser) {
    throw new AppError(
      409,
      'GOOGLE_ACCOUNT_EXISTS',
      'An account already uses this email. Sign in with your existing method; Google sign-in does not link existing accounts.',
    );
  }

  const mongoSession = await mongoose.startSession();
  let createdUser: GoogleLoginUser | undefined;
  let concurrentLogin: GoogleLoginUser | null = null;
  try {
    await mongoSession.withTransaction(async () => {
      const fallbackName = email.split('@')[0] || 'Google Patient';
      const fullName = (identity.name?.trim() || fallbackName).slice(0, 120);
      const [user] = await User.create([{
        fullName,
        email,
        googleSub: identity.sub,
        emailVerifiedAt: new Date(),
        role: 'patient',
        status: 'active',
        lastLoginAt: new Date(),
      }], { session: mongoSession });

      await PatientProfile.create([{
        userId: user._id,
        patientNumber: createReference('PAT'),
      }], { session: mongoSession });
      createdUser = user;
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      concurrentLogin = await User.findOne({ googleSub: identity.sub });
      if (!concurrentLogin) {
        throw new AppError(
          409,
          'GOOGLE_ACCOUNT_EXISTS',
          'An account already uses this email. Sign in with your existing method; Google sign-in does not link existing accounts.',
        );
      }
    } else {
      throw error;
    }
  } finally {
    await mongoSession.endSession();
  }

  if (concurrentLogin) return createGooglePatientSession(concurrentLogin, deviceInfo);
  if (!createdUser) throw new Error('Google patient account creation completed without a user.');
  return createSession(createdUser, deviceInfo);
}

export async function rotateRefreshToken(rawToken: string | undefined, deviceInfo?: string): Promise<AuthResult> {
  if (!rawToken) throw new AppError(401, 'UNAUTHENTICATED', 'Your session has expired. Please sign in again.');
  const nextToken = createOpaqueToken();
  const now = new Date();
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  const session = await Session.findOneAndUpdate(
    { refreshTokenHash: hashToken(rawToken), revokedAt: null, expiresAt: { $gt: now } },
    { $set: { refreshTokenHash: hashToken(nextToken), expiresAt, deviceInfo: deviceInfo?.slice(0, 300) } },
    { new: true },
  );
  if (!session) throw new AppError(401, 'UNAUTHENTICATED', 'Your session is invalid or expired. Please sign in again.');

  const user = await User.findById(session.userId);
  if (!user || user.status !== 'active') {
    await Session.updateOne({ _id: session._id }, { $set: { revokedAt: now } });
    throw new AppError(401, 'UNAUTHENTICATED', 'Your account is unavailable. Please sign in again.');
  }
  const patient = user.role === 'patient' ? await PatientProfile.findOne({ userId: user._id }).select('patientNumber').lean() : null;
  return { user: publicUser(user, patient?.patientNumber), accessToken: createAccessToken(user), refreshToken: nextToken };
}

export async function revokeRefreshToken(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  await Session.updateOne(
    { refreshTokenHash: hashToken(rawToken), revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

export async function getCurrentUser(userId: string): Promise<SafeUser> {
  const user = await User.findById(userId).select('-passwordHash').lean();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
  const patient = user.role === 'patient' ? await PatientProfile.findOne({ userId: user._id }).select('patientNumber').lean() : null;
  return publicUser(user, patient?.patientNumber);
}
