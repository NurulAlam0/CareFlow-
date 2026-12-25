import mongoose from 'mongoose';
import { AppError } from '../errors/app-error';

/**
 * Response envelope helpers.
 *
 * Every CareFlow API response keeps the original Express contract:
 *   success: { success: true,  data, meta: { requestId } }
 *   failure: { success: false, error: { code, message, fieldErrors }, meta: { requestId } }
 */

function jsonResponse(status: number, payload: unknown, requestId: string): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-request-id': requestId,
      'cache-control': 'no-store',
    },
  });
}

export function successResponse(status: number, data: unknown, requestId: string): Response {
  return jsonResponse(status, { success: true, data, meta: { requestId } }, requestId);
}

export function errorResponse(error: unknown, requestId: string): Response {
  const normalized = normalizeError(error);
  return jsonResponse(
    normalized.statusCode,
    {
      success: false,
      error: {
        code: normalized.code,
        message: normalized.message,
        fieldErrors: normalized.fieldErrors ?? null,
      },
      meta: { requestId },
    },
    requestId,
  );
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 11000;
}

/** Mirrors the original Express error handler's classification rules. */
function normalizeError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof mongoose.Error.ValidationError) {
    return new AppError(422, 'VALIDATION_ERROR', 'The submitted data is invalid.');
  }
  if (error instanceof mongoose.Error.CastError) {
    return new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  }
  if (isDuplicateKeyError(error)) {
    return new AppError(409, 'DUPLICATE_RESOURCE', 'A record with this information already exists.');
  }
  // Malformed JSON bodies never reach a body parser in Next.js; the Express app's
  // `express.json()` produced a 400 for the same condition, so surface it as such.
  if (error instanceof SyntaxError && 'body' in error) {
    return new AppError(400, 'VALIDATION_ERROR', 'The request body is not valid JSON.');
  }
  console.error('Unhandled API error:', error);
  return new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
}
