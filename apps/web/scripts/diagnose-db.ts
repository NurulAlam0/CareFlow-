import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import mongoose from 'mongoose';

// Read-only diagnostic: which database is this environment pointing at, and
// what accounts/data does it hold? Prints counts and existence only — never
// passwords, hashes, connection strings, or personal data beyond demo emails.

for (const candidate of [
  path.resolve(process.cwd(), '.env.local'),
  path.resolve(process.cwd(), 'apps/web/.env.local'),
]) {
  if (existsSync(candidate)) {
    process.loadEnvFile(candidate);
    break;
  }
}

const { connectDatabase } = await import('../src/server/config/db');
const { User } = await import('../src/server/modules/users/user.model');
const { Department } = await import('../src/server/modules/departments/department.model');
const { DoctorProfile } = await import('../src/server/modules/doctors/doctor-profile.model');

try {
  await connectDatabase();
  console.info(`Database: "${mongoose.connection.name}" on ${mongoose.connection.host}`);

  const byRole = await User.aggregate<{ _id: string; count: number }>([
    { $group: { _id: '$role', count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]);
  for (const row of byRole) console.info(`Users with role ${row._id}: ${row.count}`);

  const seedAdmin = await User.findOne({ email: 'admin@example.com' }).select('_id');
  console.info(`Seed admin admin@example.com exists: ${seedAdmin ? 'yes' : 'no'}`);

  const demoCount = await User.countDocuments({ email: /@example\.test$/i });
  console.info(`Demo accounts (@example.test): ${demoCount}`);

  const googlePatient = await User.findOne({ role: 'patient', fullName: 'Nurul Alam' }).select('_id');
  console.info(`Patient named "Nurul Alam" exists: ${googlePatient ? 'yes' : 'no'}`);

  console.info(`Departments: ${await Department.countDocuments()}`);
  console.info(`Doctor profiles: ${await DoctorProfile.countDocuments()}`);
} finally {
  await mongoose.disconnect();
}
