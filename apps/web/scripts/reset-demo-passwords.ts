import fs from 'node:fs';
import path from 'node:path';

import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

import { connectDatabase } from '../src/server/config/db';
import { User } from '../src/server/modules/users/user.model';

/**
 * Reset the password of every synthetic demo account (`@example.test`) to the
 * value of DEMO_SEED_PASSWORD. Real accounts are never touched: the query is
 * restricted to the demo domain, and the script refuses to run unless
 * DEMO_SEED_ENABLED=true.
 *
 * The seed scripts intentionally do not overwrite an existing user's password,
 * so this is the recovery path when the demo password is forgotten.
 *
 * Run locally (never in production hosting) with MONGODB_URI/MONGODB_DB and a
 * new DEMO_SEED_PASSWORD (at least 12 characters) in apps/web/.env.local:
 *
 *   npm run seed:demo-reset-passwords
 *
 * The new password is read from the environment only and is never printed.
 */
const DEMO_EMAIL_PATTERN = /@example\.test$/i;
const DEMO_PASSWORD_MIN = 12;

function loadEnvFile(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env.local'),
    path.resolve(process.cwd(), '..', '.env.local'),
    path.resolve(process.cwd(), 'apps', 'web', '.env.local'),
  ];
  const file = candidates.find((candidate) => fs.existsSync(candidate));
  if (!file) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const equals = trimmed.indexOf('=');
    const key = trimmed.slice(0, equals).trim();
    const value = trimmed.slice(equals + 1).trim().replace(/^["']|["']$/g, '');
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

async function main() {
  loadEnvFile();

  if (process.env.DEMO_SEED_ENABLED !== 'true') {
    throw new Error('DEMO_SEED_ENABLED must be "true" to reset demo passwords. Refusing to proceed.');
  }

  const password = process.env.DEMO_SEED_PASSWORD || '';
  if (password.length < DEMO_PASSWORD_MIN) {
    throw new Error(`DEMO_SEED_PASSWORD must be set to the new demo password (at least ${DEMO_PASSWORD_MIN} characters).`);
  }

  await connectDatabase();
  console.info(`Connected to database "${mongoose.connection.name}" on ${mongoose.connection.host}.`);
  console.info('Confirm this is the same database the deployed app uses before trusting the reset.');

  const demoUsers = await User.find({ email: DEMO_EMAIL_PATTERN }).select('_id email role status');
  if (demoUsers.length === 0) {
    console.info('No demo accounts (@example.test) found. Run a demo seed first; nothing was changed.');
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  for (const user of demoUsers) {
    user.passwordHash = passwordHash;
    user.status = 'active';
    await user.save();
    console.info(`Password reset: ${user.email} (${user.role})`);
  }

  // Read one account back and verify the stored hash matches, so a reset that
  // landed in the wrong database or failed to persist is visible immediately.
  const check = await User.findOne({ email: 'admin.demo@example.test' }).select('+passwordHash email role status');
  if (check?.passwordHash && (await bcrypt.compare(password, check.passwordHash))) {
    console.info('Verified: admin.demo@example.test accepts the DEMO_SEED_PASSWORD value in this database.');
  } else {
    console.info('WARNING: admin.demo@example.test was not found or does not accept the new password in this database.');
  }

  console.info(`Done. ${demoUsers.length} demo account(s) now use the DEMO_SEED_PASSWORD value.`);
  console.info('Remove DEMO_SEED_PASSWORD from the environment when finished.');
}

main()
  .catch((error) => {
    console.error('Demo password reset failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => undefined);
  });
