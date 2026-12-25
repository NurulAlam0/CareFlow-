import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { User } from '../../modules/users/user.model.js';
import { AppError } from '../errors/app-error.js';

interface AccessClaims extends jwt.JwtPayload {
  sub: string;
}

export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const header = req.header('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');

    const claims = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessClaims;
    if (!claims.sub) throw new AppError(401, 'UNAUTHENTICATED', 'Your session is invalid. Please sign in again.');

    const user = await User.findById(claims.sub).select('_id role status').lean();
    if (!user || user.status !== 'active') {
      throw new AppError(401, 'UNAUTHENTICATED', 'Your account is unavailable. Please contact the administrator.');
    }

    req.auth = { userId: String(user._id), role: user.role, status: user.status };
    next();
  } catch (error) {
    if (error instanceof AppError) return next(error);
    return next(new AppError(401, 'UNAUTHENTICATED', 'Your session is invalid or expired. Please sign in again.'));
  }
};
