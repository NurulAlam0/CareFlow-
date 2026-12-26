import mongoose, { PipelineStage } from 'mongoose';
import { AppError } from '../../errors/app-error';
import { Appointment } from '../appointments/appointment.model';
import { Bill } from '../billing/bill.model';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import type { AuthContext } from '../../auth/authenticate';

export async function adminAnalytics(auth: AuthContext, date?: string) {
  if (auth.role !== 'admin') throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');

  const matchStage: PipelineStage[] = [];
  if (date) matchStage.push({ $match: { appointmentDate: date } });

  const [byStatus, byDoctor, byDate, byDepartment, byMonth, bills] = await Promise.all([
    Appointment.aggregate([...matchStage, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Appointment.aggregate([...matchStage, { $group: { _id: '$doctorId', count: { $sum: 1 } } }]),
    Appointment.aggregate([...matchStage, { $group: { _id: '$appointmentDate', count: { $sum: 1 } } }]),
    appointmentsByDepartment(matchStage),
    appointmentsByMonth(matchStage),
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
    appointmentsByDepartment: byDepartment,
    appointmentsByMonth: byMonth,
    revenueMinor: revenue,
    unpaidBills,
    partiallyPaidBills: partialBills,
  };
}

/** Appointment counts attributed to each doctor's primary (first) department.
 * A doctor may belong to several departments, so each appointment is counted
 * exactly once under the doctor's primary department — no double counting.
 */
async function appointmentsByDepartment(matchStage: PipelineStage[]) {
  const rows = await Appointment.aggregate([
    ...matchStage,
    {
      $lookup: {
        from: 'doctorprofiles',
        localField: 'doctorId',
        foreignField: '_id',
        as: 'doctor',
      },
    },
    {
      $addFields: {
        departmentIds: { $ifNull: ['$doctor.departmentIds', []] },
        primaryDepartmentId: {
          $cond: {
            if: { $gt: [{ $size: { $ifNull: ['$doctor.departmentIds', []] } }, 0] },
            then: { $arrayElemAt: ['$doctor.departmentIds', 0] },
            else: null,
          },
        },
      },
    },
    {
      $lookup: {
        from: 'departments',
        localField: 'primaryDepartmentId',
        foreignField: '_id',
        as: 'department',
      },
    },
    {
      $group: {
        _id: '$primaryDepartmentId',
        count: { $sum: 1 },
        departmentId: { $first: '$primaryDepartmentId' },
        name: { $first: { $arrayElemAt: ['$department.name', 0] } },
        slug: { $first: { $arrayElemAt: ['$department.slug', 0] } },
      },
    },
    { $sort: { name: 1 } },
  ]);

  return rows.map((row) => ({
    departmentId: row.departmentId ? String(row.departmentId) : null,
    name: row.name ?? 'Unassigned',
    slug: row.slug ?? null,
    count: row.count,
  }));
}

/** Monthly appointment counts (YYYY-MM) in stable chronological order. */
async function appointmentsByMonth(matchStage: PipelineStage[]) {
  const rows = await Appointment.aggregate([
    ...matchStage,
    { $group: { _id: { $substr: ['$appointmentDate', 0, 7] }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]);

  const appointmentsByMonth: Record<string, number> = {};
  for (const row of rows) appointmentsByMonth[String(row._id)] = row.count;
  return appointmentsByMonth;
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
