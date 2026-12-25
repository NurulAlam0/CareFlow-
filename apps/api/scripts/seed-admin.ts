import bcrypt from 'bcryptjs';
import { connectDatabase } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { User } from '../src/modules/users/user.model.js';

async function main() {
  if (!env.SEED_ADMIN_NAME || !env.SEED_ADMIN_EMAIL || !env.SEED_ADMIN_PASSWORD) {
    throw new Error('Set SEED_ADMIN_NAME, SEED_ADMIN_EMAIL, and SEED_ADMIN_PASSWORD before running seed:admin.');
  }
  if (env.SEED_ADMIN_PASSWORD.length < 12) throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters.');
  await connectDatabase();
  const email = env.SEED_ADMIN_EMAIL.toLowerCase().trim();
  const existing = await User.findOne({ email }).select('_id role');
  if (existing) {
    console.info(`An account already exists for ${email}; no changes made.`);
    process.exit(0);
  }
  const passwordHash = await bcrypt.hash(env.SEED_ADMIN_PASSWORD, 12);
  await User.create({ fullName: env.SEED_ADMIN_NAME, email, passwordHash, role: 'admin', status: 'active' });
  console.info(`Admin account created for ${email}. Remove the seed password from the environment now.`);
}

main().catch((error) => {
  console.error('Admin seed failed:', error);
  process.exitCode = 1;
});
