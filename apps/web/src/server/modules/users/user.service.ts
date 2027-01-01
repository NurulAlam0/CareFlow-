import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose, { type QueryFilter } from 'mongoose';
import { env } from '../../config/env';
import { AppError } from '../../errors/app-error';
import { AuditLog } from '../audit/audit-log.model';
import { Session } from '../auth/session.model';
import { User, type AccountStatus, type Role, type UserDocument } from './user.model';
import { Invitation } from './invitation.model';
import { PatientProfile } from '../patients/patient-profile.model';
import { publicUser } from '../auth/auth.service';
import { createOpaqueToken, hashToken } from '../../security/crypto';
import type { AcceptInvitationInput, InviteInput, UpdateStatusInput } from './user.validation';

/** Invitation tokens are valid for 24 hours. */
export const INVITATION_TTL_MS = 24 * 60 * 60 * 1000;

export async function listUsers(options: { search?: string; role?: Role; status?: AccountStatus; page: number; limit: number }) {
  const filter: QueryFilter<UserDocument> = {};
  if (options.search) {
    const pattern = options.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [{ fullName: { $regex: pattern, $options: 'i' } }, { email: { $regex: pattern, $options: 'i' } }];
  }
  if (options.role) filter.role = options.role;
  if (options.status) filter.status = options.status;
  const [items, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip((options.page - 1) * options.limit).limit(options.limit).lean(),
    User.countDocuments(filter),
  ]);
  // Patient numbers live on PatientProfile — join them so patient rows show
  // their record ID. publicUser() gives the same safe shape the rest of the
  // API returns (id + profile fields only; never lastLoginAt/passwordHash/etc).
  const patientProfiles = await PatientProfile.find({ userId: { $in: items.map((item) => item._id) } })
    .select('userId patientNumber')
    .lean();
  const numberByUser = new Map(patientProfiles.map((profile) => [String(profile.userId), profile.patientNumber]));
  return {
    items: items.map((item) => publicUser(item, numberByUser.get(String(item._id)))),
    pagination: { page: options.page, limit: options.limit, total, pages: Math.ceil(total / options.limit) },
  };
}

export async function createInvitedUser(input: InviteInput, actorUserId: string, requestId?: string) {
  const email = input.email.trim().toLowerCase();
  const existing = await User.findOne({ email }).lean();
  if (existing) throw new AppError(409, 'DUPLICATE_RESOURCE', 'An account with this email address already exists.');

  const token = createOpaqueToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
  // The account starts without a usable password: it can only receive one when
  // the invitation is accepted.
  const placeholderHash = await bcrypt.hash(randomUUID(), 12);
  const session = await mongoose.startSession();
  let user: any;
  let invitation: any;
  try {
    await session.withTransaction(async () => {
      const [created] = await User.create([{
        fullName: input.fullName.trim(),
        email,
        passwordHash: placeholderHash,
        role: input.role,
        status: 'invited',
      }], { session });
      const [inv] = await Invitation.create([{
        tokenHash,
        userId: created._id,
        email,
        fullName: input.fullName.trim(),
        role: input.role,
        expiresAt,
      }], { session });
      await AuditLog.create([{
        actorUserId, action: 'user.invited', resourceType: 'user',
        resourceId: String(created._id), summary: { email, role: input.role }, requestId,
      }], { session });
      user = created;
      invitation = inv;
    });
  } finally {
    await session.endSession();
  }

  const result = {
    user: publicUser(user),
    invitation: {
      id: String(invitation._id),
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
      used: false,
      // Returned once to the inviting Admin (this endpoint is Admin-only) so
      // they can share the accept link; only the token hash is stored.
      previewToken: token,
    },
  };
  return result;
}

/**
 * Issue a fresh invitation link for a still-invited staff account, replacing
 * any previous unused invitation. Returns the raw token once to the Admin.
 */
