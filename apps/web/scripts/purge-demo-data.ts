import fs from 'node:fs';
import path from 'node:path';

import mongoose from 'mongoose';

import { connectDatabase } from '../src/server/config/db';
import { User } from '../src/server/modules/users/user.model';

/**
 * Remove every synthetic demo account (`@example.test`) and the data tied to
 * them: doctor/patient profiles, schedules, slots, blocked times,
 * appointments, bills, prescriptions, payments, consultation records,
 * follow-ups, medical intake/documents, Zoom meetings and sessions.
 * Real accounts (anything not on the demo domain) are never touched, and
 * departments are kept.
 *
 * Dry-run by default — prints counts only:
 *   npm run db:purge-demo
 * Execute (irreversible):
 *   PURGE_DEMO_CONFIRM=DELETE npm run db:purge-demo -- --execute
 */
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
  const execute = process.argv.includes('--execute');
  if (execute && process.env.PURGE_DEMO_CONFIRM !== 'DELETE') {
    throw new Error('Refusing to delete: set PURGE_DEMO_CONFIRM=DELETE to execute the purge.');
  }
  await connectDatabase();
  const db = mongoose.connection.db;
  if (!db) throw new Error('No database connection.');
  console.info(`Database: "${mongoose.connection.name}" on ${mongoose.connection.host}`);
  console.info(execute ? 'MODE: EXECUTE (deleting)' : 'MODE: dry-run (counts only, nothing deleted)');

  const demoUsers = await User.find({ email: /@example\.test$/i }).select('_id email role').lean();
  const demoUserIds = demoUsers.map((user) => user._id);
  console.info(`Demo users: ${demoUsers.length}`);

  const doctorProfiles = await db.collection('doctorprofiles').find({ userId: { $in: demoUserIds } }).project({ _id: 1 }).toArray();
  const patientProfiles = await db.collection('patientprofiles').find({ userId: { $in: demoUserIds } }).project({ _id: 1 }).toArray();
  const doctorIds = doctorProfiles.map((item) => item._id);
  const patientIds = patientProfiles.map((item) => item._id);

  const appointments = await db.collection('appointments')
    .find({ $or: [{ doctorId: { $in: doctorIds } }, { patientId: { $in: patientIds } }] })
    .project({ _id: 1 }).toArray();
  const appointmentIds = appointments.map((item) => item._id);

  const plan: Array<[string, Record<string, unknown>]> = [
    ['bills', { $or: [{ appointmentId: { $in: appointmentIds } }, { patientId: { $in: patientIds } }] }],
    ['prescriptions', { $or: [{ appointmentId: { $in: appointmentIds } }, { doctorId: { $in: doctorIds } }, { patientId: { $in: patientIds } }] }],
    ['paymenttransactions', { $or: [{ appointmentId: { $in: appointmentIds } }, { patientId: { $in: patientIds } }] }],
    ['consultationrecords', { $or: [{ appointmentId: { $in: appointmentIds } }, { doctorId: { $in: doctorIds } }, { patientId: { $in: patientIds } }] }],
    ['followups', { $or: [{ appointmentId: { $in: appointmentIds } }, { doctorId: { $in: doctorIds } }, { patientId: { $in: patientIds } }] }],
    ['medicalintakes', { $or: [{ appointmentId: { $in: appointmentIds } }, { patientId: { $in: patientIds } }] }],
    ['medicaldocuments', { $or: [{ appointmentId: { $in: appointmentIds } }, { patientId: { $in: patientIds } }] }],
    ['zoommeetings', { $or: [{ appointmentId: { $in: appointmentIds } }, { doctorId: { $in: doctorIds } }, { patientId: { $in: patientIds } }] }],
    ['appointments', { _id: { $in: appointmentIds } }],
    ['doctorslots', { doctorId: { $in: doctorIds } }],
    ['doctorschedules', { doctorId: { $in: doctorIds } }],
    ['scheduleexceptions', { doctorId: { $in: doctorIds } }],
    ['doctorprofiles', { _id: { $in: doctorIds } }],
    ['patientprofiles', { _id: { $in: patientIds } }],
    ['sessions', { userId: { $in: demoUserIds } }],
    ['users', { _id: { $in: demoUserIds } }],
  ];

  for (const [collection, filter] of plan) {
    const count = await db.collection(collection).countDocuments(filter);
    if (execute) {
      const result = await db.collection(collection).deleteMany(filter);
      console.info(`${collection}: deleted ${result.deletedCount}`);
    } else {
      console.info(`${collection}: would delete ${count}`);
    }
  }

  const remainingUsers = await User.countDocuments();
  console.info(`Users remaining after ${execute ? 'purge' : 'dry-run'}: ${remainingUsers}`);
  if (!execute) console.info('Re-run with PURGE_DEMO_CONFIRM=DELETE and --execute to delete.');
}

main()
  .catch((error) => {
    console.error('Demo purge failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => undefined);
  });
