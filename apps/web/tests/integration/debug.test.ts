import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Appointment } from '../../src/server/modules/appointments/appointment.model';
import { PatientProfile } from '../../src/server/modules/patients/patient-profile.model';
import { DoctorProfile } from '../../src/server/modules/doctors/doctor-profile.model';
import { User } from '../../src/server/modules/users/user.model';

process.env.JWT_ACCESS_SECRET = 'test-secret-key-at-least-32-characters-long';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/careflow_medical_intake_test?replicaSet=rs0';
process.env.MONGODB_DB = 'careflow_medical_intake_test';

const MONGODB_URI = process.env.MONGODB_URI!;
const DB_NAME = 'careflow_medical_intake_test';

after(async () => {
  try {
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  } catch {}
  try {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  } catch {}
});

test('debug: can create and find appointment', async () => {
  await mongoose.connect(MONGODB_URI, { dbName: DB_NAME, serverSelectionTimeoutMS: 10_000 });
  await mongoose.connection.dropDatabase();
  await Promise.all([
    User.createIndexes(),
    PatientProfile.createIndexes(),
    DoctorProfile.createIndexes(),
    Appointment.createIndexes(),
  ]);

  const user = await User.create({
    fullName: 'Debug Patient',
    email: 'debug@example.test',
    passwordHash: 'hash',
    role: 'patient',
    status: 'active',
  });
  const profile = await PatientProfile.create({
    userId: user._id,
    patientNumber: 'DBG0001',
  });
  const doctor = await User.create({
    fullName: 'Debug Doctor',
    email: 'debugdoc@example.test',
    passwordHash: 'hash',
    role: 'doctor',
    status: 'active',
  });
  const doctorProfile = await DoctorProfile.create({
    _id: new mongoose.Types.ObjectId(),
    userId: doctor._id,
    doctorCode: 'DBG-DOC',
    consultationFeeMinor: 70000,
    currency: 'BDT',
    averageConsultationMinutes: 20,
    isActive: true,
  });

  const appointment = await Appointment.create({
    slotId: new mongoose.Types.ObjectId(),
    patientId: profile._id,
    doctorId: doctorProfile._id,
    appointmentDate: '2027-06-16',
    serialNumber: 1,
    status: 'BOOKED',
    isActiveBooking: true,
    consultationFeeMinor: 70000,
    currency: 'BDT',
  });
  console.log('Created appointment:', appointment._id.toString());

  const found = await Appointment.findById(appointment._id);
  console.log('Found appointment:', found ? found._id.toString() : 'NOT FOUND');
  console.log('Found appointment doctorId:', found?.doctorId?.toString());
  console.log('Expected doctorId:', doctorProfile._id.toString());

  assert.ok(found, 'Appointment should be found');
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
