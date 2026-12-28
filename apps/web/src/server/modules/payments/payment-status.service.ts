import mongoose from 'mongoose';
import { AppError } from '../../errors/app-error';
import type { AuthContext } from '../../auth/authenticate';
import { Appointment } from '../appointments/appointment.model';
import { DoctorProfile } from '../doctors/doctor-profile.model';
import { PatientProfile } from '../patients/patient-profile.model';
import { PaymentTransaction, type PaymentTransactionRecord } from './payment-transaction.model';

export interface PaymentStatusDto {
  id: string;
  merchantTransactionId: string;
  status: string;
  amountMinor: number;
  currency: string;
  paidAt: Date | null;
  validatedAt: Date | null;
  riskLevel: number;
  reviewStatus: string;
  bankTransactionReference: string | null;
  createdAt: Date;
}

/**
 * Read-only payment status for an appointment, scoped to the caller's role.
 *
 * Returns a deliberately small DTO: gateway session keys, checkout URLs, raw
 * diagnostics and idempotency keys are never exposed (they are credentials or
 * private provider payloads). Patients see only their own appointments, doctors
 * only their assigned appointments, and admin/receptionist follow the existing
 * billing/authorization rules.
 */
function toDto(transaction: PaymentTransactionRecord): PaymentStatusDto {
  return {
    id: String(transaction._id),
    merchantTransactionId: transaction.merchantTransactionId,
    status: transaction.status,
    amountMinor: transaction.amountMinor,
    currency: transaction.currency,
    paidAt: transaction.paidAt ?? null,
    validatedAt: transaction.validatedAt ?? null,
    riskLevel: transaction.riskLevel,
    reviewStatus: transaction.reviewStatus,
    bankTransactionReference: transaction.bankTransactionReference ?? null,
    createdAt: transaction.createdAt,
  };
}

export async function listAppointmentPayments(
  auth: AuthContext,
  appointmentId: string,
): Promise<PaymentStatusDto[]> {
  if (!mongoose.isValidObjectId(appointmentId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  }

  const appointment = await Appointment.findById(appointmentId)
    .select('patientId doctorId')
    .lean();
  if (!appointment) {
    throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
  }

  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).select('_id').lean();
    if (!profile || String(profile._id) !== String(appointment.patientId)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only view payments for your own appointments.');
    }
  } else if (auth.role === 'doctor') {
    const profile = await DoctorProfile.findOne({ userId: auth.userId }).select('_id').lean();
    if (!profile || String(profile._id) !== String(appointment.doctorId)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only view payments for your assigned appointments.');
    }
  } else if (auth.role !== 'admin' && auth.role !== 'receptionist') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view payments.');
  }

  const transactions = (await PaymentTransaction.find({ appointmentId })
    .sort({ createdAt: -1 })
    .lean()) as unknown as PaymentTransactionRecord[];

  return transactions.map(toDto);
}