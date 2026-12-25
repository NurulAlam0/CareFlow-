import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { AppError } from '../errors/app-error';
import { User, type Role } from '../modules/users/user.model';

export type AuthContext = { userId: string; role: Role; status: string };

/**
 * Bearer-token authentication ported from the Express `authenticate` middleware:
 * verify the JWT, then load the user from MongoDB so account status is always
 * re-checked server-side (a revoked/suspended account fails immediately).
 *
 * Any non-AppError failure collapses to 401 UNAUTHENTICATED, matching the original
 * blanket catch, so internal database errors never leak through this path.
 */
export async function authenticate(request: Request): Promise<AuthContext> {
  try {
    const header = request.headers.get('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');

    const claims = jwt.verify(token, env.JWT_ACCESS_SECRET);
    if (typeof claims === 'string' || !claims.sub) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Your session is invalid. Please sign in again.');
    }

    const user = await User.findById(claims.sub).select('_id role status').lean();
    if (!user || user.status !== 'active') {
      throw new AppError(401, 'UNAUTHENTICATED', 'Your account is unavailable. Please contact the administrator.');
    }

    return { userId: String(user._id), role: user.role, status: user.status };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(401, 'UNAUTHENTICATED', 'Your session is invalid or expired. Please sign in again.');
  }
}
