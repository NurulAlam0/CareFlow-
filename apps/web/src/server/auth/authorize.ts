import { AppError } from '../errors/app-error';
import type { Role } from '../modules/users/user.model';
import type { AuthContext } from './authenticate';

/**
 * Role-based authorization ported from the Express `authorize(...roles)` middleware:
 * unauthenticated callers get 401, authenticated callers without the required role
 * get 403 FORBIDDEN.
 */
export function authorize(auth: AuthContext | null | undefined, ...roles: Role[]): AuthContext {
  if (!auth) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
  if (!roles.includes(auth.role)) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
  }
  return auth;
}
