import mongoose from 'mongoose';

import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import path from 'node:path';
import { connectDatabase } from '../src/server/config/db';
import { Department } from '../src/server/modules/departments/department.model';
import { DoctorProfile } from '../src/server/modules/doctors/doctor-profile.model';
import { PatientProfile } from '../src/server/modules/patients/patient-profile.model';
import { User } from '../src/server/modules/users/user.model';
import { DoctorSchedule } from '../src/server/modules/schedules/doctor-schedule.model';
import { DoctorSlot } from '../src/server/modules/schedules/doctor-slot.model';
import { ScheduleException } from '../src/server/modules/schedules/schedule-exception.model';
import { generateSlots } from '../src/server/modules/schedules/slot-generation.service';
import { Appointment, QUEUE_STATUSES } from '../src/server/modules/appointments/appointment.model';
import { QueueCounter } from '../src/server/modules/appointments/queue-counter.model';
import { Bill } from '../src/server/modules/billing/bill.model';
import { Prescription } from '../src/server/modules/prescriptions/prescription.model';
import { toHospitalWallTime } from '../src/lib/hospital-timezone';

const DEMO_DOMAIN = 'example.test';
const DEMO_PASSWORD_MIN = 12;

const STAFF: Array<{ fullName: string; email: string; role: 'admin' | 'doctor' | 'receptionist' | 'patient' }> = [
  { fullName: 'Administrator', email: 'admin.demo@example.test', role: 'admin' },
  { fullName: 'Receptionist', email: 'receptionist.demo@example.test', role: 'receptionist' },
  { fullName: 'Dr. Sarah Ahmed', email: 'doctor.demo@example.test', role: 'doctor' },
  { fullName: 'Dr. Samira Islam', email: 'doctor2.demo@example.test', role: 'doctor' },
  { fullName: 'Dr. Tanvir Hossain', email: 'doctor3.demo@example.test', role: 'doctor' },
  { fullName: 'Dr. Nusrat Jahan', email: 'doctor4.demo@example.test', role: 'doctor' },
  { fullName: 'Dr. Arif Rahman', email: 'doctor5.demo@example.test', role: 'doctor' },
  { fullName: 'Dr. Mahmud Hasan', email: 'doctor6.demo@example.test', role: 'doctor' },
  { fullName: 'Patient', email: 'patient.demo@example.test', role: 'patient' },
  { fullName: 'Patient Two', email: 'patient2.demo@example.test', role: 'patient' },
  { fullName: 'Patient Three', email: 'patient3.demo@example.test', role: 'patient' },
  { fullName: 'Patient Four', email: 'patient4.demo@example.test', role: 'patient' },
];

const SPECIALTIES: Record<string, { department: string; specialty: string; fee: number; code: string; photo: string }> = {
  'doctor.demo@example.test': { department: 'Cardiology', specialty: 'Cardiology', fee: 80000, code: 'DOC-DEMO-101', photo: '/images/doctor/man1.jpeg' },
  'doctor2.demo@example.test': { department: 'Neurology', specialty: 'Neurology', fee: 90000, code: 'DOC-DEMO-102', photo: '/images/doctor/man2.jpeg' },
  'doctor3.demo@example.test': { department: 'Orthopedics', specialty: 'Orthopedics', fee: 120000, code: 'DOC-DEMO-103', photo: '/images/doctor/man3.jpeg' },
  'doctor4.demo@example.test': { department: 'Pediatrics', specialty: 'Pediatrics', fee: 50000, code: 'DOC-DEMO-104', photo: '/images/doctor/wman1.jpeg' },
  'doctor5.demo@example.test': { department: 'General Medicine', specialty: 'General Medicine', fee: 60000, code: 'DOC-DEMO-105', photo: '/images/doctor/wman2.jpeg' },
  'doctor6.demo@example.test': { department: 'Neurology', specialty: 'Neurology', fee: 95000, code: 'DOC-DEMO-106', photo: '/images/doctor/wman3.jpeg' },
};

type QueueStatus = (typeof QUEUE_STATUSES)[number];

