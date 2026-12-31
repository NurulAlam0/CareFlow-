import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDatabase } from '../../src/server/config/db';
import { login, loginWithGoogle } from '../../src/server/modules/auth/auth.service';
import { Session } from '../../src/server/modules/auth/session.model';
import { PatientProfile } from '../../src/server/modules/patients/patient-profile.model';
import { User } from '../../src/server/modules/users/user.model';

process.env.JWT_ACCESS_SECRET = 'test-secret-key-at-least-32-characters-long';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/careflow_google_auth_test?replicaSet=rs0';
process.env.MONGODB_DB = 'careflow_google_auth_test';

after(async () => {
  try {
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  } finally {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  }
});

before(async () => {
  await connectDatabase();
  await mongoose.connection.dropDatabase();
  await Promise.all([User.createIndexes(), PatientProfile.createIndexes(), Session.createIndexes()]);
});

test('first Google sign-in creates a patient account, profile, and CareFlow session', async () => {
  const identity = {
    sub: 'google-patient-subject',
    email: ' Google.Patient@example.test ',
    name: 'Google Patient',
  };

  const result = await loginWithGoogle(identity);
  const user = await User.findOne({ email: 'google.patient@example.test' }).select('+passwordHash');
  const profile = user
    ? await PatientProfile.findOne({ userId: user._id })
    : null;

  assert.equal(result.user.role, 'patient');
  assert.equal(result.user.email, 'google.patient@example.test');
  assert.ok(result.accessToken);
  assert.ok(result.refreshToken);
  assert.ok(user);
  assert.equal(user.passwordHash, undefined);
  assert.equal(user.googleSub, identity.sub);
  assert.ok(user.emailVerifiedAt);
  assert.ok(profile?.patientNumber);
  assert.equal(await Session.countDocuments({ userId: user?._id }), 1);
  await assert.rejects(
    () => login({ identifier: 'google.patient@example.test', password: 'NotAPassword!234' }),
    (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 'INVALID_CREDENTIALS',
  );

  const secondLogin = await loginWithGoogle({ ...identity, email: 'google.patient@example.test' });
  assert.equal(secondLogin.user.id, result.user.id);
  assert.equal(await User.countDocuments({ googleSub: identity.sub }), 1);
  assert.equal(await Session.countDocuments({ userId: user?._id }), 2);
});

test('Google sign-in never links an existing password account by email', async () => {
  const passwordHash = await bcrypt.hash('ExistingPassword!234', 12);
  const existing = await User.create({
    fullName: 'Existing Staff',
    email: 'existing.staff@example.test',
    passwordHash,
    role: 'doctor',
    status: 'active',
  });

  await assert.rejects(
    () => loginWithGoogle({
      sub: 'different-google-subject',
      email: 'EXISTING.STAFF@example.test',
      name: 'Different Person',
    }),
    (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 'GOOGLE_ACCOUNT_EXISTS',
  );

  const unchanged = await User.findById(existing._id).select('+passwordHash');
  assert.equal(unchanged?.googleSub, undefined);
  assert.equal(unchanged?.passwordHash, passwordHash);
  const existingLogin = await login({ identifier: 'existing.staff@example.test', password: 'ExistingPassword!234' });
  assert.equal(existingLogin.user.id, String(existing._id));
  assert.equal(existingLogin.user.role, 'doctor');
});
