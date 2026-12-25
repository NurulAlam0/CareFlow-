import mongoose, { type QueryFilter } from 'mongoose';
import { AppError } from '../../errors/app-error';
import { AuditLog } from '../audit/audit-log.model';
import { slugify } from '../../utils/references';
import { Department, type DepartmentDocument } from './department.model';

export async function listDepartments(options: { includeInactive: boolean; search?: string; page: number; limit: number }) {
  const filter: QueryFilter<DepartmentDocument> = {};
  if (!options.includeInactive) filter.isActive = true;
  if (options.search) filter.name = { $regex: options.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  const [items, total] = await Promise.all([
    Department.find(filter).sort({ sortOrder: 1, name: 1 }).skip((options.page - 1) * options.limit).limit(options.limit).lean(),
    Department.countDocuments(filter),
  ]);
  return { items, pagination: { page: options.page, limit: options.limit, total, pages: Math.ceil(total / options.limit) } };
}

export async function createDepartment(
  input: { name: string; description?: string; imageUrl?: string; sortOrder?: number; isActive?: boolean },
  actorUserId: string,
  requestId?: string,
) {
  const name = input.name.trim();
  const slug = slugify(name);
  const session = await mongoose.startSession();
  let created: any;
  try {
    await session.withTransaction(async () => {
      const [department] = await Department.create([{ ...input, name, slug, imageUrl: input.imageUrl || undefined }], { session });
      await AuditLog.create([{
        actorUserId, action: 'department.created', resourceType: 'department',
        resourceId: String(department._id), summary: { name: department.name }, requestId,
      }], { session });
      created = department;
    });
    return created;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      throw new AppError(409, 'DUPLICATE_RESOURCE', 'A department with a similar name already exists.');
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

export async function updateDepartment(
  id: string,
  input: Record<string, unknown>,
  actorUserId: string,
  requestId?: string,
) {
  const update = { ...input } as Record<string, unknown>;
  const nextName = typeof update.name === 'string' ? update.name.trim() : undefined;
  if (nextName !== undefined) {
    update.name = nextName;
    update.slug = slugify(nextName);
  }
  if (update.imageUrl === '') update.imageUrl = undefined;

  const session = await mongoose.startSession();
  let updated: any;
  try {
    await session.withTransaction(async () => {
      const department = await Department.findByIdAndUpdate(id, { $set: update }, { new: true, runValidators: true, session });
      if (!department) throw new AppError(404, 'NOT_FOUND', 'Department was not found.');
      await AuditLog.create([{
        actorUserId, action: 'department.updated', resourceType: 'department',
        resourceId: String(department._id), summary: { changedFields: Object.keys(input) }, requestId,
      }], { session });
      updated = department;
    });
    return updated;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      throw new AppError(409, 'DUPLICATE_RESOURCE', 'A department with a similar name already exists.');
    }
    throw error;
  } finally {
    await session.endSession();
  }
}
