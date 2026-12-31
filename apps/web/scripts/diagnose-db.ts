import fs from 'node:fs';
import path from 'node:path';

import mongoose from 'mongoose';

import { connectDatabase } from '../src/server/config/db';
import { Appointment } from '../src/server/modules/appointments/appointment.model';
import { Department } from '../src/server/modules/departments/department.model';
import { DoctorProfile } from '../src/server/modules/doctors/doctor-profile.model';
import { User } from '../src/server/modules/users/user.model';

/**
 * Read-only diagnostic: which database is this environment pointing at, and
 * what accounts/data does it hold? Prints counts and existence only — never
 * passwords, hashes, or connection strings.
 *
 *   npm run db:diagnose
 */
function loadEnvFile(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env.local'),
    path.resolve(process.cwd(), '..', '.env.local'),
    path.resolve(process.cwd(), 'apps', 'web', '.env.local'),
  ];
  const file = candidates.find((candidate) => fs.existsSync(candidate));
  if (!file) {
    console.info('Env file: none found');
    return;
  }
  console.info(`Env file: ${file}`);
  const raw = fs.readFileSync(file, 'utf8');
  const occurrences = raw.split(/\r?\n/).filter((line) => line.trim().startsWith('DEMO_SEED_PASSWORD=')).length;
  console.info(`DEMO_SEED_PASSWORD lines in env file: ${occurrences}`);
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
  console.info(`DEMO_SEED_PASSWORD length (parsed): ${(process.env.DEMO_SEED_PASSWORD || '').length}`);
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
  console.info(`Appointments: ${await Appointment.countDocuments()}`);

  // Marker created on the live site during QA on 2026-12-31. If it is absent
  // here, this environment points at a different database than production.
  const qaBooking = await Appointment.findById('6b3672046e9b6be0af7e4b0e').select('_id status');
  console.info(`Live-site QA booking exists here: ${qaBooking ? `yes (${qaBooking.status})` : 'no'}`);
}

main()
  .catch((error) => {
    console.error('Database diagnostic failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => undefined);
  });