export async function resendInvitation(id: string, actorUserId: string, requestId?: string) {
  const user = await User.findById(id).lean();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
  if (user.status !== 'invited') {
    throw new AppError(409, 'VALIDATION_ERROR', 'Only invited accounts can receive a new invitation link.');
  }
  const token = createOpaqueToken();
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await Invitation.deleteMany({ userId: user._id, usedAt: null }, { session });
      await Invitation.create([{
        tokenHash: hashToken(token),
        userId: user._id,
        email: user.email as string,
        fullName: user.fullName,
        role: user.role as 'doctor' | 'receptionist',
        expiresAt,
      }], { session });
      await AuditLog.create([{
        actorUserId, action: 'user.invitation.resent', resourceType: 'user',
        resourceId: String(user._id), summary: { email: user.email, role: user.role }, requestId,
      }], { session });
    });
  } finally {
    await session.endSession();
  }
  return { user: publicUser(user), invitation: { email: user.email, role: user.role, expiresAt, previewToken: token } };
}

export async function getUserById(id: string) {
  const user = await User.findById(id).select('-passwordHash').lean();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
  return publicUser(user);
}

/**
 * Allows only active <-> suspended transitions, rejects self-suspension,
 * role escalation (enforced by the strict request schema) and protecting the
 * last active admin account. Suspending revokes all of the user's sessions;
 * reactivating does not restore revoked sessions.
 */
export async function setUserStatus(id: string, input: UpdateStatusInput, actorUserId: string, requestId?: string) {
  const user = await User.findById(id).lean();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
  if (input.status === user.status) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Status must change to a different state.');
  }
  if (user.status === 'invited') {
    // An invited account is not part of the active <-> suspended lifecycle: it
    // only becomes active when the single-use invitation is accepted.
    throw new AppError(409, 'VALIDATION_ERROR', 'Invited accounts become active only by accepting their invitation.');
  }
  if (user.role === 'admin' && input.status === 'suspended') {
    // Protecting the last active admin: the target may not be suspended if no
    // other admin would remain active.
    const activeAdminCount = await User.countDocuments({
      role: 'admin',
      status: 'active',
      _id: { $ne: user._id },
    });
    if (activeAdminCount <= 0) {
      throw new AppError(409, 'LAST_ADMIN_PROTECTED', 'At least one active admin account is required.');
    }
  }
  if (String(user._id) === actorUserId) {
    throw new AppError(403, 'FORBIDDEN', 'You cannot change your own account status.');
  }

  const session = await mongoose.startSession();
  let updated: any;
  try {
    await session.withTransaction(async () => {
      const target = await User.findByIdAndUpdate(id, { $set: { status: input.status } }, { new: true, runValidators: true, session });
      if (!target) throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
      if (input.status === 'suspended') {
        // Revoke every session of the suspended user.
        await Session.updateMany({ userId: target._id, revokedAt: null }, { $set: { revokedAt: new Date() } }, { session });
      }
      await AuditLog.create([{
        actorUserId, action: 'user.status.updated', resourceType: 'user',
        resourceId: String(id), summary: { status: input.status, previousStatus: user.status }, requestId,
      }], { session });
      updated = target;
    });
  } finally {
    await session.endSession();
  }
  return publicUser(updated);
}

export async function acceptInvitation(input: AcceptInvitationInput, requestId?: string) {
  const tokenHash = hashToken(input.token);
  const now = new Date();
  const invitation = await Invitation.findOne({ tokenHash }).lean();
  if (!invitation) {
    throw new AppError(401, 'UNAUTHENTICATED', 'The invitation token is invalid, expired or has already been used.');
  }

  const session = await mongoose.startSession();
  let user: any;
  try {
    await session.withTransaction(async () => {
      // Atomically claim the invitation (single-use); expired or already used
      // tokens produce no match and the transaction is rolled back.
      const claimed = await Invitation.findOneAndUpdate(
        { _id: invitation._id, usedAt: null, expiresAt: { $gt: now } },
        { $set: { usedAt: now } },
        { new: true, session },
      );
      if (!claimed) {
        throw new AppError(401, 'UNAUTHENTICATED', 'The invitation token is invalid, expired or has already been used.');
      }
      const target = await User.findByIdAndUpdate(
        claimed.userId,
        { $set: { status: 'active', passwordHash: await bcrypt.hash(input.password, 12) } },
        { new: true, session },
      );
      if (!target) throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
      await AuditLog.create([{
        actorUserId: String(target._id), action: 'user.invitation.accepted', resourceType: 'user',
        resourceId: String(target._id), summary: { email: target.email }, requestId,
      }], { session });
      user = target;
    });
  } finally {
    await session.endSession();
  }
  return { user: publicUser(user) };
}
