import mongoose from 'mongoose';
import { AppError } from '../../errors/app-error';
import { Appointment } from '../appointments/appointment.model';
import { Bill } from '../billing/bill.model';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import type { AuthContext } from '../../auth/authenticate';

export async function adminAnalytics(auth: AuthContext, date?: string) {
  if (auth.role !== 'admin') throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  const dateFilter: Record<string, unknown> = {};
  if (date) dateFilter.appointmentDate = date;

  const [byStatus, byDoctor, byDate, bills] = await Promise.all([
    Appointment.aggregate([{ $group: { _id: '\$status', count: { $sum: 1 } } }]),
    Appointment.aggregate([{ $group: { _id: '\$doctorId', count: { $sum: 1 } } }]),
    Appointment.aggregate([{ $group: { _id: '\$appointmentDate', count: { $sum: 1 } } }]),
    Bill.find({}).lean(),
  ]);

  const appointmentsByStatus: Record<string, number> = {};
  for (const row of byStatus) appointmentsByStatus[String(row._id ?? 'UNKNOWN')] = row.count;
  const appointmentsByDoctor: Record<string, number> = {};
  for (const row of byDoctor) appointmentsByDoctor[String(row._id)] = row.count;
  const appointmentsByDate: Record<string, number> = {};
  for (const row of byDate) appointmentsByDate[String(row._id)] = row.count;

  const total = Object.values(appointmentsByStatus).reduce((s, n) => s + n, 0);
  const revenue = bills.reduce((s, b) => s + (b.paidAmountMinor ?? 0), 0);
  const unpaidBills = bills.filter((b) => b.status === 'UNPAID').length;
  const partialBills = bills.filter((b) => b.status === 'PARTIALLY_PAID').length;

  return {
    totalAppointments: total,
    appointmentsByStatus,
    appointmentsByDoctor,
    appointmentsByDate,
    revenueMinor: revenue,
    unpaidBills,
    partiallyPaidBills: partialBills,
  };
}

export async function doctorAnalytics(auth: AuthContext, date?: string) {
  if (auth.role !== 'doctor') throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');

  const profile = await DoctorProfile.findOne({ userId: auth.userId }).lean();
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Doctor profile was not found.');
  const doctorId = profile._id;
  const today = date || new Date().toISOString().slice(0, 10);

  const todayAppointments = await Appointment.countDocuments({ doctorId, appointmentDate: today });
  const completedToday = await Appointment.countDocuments({ doctorId, appointmentDate: today, status: 'COMPLETED' });
  const waitingToday = await Appointment.countDocuments({
    doctorId,
    appointmentDate: today,
    queueStatus: { $in: ['WAITING', 'CALLED', 'IN_CONSULTATION'] },
  });
  const upcomingToday = await Appointment.countDocuments({
    doctorId,
    appointmentDate: today,
    status: { $in: ['BOOKED', 'CONFIRMED'] },
  });

  return {
    todayAppointments,
    completedToday,
    waitingToday,
    upcomingToday,
    date: today,
  };
}

export async function receptionAnalytics(auth: AuthContext, date?: string) {
  if (auth.role !== 'receptionist') throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');

  const today = date || new Date().toISOString().slice(0, 10);
  const [todayBookings, checkedIn, waitingQueue, bills] = await Promise.all([
    Appointment.countDocuments({ appointmentDate: today }),
    Appointment.countDocuments({ appointmentDate: today, queueStatus: 'WAITING' }),
    Appointment.countDocuments({ appointmentDate: today, queueStatus: { $nin: ['NOT_CHECKED_IN', 'NO_SHOW'] } }),
    Bill.find({}).lean(),
  ]);

  const unpaidBills = bills.filter((b) => b.status === 'UNPAID').length;

  return {
    todayBookings,
    checkedIn,
    waitingQueue,
    unpaidBills,
    date: today,
  };
}
