import mongoose, { type QueryFilter } from 'mongoose';
import { AppError } from '../../errors/app-error';
import { createReference } from '../../utils/references';
import { AuditLog } from '../audit/audit-log.model';
import { Department } from '../departments/department.model';
import { User, type UserDocument } from '../users/user.model';
import { DoctorProfile, type DoctorProfileDocument } from './doctor-profile.model';
import type { CreateDoctorInput, UpdateDoctorInput } from './doctor.validation';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Safe serialization of a (populated) doctor profile. The linked user is
 * reduced to `id` + `fullName` for non-admin callers; email/role/status are
 * only ever returned to Admin. Password hashes and session material are never
 * part of the shape (and `passwordHash` is `select: false` on the User schema).
 */
function shapeDoctor(item: any, isAdmin: boolean) {
  const user = item.userId && typeof item.userId === 'object' ? item.userId : null;
  return {
    _id: String(item._id),
    doctorCode: item.doctorCode,
    user: user
      ? {
          id: String(user._id),
          fullName: user.fullName,
          ...(isAdmin ? { email: user.email, role: user.role, status: user.status } : {}),
        }
      : null,
    departmentIds: (item.departmentIds ?? []).map((department: any) =>
      department && typeof department === 'object'
        ? { _id: String(department._id), name: department.name, slug: department.slug, isActive: department.isActive }
        : String(department),
    ),
    specialty: item.specialty ?? '',
    qualifications: item.qualifications ?? [],
    consultationFeeMinor: item.consultationFeeMinor,
    currency: item.currency,
    bio: item.bio ?? '',
    profileImageUrl: item.profileImageUrl ?? '',
    isActive: item.isActive,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

/** A profile is available to non-admin callers only when it is active, its
 * linked user is an active doctor account, and at least one of its
 * departments is active. */
function isPubliclyVisible(profile: any): boolean {
  if (!profile?.isActive) return false;
  const user = profile.userId;
  if (!user || typeof user !== 'object' || user.role !== 'doctor' || user.status !== 'active') return false;
  return Array.isArray(profile.departmentIds) && profile.departmentIds.some((department: any) => department?.isActive);
}

export async function listDoctors(options: {
  search?: string;
  departmentId?: string;
  /** The caller is an Admin: shape linked-user data with email/role/status. */
  isAdmin: boolean;
  /** Admin-only: include inactive profiles, suspended users and inactive departments. */
  includeInactive: boolean;
  page: number;
  limit: number;
}) {
  const activeOnly = !options.includeInactive;

  // The profile itself carries no name: filter and search through the linked
  // Doctor user, applying the account-status half of the visibility policy.
  const userFilter: QueryFilter<UserDocument> = { role: 'doctor' };
  if (activeOnly) userFilter.status = 'active';
  if (options.search) {
    const pattern = escapeRegex(options.search);
    userFilter.$or = [{ fullName: { $regex: pattern, $options: 'i' } }, { email: { $regex: pattern, $options: 'i' } }];
  }
  const userIds = await User.find(userFilter).distinct('_id');

  const filter: QueryFilter<DoctorProfileDocument> = { userId: { $in: userIds } };
  if (activeOnly) filter.isActive = true;
  const departmentConditions: Record<string, unknown>[] = [];
  if (options.departmentId) departmentConditions.push({ departmentIds: options.departmentId });
  if (activeOnly) {
    // "Available" doctors must be linked to at least one active department.
    const activeDepartmentIds = await Department.find({ isActive: true }).distinct('_id');
    departmentConditions.push({ departmentIds: { $in: activeDepartmentIds } });
  }
  if (departmentConditions.length > 0) filter.$and = departmentConditions;

  const [items, total] = await Promise.all([
    DoctorProfile.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((options.page - 1) * options.limit)
      .limit(options.limit)
      .populate('userId', 'fullName email role status')
      .populate('departmentIds', 'name slug isActive')
      .lean(),
    DoctorProfile.countDocuments(filter),
  ]);
  return {
    items: items.map((item) => shapeDoctor(item, options.isAdmin)),
    pagination: { page: options.page, limit: options.limit, total, pages: Math.ceil(total / options.limit) },
  };
}

export async function getDoctorById(id: string, isAdmin: boolean) {
  const profile = await DoctorProfile.findById(id)
    .populate('userId', 'fullName email role status')
    .populate('departmentIds', 'name slug isActive')
    .lean();
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');
  if (!isAdmin && !isPubliclyVisible(profile)) {
    // Not visible to this caller: answer exactly like a missing profile so
    // inactive doctors are not discoverable through the detail endpoint.
    throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');
  }
  return shapeDoctor(profile, isAdmin);
}

/**
 * GET /api/v1/doctors/me — the signed-in doctor's own profile (Doctor role).
 * The owner sees their own linked-account fields (email, status) exactly like
 * Admin would; password hashes and session material are never part of the shape.
 */
export async function getOwnDoctorProfile(userId: string) {
  const profile = await DoctorProfile.findOne({ userId })
    .populate('userId', 'fullName email role status')
    .populate('departmentIds', 'name slug isActive')
    .lean();
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');
  return shapeDoctor(profile, true);
}

export async function createDoctor(input: CreateDoctorInput, actorUserId: string, requestId?: string) {
  const user = await User.findById(input.userId).lean();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'The linked user account was not found.');
  if (user.role !== 'doctor') {
    throw new AppError(422, 'VALIDATION_ERROR', 'The linked user account must have the doctor role.');
  }

  const departmentIds = [...new Set(input.departmentIds)];
  const departments = await Department.find({ _id: { $in: departmentIds } }).lean();
  if (departments.length !== departmentIds.length) {
    throw new AppError(422, 'VALIDATION_ERROR', 'One or more selected departments do not exist.');
  }
  if (departments.some((department) => !department.isActive)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Selected departments must be active.');
  }

  const existing = await DoctorProfile.findOne({ userId: user._id }).lean();
  if (existing) throw new AppError(409, 'DUPLICATE_RESOURCE', 'This user already has a doctor profile.');

  const doctorCode = createReference('DOC');
  const session = await mongoose.startSession();
  let createdId = '';
  try {
    await session.withTransaction(async () => {
      const [created] = await DoctorProfile.create([{
        userId: user._id,
        doctorCode,
        departmentIds,
        specialty: input.specialty,
        qualifications: input.qualifications ?? [],
        consultationFeeMinor: input.consultationFeeMinor,
        bio: input.bio,
        isActive: input.isActive ?? true,
      }], { session });
      await AuditLog.create([{
        actorUserId, action: 'doctor.created', resourceType: 'doctor',
        resourceId: String(created._id), summary: { doctorCode, userId: String(user._id) }, requestId,
      }], { session });
      createdId = String(created._id);
    });
  } catch (error) {
    // Unique indexes on `userId`/`doctorCode` backstop the duplicate check.
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      throw new AppError(409, 'DUPLICATE_RESOURCE', 'This user already has a doctor profile.');
    }
    throw error;
  } finally {
    await session.endSession();
  }
  return getDoctorById(createdId, true);
}

