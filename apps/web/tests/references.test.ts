import test from 'node:test';
import assert from 'node:assert/strict';
import { createReference, slugify } from '../src/server/utils/references';

test('slugify creates stable URL-safe department slugs', () => {
  assert.equal(slugify('General Medicine & Care'), 'general-medicine-care');
});

test('createReference produces a prefixed human-readable reference', () => {
  const value = createReference('PAT');
  assert.match(value, /^PAT-\d{4}-[A-F0-9]{10}$/);
});
