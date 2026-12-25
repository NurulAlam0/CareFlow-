import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createOpaqueToken, hashToken } from '../src/server/security/crypto';

test('hashToken stores refresh tokens as a SHA-256 hex digest', () => {
  const token = createOpaqueToken();
  const expected = createHash('sha256').update(token).digest('hex');
  assert.equal(hashToken(token), expected);
  assert.equal(expected.length, 64);
  assert.notEqual(hashToken(token), hashToken(createOpaqueToken()));
});

test('createOpaqueToken returns unique base64url values', () => {
  const first = createOpaqueToken();
  const second = createOpaqueToken();
  assert.notEqual(first, second);
  assert.match(first, /^[A-Za-z0-9_-]+$/);
  assert.ok(first.length >= 64);
});
