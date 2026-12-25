import type { RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { AppError } from '../errors/app-error.js';

/** Reject browser mutations from untrusted origins. Requests without Origin remain available to server-to-server clients. */
export const requireAllowedOrigin: RequestHandler = (req, _res, next) => {
  const origin = req.header('origin');
  if (origin && origin !== env.APP_ORIGIN) {
    return next(new AppError(403, 'FORBIDDEN', 'This request origin is not allowed.'));
  }
  next();
};
