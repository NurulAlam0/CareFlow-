import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { AppError } from '../errors/app-error.js';

export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const flattened = result.error.flatten().fieldErrors;
      const fields: Record<string, string[]> = {};
      for (const [key, value] of Object.entries(flattened)) {
        if (value) fields[key] = value;
      }
      return next(new AppError(422, 'VALIDATION_ERROR', 'Please correct the highlighted fields.', fields));
    }
    req.body = result.data;
    next();
  };
}
