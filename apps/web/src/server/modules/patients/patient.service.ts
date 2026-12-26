import mongoose from 'mongoose';
import { AppError } from '../../errors/app-error';
import { AuditLog } from '../audit/audit-log.model';
import { User } from '../users/user.model';
import { PatientProfile } from './patient-profile.model';
import type { UpdatePatientProfileInput } from './patient.validation';

/**
 * Safe shape of the linked User account for the profile owner: identity and
 * contact fields only — never `passwordHash` (already `select: false`),
 * verification timestamps, `lastLoginAt` or any session material.
 */
function shapeUser(user: any) {
  return {
    id: String(user._id),
    fullName: user.fullName,
    ...(user.email ? { email: user.email } : {}),
    ...(user.phone ? { phone: user.phone } : {}),
    role: user.role,
    status: user.status,
  };
}

function shapeProfile(profile: any) {
  if (!profile) return null;
  return {
    patientNumber: profile.patientNumber,
    dateOfBirth: profile.dateOfBirth ?? null,
    gender: profile.gender ?? null,
    bloodGroup: profile.bloodGroup ?? null,
    address: profile.address
      ? {
          line1: profile.address.line1 ?? null,
          city: profile.address.city ?? null,
          postalCode: profile.address.postalCode ?? null,
        }
      : null,
    emergencyContact: profile.emergencyContact
      ? {
          name: profile.emergencyContact.name ?? null,
          relationship: profile.emergencyContact.relationship ?? null,
          phone: profile.emergencyContact.phone ?? null,
        }
      : null,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

/**
 * GET /api/v1/patients/me — the caller's own account + profile. The identity
 * always comes from the verified session (`userId`), never from client input.
 * A missing profile is reported as `profile: null` (safe empty state), not an
 * error: the account exists but has no profile record yet.
 */
export async function getOwnProfile(userId: string) {
  const user = await User.findById(userId).lean();
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Your session is invalid. Please sign in again.');
  const profile = await PatientProfile.findOne({ userId: user._id }).lean();
  return { user: shapeUser(user), profile: shapeProfile(profile) };
}

/**
 * PATCH /api/v1/patients/me — updates only PatientProfile fields for the
 * session's own patient. The linked User, `patientNumber` and `userId` are
 * never writable here (enforced by the strict schema and by only ever
 * resolving the profile through the session identity).
 */
export async function updateOwnProfile(userId: string, input: UpdatePatientProfileInput, requestId?: string) {
  const profile = await PatientProfile.findOne({ userId }).lean();
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Patient profile was not found.');

  const update: Record<string, unknown> = { ...input };
  if ('dateOfBirth' in update) {
    update.dateOfBirth = input.dateOfBirth ? new Date(input.dateOfBirth) : null;
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const updated = await PatientProfile.findByIdAndUpdate(
        profile._id,
        { $set: update },
        { new: true, runValidators: true, session },
      );
      if (!updated) throw new AppError(404, 'NOT_FOUND', 'Patient profile was not found.');
      await AuditLog.create([{
        actorUserId: userId, action: 'patient.profile.updated', resourceType: 'patient',
        resourceId: String(profile._id), summary: { changedFields: Object.keys(input) }, requestId,
      }], { session });
    });
  } finally {
    await session.endSession();
  }
  return getOwnProfile(userId);
}
