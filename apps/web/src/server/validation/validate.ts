import type { ZodType } from 'zod';
import { AppError } from '../errors/app-error';

/**
 * Zod request-body validation, ported from the Express `validateBody` middleware.
 * Failures keep the original 422 VALIDATION_ERROR envelope with per-field messages.
 */
export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const flattened = result.error.flatten().fieldErrors as Record<string, string[] | undefined>;
    const fields: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(flattened)) {
      if (value) fields[key] = value;
    }
    throw new AppError(422, 'VALIDATION_ERROR', 'Please correct the highlighted fields.', fields);
  }
  return result.data;
}

/**
 * Reads and parses a JSON request body. An empty body becomes `{}` so schema
 * validation produces the same field errors Express produced for missing payloads;
 * malformed JSON is reported as a controlled 400 instead of an unhandled 500.
 */
export async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new AppError(400, 'VALIDATION_ERROR', 'The request body is not valid JSON.');
    }
    throw error;
  }
}
