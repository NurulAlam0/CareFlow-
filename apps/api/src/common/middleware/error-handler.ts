import type { ErrorRequestHandler, RequestHandler } from 'express';
import mongoose from 'mongoose';
import { AppError } from '../errors/app-error.js';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', `Route not found: ${req.method} ${req.path}`));
};

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  let normalized: AppError;
  if (error instanceof AppError) {
    normalized = error;
  } else if (error instanceof mongoose.Error.ValidationError) {
    normalized = new AppError(422, 'VALIDATION_ERROR', 'The submitted data is invalid.');
  } else if (error instanceof mongoose.Error.CastError) {
    normalized = new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  } else if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
    normalized = new AppError(409, 'DUPLICATE_RESOURCE', 'A record with this information already exists.');
  } else {
    console.error('Unhandled API error:', error);
    normalized = new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
  }

  res.status(normalized.statusCode).json({
    success: false,
    error: {
      code: normalized.code,
      message: normalized.message,
      fieldErrors: normalized.fieldErrors ?? null,
    },
    meta: { requestId: res.locals.requestId ?? null },
  });
};
