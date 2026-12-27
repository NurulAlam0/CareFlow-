import mongoose from 'mongoose';

import bcrypt from 'bcryptjs';
import { connectDatabase } from '../src/server/config/db';
import { Department } from '../src/server/modules/departments/department.model';
import { DoctorProfile } from '../src/server/modules/doctors/doctor-profile.model';
import { PatientProfile } from '../src/server/modules/patients/patient-profile.model';
import { User } from '../src/server/modules/users/user.model';
import { DoctorSchedule } from '../src/server/modules/schedules/doctor-schedule.model';
import { DoctorSlot } from '../src/server/modules/schedules/doctor-slot.model';
import { ScheduleException } from '../src/server/modules/schedules/schedule-exception.model';
import { Appointment } from '../src/server/modules/appointments/appointment.model';
import { QueueCounter } from '../src/server/modules/appointments/queue-counter.model';
import { Bill } from '../src/server/modules/billing/bill.model';
import { Prescription } from '../src/server/modules/prescriptions/prescription.model';

const DEMO_DOMAIN = 'example.test';
const DEMO_PASSWORD_MIN = 12;

async function hash(pw: string) {
  return bcrypt.hash(pw, 12);
}

async function upsertUser(fullName: string, email: string, role: 'admin' | 'doctor' | 'receptionist' | 'patient', password: string) {
  const lower = email.toLowerCase().trim();
  const existing = await User.findOne({ email: lower }).select('_id role');
  if (existing) {
    return existing._id;
  }
  const passwordHash = await hash(password);
  const created = await User.create({ fullName, email: lower, passwordHash, role, status: 'active' });
  return created._id;
}

