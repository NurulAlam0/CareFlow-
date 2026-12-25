import test from 'node:test';
import assert from 'node:assert/strict';
import { registerSchema } from '../src/server/modules/auth/auth.validation';

test('public registration requires email or phone', () => {
  const parsed = registerSchema.safeParse({ fullName: 'Demo Patient', password: 'a-long-enough-password' });
  assert.equal(parsed.success, false);
});

test('public registration strips any client-supplied staff role', () => {
  const parsed = registerSchema.parse({ fullName: 'Demo Patient', email: 'patient@example.test', password: 'a-long-enough-password', role: 'admin' });
  assert.equal('role' in parsed, false);
});
