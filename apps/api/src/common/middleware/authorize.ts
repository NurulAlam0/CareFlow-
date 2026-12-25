import type { RequestHandler } from 'express';
import type { Role } from '../../modules/users/user.model.js';
import { AppError } from '../errors/app-error.js';

export function authorize(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) return next(new AppError(401, 'UNAUTHENTICATED', 'Please sign in to continue.'));
    if (!roles.includes(req.auth.role)) return next(new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.'));
    next();
  };
}