async function main() {
  if (process.env.DEMO_SEED_ENABLED !== 'true') {
    throw new Error('DEMO_SEED_ENABLED must be "true" to run the demo seed. Refusing to proceed.');
  }

  const password = process.env.DEMO_SEED_PASSWORD || process.env.SEED_ADMIN_PASSWORD || '';
  if (password.length < DEMO_PASSWORD_MIN) {
    throw new Error(`DEMO_SEED_PASSWORD (or SEED_ADMIN_PASSWORD) must be at least ${DEMO_PASSWORD_MIN} characters.`);
  }

  await connectDatabase();

  // --- Departments ---
  const deptNames = ['Cardiology', 'Neurology', 'General Medicine'];
  const departments: Record<string, any> = {};
  for (const name of deptNames) {
    const slug = name.toLowerCase().replace(/\s+/g, '-');
    let d = await Department.findOne({ slug });
    if (!d) {
      d = await Department.create({ name, slug, isActive: true, sortOrder: 0 });
    }
    departments[name] = d;
  }

  // --- Users + profiles ---
  const adminEmail = `admin.demo@${DEMO_DOMAIN}`;
  const receptionistEmail = `receptionist.demo@${DEMO_DOMAIN}`;
  const doctorEmail = `doctor.demo@${DEMO_DOMAIN}`;
  const patientEmail = `patient.demo@${DEMO_DOMAIN}`;

  const adminId = await upsertUser('Demo Administrator', adminEmail, 'admin', password);
  const receptionistId = await upsertUser('Demo Receptionist', receptionistEmail, 'receptionist', password);
  const doctorUserId = await upsertUser('Demo Doctor', doctorEmail, 'doctor', password);
  const patientUserId = await upsertUser('Demo Patient', patientEmail, 'patient', password);

  // Doctor profile
  let doctorProfile = await DoctorProfile.findOne({ userId: doctorUserId });
  if (!doctorProfile) {
    doctorProfile = await DoctorProfile.create({
      userId: doctorUserId,
      doctorCode: 'DOC-DEMO-001',
      departmentIds: [departments['Cardiology']._id],
      designation: 'Consultant',
      specialty: 'Cardiology',
      consultationFeeMinor: 50000,
      currency: 'BDT',
      averageConsultationMinutes: 20,
      isPublished: true,
      isActive: true,
    });
  }

  // Patient profile
  let patientProfile = await PatientProfile.findOne({ userId: patientUserId });
  if (!patientProfile) {
    patientProfile = await PatientProfile.create({
      userId: patientUserId,
      patientNumber: 'PAT-DEMO-001',
      gender: 'undisclosed',
    });
  }

  // --- Weekly schedule (Mon-Fri, 09:00-17:00) ---
  const existingSchedule = await DoctorSchedule.findOne({ doctorId: doctorProfile._id, isActive: true });
  if (!existingSchedule) {
    await DoctorSchedule.create({
      doctorId: doctorProfile._id,
      weekday: 1,
      startTime: '09:00',
      endTime: '17:00',
      slotMinutes: 30,
      breaks: [{ startTime: '13:00', endTime: '14:00' }],
      isActive: true,
    });
  }

  // --- Blocked time (one full-day leave next week) ---
  const blockedStart = new Date();
  blockedStart.setDate(blockedStart.getDate() + 7);
  blockedStart.setHours(0, 0, 0, 0);
  const blockedEnd = new Date(blockedStart);
  blockedEnd.setHours(23, 59, 59, 999);
  const existingBlocked = await ScheduleException.findOne({ doctorId: doctorProfile._id, startsAt: blockedStart });
  if (!existingBlocked) {
    await ScheduleException.create({
      doctorId: doctorProfile._id,
      type: 'unavailable',
      reason: 'Synthetic demo leave',
      startsAt: blockedStart,
      endsAt: blockedEnd,
    });
  }

  // --- Generate slots for today..+3 days ---
  const today = new Date();
  for (let i = 0; i < 3; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() + i);
    const dateStr = d.toISOString().slice(0, 10);
    const existingSlot = await DoctorSlot.findOne({ doctorId: doctorProfile._id });
    if (!existingSlot) {
      // create a couple of synthetic slots
      const s1 = new Date(d); s1.setUTCHours(3, 0, 0, 0); // 09:00 Dhaka approx
      const e1 = new Date(s1); e1.setMinutes(e1.getMinutes() + 30);
      await DoctorSlot.create({ doctorId: doctorProfile._id, startsAt: s1, endsAt: e1, status: 'AVAILABLE', appointmentId: null });
      const s2 = new Date(s1); s2.setMinutes(s2.getMinutes() + 30);
      const e2 = new Date(s2); e2.setMinutes(e2.getMinutes() + 30);
      await DoctorSlot.create({ doctorId: doctorProfile._id, startsAt: s2, endsAt: e2, status: 'AVAILABLE', appointmentId: null });
    }
  }

  // --- Sample booked appointment + queue ---
  const slot = await DoctorSlot.findOne({ doctorId: doctorProfile._id, status: 'AVAILABLE' });
  const existingAppt = await Appointment.findOne({ patientId: patientProfile._id, doctorId: doctorProfile._id });
  if (slot && !existingAppt) {
      const created = await Appointment.create({
        slotId: slot._id,
        patientId: patientProfile._id,
        doctorId: doctorProfile._id,
        appointmentDate: new Date(slot.startsAt).toISOString().slice(0, 10),
        serialNumber: 1,
        status: 'BOOKED',
        isActiveBooking: true,
        queueStatus: 'WAITING',
      });
      slot.status = 'BOOKED';
      slot.appointmentId = created._id;
      await slot.save();
      await QueueCounter.create({ doctorId: doctorProfile._id, dateKey: new Date(slot.startsAt).toISOString().slice(0, 10), lastSerial: 1 });
    }

  // --- Sample prescription ---
  const appt = await Appointment.findOne({ patientId: patientProfile._id });
  if (appt && !(await Prescription.findOne({ appointmentId: appt._id }))) {
    await Prescription.create({
      appointmentId: appt._id,
      patientId: patientProfile._id,
      doctorId: doctorProfile._id,
      notes: 'Synthetic demo prescription',
      items: [{ medicineName: 'Demo Med', dosage: '1 tab', frequency: '1x daily', duration: '7 days' }],
      status: 'FINALIZED',
    });
  }

  // --- Sample bill + payment ---
  if (appt && !(await Bill.findOne({ appointmentId: appt._id }))) {
    await Bill.create({
      appointmentId: appt._id,
      patientId: patientProfile._id,
      invoiceNumber: 'INV-DEMO-001',
      items: [{ description: 'Consultation', quantity: 1, unitPriceMinor: 50000, lineTotalMinor: 50000 }],
      subtotalMinor: 50000,
      discountMinor: 0,
      totalMinor: 50000,
      paidAmountMinor: 50000,
      status: 'PAID',
      payments: [{ amountMinor: 50000, method: 'CASH', paidAt: new Date() }],
      currency: 'BDT',
    });
  }

  console.info('Demo seed complete.');
  console.info(`Demo accounts (password from DEMO_SEED_PASSWORD):`);
  console.info(`  admin: ${adminEmail}`);
  console.info(`  doctor: ${doctorEmail}`);
  console.info(`  receptionist: ${receptionistEmail}`);
  console.info(`  patient: ${patientEmail}`);
  console.info('Remove DEMO_SEED_PASSWORD from the environment now.');
}

main()
  .catch((error) => {
    console.error('Demo seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
