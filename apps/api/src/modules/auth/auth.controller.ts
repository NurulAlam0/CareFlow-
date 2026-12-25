import type { RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import { getCurrentUser, login, registerPatient, revokeRefreshToken, rotateRefreshToken } from './auth.service.js';

function cookieOptions() {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE as 'lax' | 'strict' | 'none',
    path: '/api/v1/auth',
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

function setSessionCookie(res: Parameters<RequestHandler>[1], refreshToken: string) {
  res.cookie(env.COOKIE_NAME, refreshToken, cookieOptions());
}

export const register: RequestHandler = async (req, res) => {
  const result = await registerPatient(req.body, req.get('user-agent'));
  setSessionCookie(res, result.refreshToken);
  res.status(201).json({ success: true, data: { user: result.user, accessToken: result.accessToken }, meta: { requestId: res.locals.requestId } });
};

export const signIn: RequestHandler = async (req, res) => {
  const result = await login(req.body, req.get('user-agent'));
  setSessionCookie(res, result.refreshToken);
  res.status(200).json({ success: true, data: { user: result.user, accessToken: result.accessToken }, meta: { requestId: res.locals.requestId } });
};

export const refresh: RequestHandler = async (req, res) => {
  const result = await rotateRefreshToken(req.cookies?.[env.COOKIE_NAME], req.get('user-agent'));
  setSessionCookie(res, result.refreshToken);
  res.status(200).json({ success: true, data: { user: result.user, accessToken: result.accessToken }, meta: { requestId: res.locals.requestId } });
};

export const signOut: RequestHandler = async (req, res) => {
  await revokeRefreshToken(req.cookies?.[env.COOKIE_NAME]);
  res.clearCookie(env.COOKIE_NAME, { ...cookieOptions(), maxAge: undefined });
  res.status(200).json({ success: true, data: { message: 'Signed out successfully.' }, meta: { requestId: res.locals.requestId } });
};

export const me: RequestHandler = async (req, res) => {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in.');
  const user = await getCurrentUser(req.auth.userId);
  res.status(200).json({ success: true, data: { user }, meta: { requestId: res.locals.requestId } });
};

export const forgotPasswordPlaceholder: RequestHandler = async (_req, res) => {
  res.status(501).json({
    success: false,
    error: {
      code: 'PASSWORD_RESET_NOT_CONFIGURED',
      message: 'Password reset delivery is not configured yet. Please contact the system administrator.',
      fieldErrors: null,
    },
    meta: { requestId: res.locals.requestId },
  });
};