const QUEUE_CYCLE: QueueStatus[] = ['NOT_CHECKED_IN', 'WAITING', 'CALLED', 'IN_CONSULTATION', 'COMPLETED', 'NO_SHOW'];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function todayLocal(): string {
  return toHospitalWallTime(new Date()).slice(0, 10);
}

async function hash(pw: string): Promise<string> {
  return bcrypt.hash(pw, 12);
}

async function upsertUser(input: (typeof STAFF)[number], password: string): Promise<mongoose.Types.ObjectId> {
  const lower = input.email.toLowerCase().trim();
  let user = await User.findOne({ email: lower }).select('_id');
  if (!user) {
    const created = await User.create({
      fullName: input.fullName,
      email: lower,
      passwordHash: await hash(password),
      role: input.role,
      status: 'active',
    });
    return created._id as mongoose.Types.ObjectId;
  }
  // Demo accounts always keep the shared demo password so the guide stays accurate.
  await User.updateOne({ _id: user._id }, { $set: { fullName: input.fullName, passwordHash: await hash(password), role: input.role, status: 'active' } });
  return user._id as mongoose.Types.ObjectId;
}

async function ensureDepartment(name: string, description: string, sortOrder: number) {
  const slug = name.toLowerCase().replace(/\s+/g, '-');
  let dept = await Department.findOne({ slug });
  if (!dept) {
    dept = await Department.create({ name, slug, description, isActive: true, sortOrder });
  }
  return dept;
}

async function ensureDoctor(email: string, spec: { department: string; specialty: string; fee: number; code: string; photo: string }, departmentId: mongoose.Types.ObjectId, userId: mongoose.Types.ObjectId) {
  let profile = await DoctorProfile.findOne({ userId });
  if (!profile) {
    profile = await DoctorProfile.create({
      userId,
      doctorCode: spec.code,
      departmentIds: [departmentId],
      designation: 'Consultant',
      qualifications: ['MBBS', 'FCPS'],
      specialty: spec.specialty,
      bio: 'Synthetic demo profile created for demonstration purposes.',
      profileImageUrl: spec.photo,
      languages: ['Bangla', 'English'],
      consultationFeeMinor: spec.fee,
      currency: 'BDT',
      averageConsultationMinutes: 20,
      isPublished: true,
      isActive: true,
    });
  } else {
    await DoctorProfile.updateOne({ _id: profile._id }, { $set: { departmentIds: [departmentId], specialty: spec.specialty, consultationFeeMinor: spec.fee, profileImageUrl: spec.photo, isActive: true, isPublished: true } });
  }
  return profile;
}

async function ensurePatient(email: string, patientNumber: string, userId: mongoose.Types.ObjectId) {
  let profile = await PatientProfile.findOne({ userId });
  if (!profile) {
    profile = await PatientProfile.create({
      userId,
      patientNumber,
      gender: 'undisclosed',
      dateOfBirth: new Date(Date.UTC(1985, 0, 1)),
    });
  } else {
    await PatientProfile.updateOne({ _id: profile._id }, { $set: { patientNumber } });
  }
  return profile;
}

async function ensureSchedule(doctorId: mongoose.Types.ObjectId, weekday: number, start: string, end: string, slotMinutes: number, breaks: Array<{ startTime: string; endTime: string }>) {
  await DoctorSchedule.updateOne(
    { doctorId, weekday, isActive: true },
    { $set: { startTime: start, endTime: end, slotMinutes, breaks, isActive: true } },
    { upsert: true },
  );
}

async function nextSerial(doctorId: mongoose.Types.ObjectId, dateKey: string): Promise<number> {
  const counter = await QueueCounter.findOneAndUpdate(
    { doctorId, dateKey },
    { $inc: { lastSerial: 1 } },
    { new: true, upsert: true },
  );
  return counter.lastSerial;
}

type SeedAppt = {
  offset: number;
  slotIndex: number;
  patientIndex: number;
  appointmentStatus: 'BOOKED' | 'COMPLETED' | 'NO_SHOW' | 'CANCELLED';
  queueStatus: QueueStatus;
  reason?: string;
};