export async function updateDoctor(id: string, input: UpdateDoctorInput, actorUserId: string, requestId?: string) {
  const profile = await DoctorProfile.findById(id).lean();
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');

  const update: Record<string, unknown> = { ...input };
  if (input.departmentIds) {
    const departmentIds = [...new Set(input.departmentIds)];
    const departments = await Department.find({ _id: { $in: departmentIds } }).lean();
    if (departments.length !== departmentIds.length) {
      throw new AppError(422, 'VALIDATION_ERROR', 'One or more selected departments do not exist.');
    }
    const currentIds = new Set((profile.departmentIds ?? []).map(String));
    const newlyAssigned = departments.filter((department) => !currentIds.has(String(department._id)));
    if (newlyAssigned.some((department) => !department.isActive)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Newly assigned departments must be active.');
    }
    update.departmentIds = departmentIds;
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const updated = await DoctorProfile.findByIdAndUpdate(id, { $set: update }, { new: true, runValidators: true, session });
      if (!updated) throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');
      await AuditLog.create([{
        actorUserId, action: 'doctor.updated', resourceType: 'doctor',
        resourceId: String(id), summary: { changedFields: Object.keys(input) }, requestId,
      }], { session });
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      throw new AppError(409, 'DUPLICATE_RESOURCE', 'This user already has a doctor profile.');
    }
    throw error;
  } finally {
    await session.endSession();
  }
  return getDoctorById(id, true);
}
