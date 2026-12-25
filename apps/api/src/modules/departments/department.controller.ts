import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { AppError } from '../../common/errors/app-error.js';
import { createDepartment, listDepartments, updateDepartment } from './department.service.js';

export const getDepartments: RequestHandler = async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const includeInactive = req.auth?.role === 'admin' && req.query.includeInactive === 'true';
  const result = await listDepartments({ includeInactive, search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined, page, limit });
  res.status(200).json({ success: true, data: result, meta: { requestId: res.locals.requestId } });
};

export const postDepartment: RequestHandler = async (req, res) => {
  if (!req.auth?.userId) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in.');
  const department = await createDepartment(req.body, req.auth.userId, res.locals.requestId);
  res.status(201).json({ success: true, data: { department }, meta: { requestId: res.locals.requestId } });
};

export const patchDepartment: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid department identifier.');
  if (!req.auth?.userId) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in.');
  const department = await updateDepartment(req.params.id, req.body, req.auth.userId, res.locals.requestId);
  res.status(200).json({ success: true, data: { department }, meta: { requestId: res.locals.requestId } });
};