function loadEnvFile(): void {
  const candidates = [path.resolve(process.cwd(), '.env.local'), path.resolve(process.cwd(), '..', '.env.local')];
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
    throw new Error('DEMO_SEED_ENABLED must be "true" to run the demo seed. Refusing to proceed.');
  }

  const password = process.env.DEMO_SEED_PASSWORD || process.env.SEED_ADMIN_PASSWORD || '';
  if (password.length < DEMO_PASSWORD_MIN) {
    throw new Error(`DEMO_SEED_PASSWORD (or SEED_ADMIN_PASSWORD) must be at least ${DEMO_PASSWORD_MIN} characters.`);
  }

  await connectDatabase();

  const departments: Record<string, any> = {
    'Cardiology': await ensureDepartment('Cardiology', 'Heart and cardiovascular care.', 1),
    'Neurology': await ensureDepartment('Neurology', 'Brain and nervous system care.', 2),
    'Orthopedics': await ensureDepartment('Orthopedics', 'Bone, joint and muscle care.', 3),
    'Pediatrics': await ensureDepartment('Pediatrics', 'Childcare and vaccinations.', 4),
    'General Medicine': await ensureDepartment('General Medicine', 'General diagnosis and treatment.', 5),
  };

  const userIds = new Map<string, mongoose.Types.ObjectId>();
  for (const staff of STAFF) {
    userIds.set(staff.email, await upsertUser(staff, password));
  }

  const doctorIds = new Map<string, mongoose.Types.ObjectId>();
  for (const [email, spec] of Object.entries(SPECIALTIES)) {
    const profile = await ensureDoctor(email, spec, departments[spec.department]._id as mongoose.Types.ObjectId, userIds.get(email)!);
    doctorIds.set(email, profile._id as mongoose.Types.ObjectId);
  }

  const patientIds = new Map<string, mongoose.Types.ObjectId>();
  const patientEmails = STAFF.filter((s) => s.role === 'patient').map((s) => s.email);
  let patientSeq = 1;
  for (const email of patientEmails) {
    const number = `PAT-DEMO-${String(patientSeq++).padStart(3, '0')}`;
    const profile = await ensurePatient(email, number, userIds.get(email)!);
    patientIds.set(email, profile._id as mongoose.Types.ObjectId);
  }

  // Reset previously seeded demo appointments/bills/prescriptions/slots so the
  // script is safely re-runnable (idempotent) without duplicate invoice numbers.
  const demoPatientProfileIds = await PatientProfile.find({
    userId: { $in: STAFF.filter((s) => s.role === 'patient').map((s) => userIds.get(s.email)!) },
  }).distinct('_id');
  const demoDoctorProfileIds = await DoctorProfile.find({
    userId: { $in: STAFF.filter((s) => s.role === 'doctor').map((s) => userIds.get(s.email)!) },
  }).distinct('_id');
  const oldAppointments = await Appointment.find({
    $or: [{ doctorId: { $in: demoDoctorProfileIds } }, { patientId: { $in: demoPatientProfileIds } }],
  }).distinct('_id');
  if (oldAppointments.length > 0) {
    await Bill.deleteMany({ appointmentId: { $in: oldAppointments } });
    await Prescription.deleteMany({ appointmentId: { $in: oldAppointments } });
    await Appointment.deleteMany({ _id: { $in: oldAppointments } });
  }
  if (demoDoctorProfileIds.length > 0) {
    await DoctorSlot.deleteMany({ doctorId: { $in: demoDoctorProfileIds } });
    await QueueCounter.deleteMany({ doctorId: { $in: demoDoctorProfileIds } });
  }

  // Weekly schedules: Monday–Saturday, varying hours and slot sizes.
  for (const [email, doctorId] of doctorIds.entries()) {
    const index = [...doctorIds.keys()].indexOf(email);
    const start = index % 2 === 0 ? '09:00' : '10:00';
    const end = index % 2 === 0 ? '17:00' : '16:00';
    const slotMinutes = index % 2 === 0 ? 30 : 20;
    const breaks = index % 2 === 0 ? [{ startTime: '13:00', endTime: '14:00' }] : [];
    for (let weekday = 0; weekday <= 6; weekday += 1) {
      await ensureSchedule(doctorId, weekday, start, end, slotMinutes, breaks);
    }
  }

  // One synthetic full-day leave for the cardiologist next Wednesday.
  const leaveStart = new Date();
  leaveStart.setDate(leaveStart.getDate() + ((3 - leaveStart.getDay() + 7) % 7 || 7));
  leaveStart.setHours(0, 0, 0, 0);
  const leaveEnd = new Date(leaveStart);
  leaveEnd.setHours(23, 59, 59, 999);
  const cardiologist = doctorIds.get('doctor.demo@example.test')!;
  if (!(await ScheduleException.findOne({ doctorId: cardiologist, startsAt: leaveStart }))) {
    await ScheduleException.create({
      doctorId: cardiologist,
      type: 'leave',
      reason: 'Synthetic demo leave (weekly meeting)',
      startsAt: leaveStart,
      endsAt: leaveEnd,
    });
  }

  // Generate slots from 3 days ago through 14 days ahead, in hospital-local dates.
  const adminId = userIds.get('admin.demo@example.test')!;
  const fromDate = addDays(todayLocal(), -3);
  const toDate = addDays(todayLocal(), 14);
  for (const doctorId of doctorIds.values()) {
    await generateSlots(doctorId.toString(), { fromDate, toDate }, { userId: adminId.toString(), role: 'admin' });
  }

  // Build a deterministic set of appointments across past, today and future days.
  const today = todayLocal();
  const dateOffsets = [-2, -1, 0, 1, 3];
  const appointments: Array<{ doctorEmail: string; offset: number; slotIndex: number; patientEmail: string; appointmentStatus: SeedAppt['appointmentStatus']; queueStatus: QueueStatus; reason: string }> = [];
  const doctorEmails = [...doctorIds.keys()];
  for (const doctorEmail of doctorEmails) {
    const doctorIndex = doctorEmails.indexOf(doctorEmail);
    for (const offset of dateOffsets) {
      const count = offset < 0 ? 2 : offset === 0 ? 3 : 1;
      for (let i = 0; i < count; i += 1) {
        const patientEmail = patientEmails[((doctorIndex + offset + i) % patientEmails.length + patientEmails.length) % patientEmails.length];
        let appointmentStatus: SeedAppt['appointmentStatus'];
        let queueStatus: QueueStatus;
        if (offset < 0) {
          appointmentStatus = i === 1 && (doctorIndex + i) % 4 === 0 ? 'NO_SHOW' : 'COMPLETED';
          queueStatus = appointmentStatus === 'NO_SHOW' ? 'NO_SHOW' : 'COMPLETED';
        } else if (offset === 0) {
          appointmentStatus = 'BOOKED';
          queueStatus = QUEUE_CYCLE[(doctorIndex + i) % QUEUE_CYCLE.length];
        } else {
          appointmentStatus = 'BOOKED';
          queueStatus = 'NOT_CHECKED_IN';
        }
        appointments.push({ doctorEmail, offset, slotIndex: i, patientEmail, appointmentStatus, queueStatus, reason: offset < 0 ? 'Synthetic follow-up consultation' : 'Synthetic demo appointment' });
      }
    }
  }

  const created: string[] = [];
  const seeded: Array<{ appointment: any; doctorEmail: string; offset: number; queueStatus: QueueStatus; appointmentStatus: SeedAppt['appointmentStatus'] }> = [];
  for (const item of appointments) {
    const date = addDays(today, item.offset);
    const doctorId = doctorIds.get(item.doctorEmail)!;
    const slots = await DoctorSlot.find({
      doctorId,
      status: 'AVAILABLE',
      appointmentId: null,
      startsAt: {
        $gte: new Date(`${date}T00:00:00+06:00`),
        $lt: new Date(`${addDays(date, 1)}T00:00:00+06:00`),
      },
    }).sort({ startsAt: 1 });

    const slot = slots[item.slotIndex % Math.max(slots.length, 1)];
    if (!slot) continue;

    const patientId = patientIds.get(item.patientEmail);
    if (!patientId) continue;
    const dateKey = date;
    const existing = await Appointment.findOne({ slotId: slot._id, isActiveBooking: true });
    if (existing) continue;

    const serialNumber = await nextSerial(doctorId, dateKey);
    const consultStart = item.queueStatus === 'IN_CONSULTATION' || item.queueStatus === 'COMPLETED' ? new Date(Date.now() - 30 * 60_000) : undefined;
    const calledAt = item.queueStatus === 'CALLED' || item.queueStatus === 'IN_CONSULTATION' || item.queueStatus === 'COMPLETED' ? new Date(Date.now() - 20 * 60_000) : undefined;
    const checkedInAt = item.queueStatus !== 'NOT_CHECKED_IN' ? new Date(Date.now() - 40 * 60_000) : undefined;

    const appointment = await Appointment.create({
      slotId: slot._id,
      patientId,
      doctorId,
      appointmentDate: dateKey,
      serialNumber,
      status: item.appointmentStatus,
      isActiveBooking: item.appointmentStatus !== 'CANCELLED',
      reason: item.reason,
      queueStatus: item.queueStatus,
      checkedInAt,
      calledAt,
      consultationStartedAt: consultStart,
      queueUpdatedAt: new Date(),
    });

    if (item.appointmentStatus === 'CANCELLED') {
      await DoctorSlot.updateOne({ _id: slot._id }, { $set: { status: 'AVAILABLE', appointmentId: null } });
    } else {
      await DoctorSlot.updateOne({ _id: slot._id }, { $set: { status: 'BOOKED', appointmentId: appointment._id } });
    }
    created.push(String(appointment._id));
    seeded.push({ appointment, doctorEmail: item.doctorEmail, offset: item.offset, queueStatus: item.queueStatus, appointmentStatus: item.appointmentStatus });
  }

  // Bills: paid for completed visits, one partially paid, one unpaid upcoming.
  const existingBills = await Bill.countDocuments();
  let billIndex = existingBills + 1;
  for (const item of seeded) {
    if (item.queueStatus === 'NO_SHOW' || item.appointmentStatus === 'CANCELLED') continue;
    if (await Bill.findOne({ appointmentId: item.appointment._id })) continue;

    const fee = SPECIALTIES[item.doctorEmail]?.fee ?? 50000;
    const total = fee;
    const paid = item.appointmentStatus === 'COMPLETED' ? total : item.queueStatus === 'CALLED' ? Math.floor(total / 2) : 0;
    const status = paid === total ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'UNPAID';

    await Bill.create({
      appointmentId: item.appointment._id,
      patientId: item.appointment.patientId,
      invoiceNumber: `INV-DEMO-${String(billIndex++).padStart(4, '0')}`,
      items: [{ description: 'Consultation fee', quantity: 1, unitPriceMinor: total, lineTotalMinor: total }],
      subtotalMinor: total,
      discountMinor: 0,
      totalMinor: total,
      paidAmountMinor: paid,
      status,
      payments: paid > 0 ? [{ amountMinor: paid, method: 'CASH', paidAt: new Date(Date.now() - 24 * 60 * 60_000) }] : [],
      currency: 'BDT',
    });
  }

  // Prescriptions for completed/in-progress consultations.
  for (const item of seeded) {
    if (item.queueStatus !== 'COMPLETED' && item.queueStatus !== 'IN_CONSULTATION') continue;
    if (await Prescription.findOne({ appointmentId: item.appointment._id })) continue;
    await Prescription.create({
      appointmentId: item.appointment._id,
      patientId: item.appointment.patientId,
      doctorId: item.appointment.doctorId,
      notes: 'Synthetic demo prescription. Follow the dosage and complete the full course.',
      items: [
        { medicineName: 'Paracetamol 500mg', dosage: '1 tablet', frequency: 'Every 6 hours', duration: '5 days', instructions: 'After food' },
        { medicineName: 'Oral Rehydration Salts', dosage: '1 sachet', frequency: 'Twice daily', duration: '3 days', instructions: 'Mix in one glass of water' },
      ],
      status: 'FINALIZED',
    });
  }

  console.info('Rich demo seed complete.');
  console.info('Accounts (shared password from DEMO_SEED_PASSWORD):');
  for (const staff of STAFF) console.info(`  ${staff.role.padEnd(12)} ${staff.email}`);
  console.info(`Generated appointments: ${created.length}`);
}

main()
  .catch((error) => {
    console.error('Demo seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });