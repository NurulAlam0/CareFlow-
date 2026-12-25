import { randomBytes } from 'node:crypto';

export function createReference(prefix: string): string {
  const year = new Date().getUTCFullYear();
  const suffix = randomBytes(5).toString('hex').toUpperCase();
  return `${prefix}-${year}-${suffix}`;
}

export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .trim()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
