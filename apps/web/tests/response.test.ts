import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { AppError } from '../src/server/errors/app-error';
import { errorResponse, successResponse } from '../src/server/http/response';

async function readBody(response: Response) {
  return (await response.json()) as {
    success: boolean;
    data?: unknown;
    error?: { code: string; message: string; fieldErrors: Record<string, string[]> | null };
    meta: { requestId: string };
  };
}

test('successResponse keeps the CareFlow envelope and request id', async () => {
  const response = successResponse(201, { hello: 'world' }, 'req-12345678');
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('x-request-id'), 'req-12345678');
  const body = await readBody(response);
  assert.equal(body.success, true);
  assert.deepEqual(body.data, { hello: 'world' });
  assert.equal(body.meta.requestId, 'req-12345678');
});

test('AppError is surfaced with its original status, code and field errors', async () => {
  const error = new AppError(422, 'VALIDATION_ERROR', 'Please correct the highlighted fields.', { name: ['Too short'] });
  const response = errorResponse(error, 'req-87654321');
  assert.equal(response.status, 422);
  const body = await readBody(response);
  assert.equal(body.success, false);
  assert.equal(body.error?.code, 'VALIDATION_ERROR');
  assert.equal(body.error?.message, 'Please correct the highlighted fields.');
  assert.deepEqual(body.error?.fieldErrors, { name: ['Too short'] });
  assert.equal(body.meta.requestId, 'req-87654321');
});

test('unknown failures never leak internals', async () => {
  const response = errorResponse(new Error('connection string with credentials leaked'), 'req-00000001');
  assert.equal(response.status, 500);
  const body = await readBody(response);
  assert.equal(body.error?.code, 'INTERNAL_ERROR');
  assert.equal(body.error?.message, 'An unexpected error occurred.');
  assert.equal(body.error?.fieldErrors, null);
});

test('mongoose validation errors map to 422', async () => {
  const response = errorResponse(new mongoose.Error.ValidationError(), 'req-00000002');
  assert.equal(response.status, 422);
  const body = await readBody(response);
  assert.equal(body.error?.code, 'VALIDATION_ERROR');
});

test('mongoose cast errors map to 400', async () => {
  const response = errorResponse(new mongoose.Error.CastError('ObjectId', 'not-an-id', '_id'), 'req-00000003');
  assert.equal(response.status, 400);
  const body = await readBody(response);
  assert.equal(body.error?.code, 'VALIDATION_ERROR');
});

test('duplicate-key errors map to 409', async () => {
  const response = errorResponse(Object.assign(new Error('E11000 duplicate key'), { code: 11000 }), 'req-00000004');
  assert.equal(response.status, 409);
  const body = await readBody(response);
  assert.equal(body.error?.code, 'DUPLICATE_RESOURCE');
});

test('malformed JSON bodies map to 400', async () => {
  const syntaxError = new SyntaxError('Unexpected token < in JSON') as SyntaxError & { body: string };
  syntaxError.body = '<html>';
  const response = errorResponse(syntaxError, 'req-00000005');
  assert.equal(response.status, 400);
  const body = await readBody(response);
  assert.equal(body.error?.code, 'VALIDATION_ERROR');
});
