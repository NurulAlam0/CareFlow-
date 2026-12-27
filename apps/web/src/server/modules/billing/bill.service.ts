import mongoose from 'mongoose';
import { AppError } from '../../errors/app-error';
import { AuditLog } from '../audit/audit-log.model';
import { Appointment } from '../appointments/appointment.model';
import { PatientProfile } from '../patients/patient-profile.model';
import { Bill } from './bill.model';
import { User } from '../users/user.model';
import type { AuthContext } from '../../auth/authenticate';
import type { CreateBillInput, PaymentInput } from './bill.validation';

function notFound() { return new AppError(404, 'NOT_FOUND', 'The bill was not found.'); }

function genInvoiceNumber() {
  return 'INV-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
}

export async function createBill(auth: AuthContext, input: CreateBillInput, requestId?: string) {
  if (auth.role !== 'admin' && auth.role !== 'receptionist') throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  const appointment: any = await Appointment.findById(input.appointmentId).lean();
  if (!appointment) throw new AppError(404, 'NOT_FOUND', 'The appointment was not found.');

  const existing = await Bill.findOne({ appointmentId: appointment._id }).lean();
  if (existing) throw new AppError(409, 'DUPLICATE_RESOURCE', 'A bill already exists for this appointment.');

  const items = input.items.map((it) => ({
    description: it.description,
    quantity: it.quantity,
    unitPriceMinor: it.unitPriceMinor,
    lineTotalMinor: it.quantity * it.unitPriceMinor,
  }));
  const subtotalMinor = items.reduce((s, i) => s + i.lineTotalMinor, 0);
  if (input.discountMinor > subtotalMinor) throw new AppError(422, 'VALIDATION_ERROR', 'Discount cannot exceed subtotal.');
  const totalMinor = subtotalMinor - input.discountMinor;

  // unique invoice number retry
  let invoiceNumber = genInvoiceNumber();
  for (let i = 0; i < 5; i++) {
    const dup = await Bill.findOne({ invoiceNumber }).lean();
    if (!dup) break;
    invoiceNumber = genInvoiceNumber();
  }

  const bill = await Bill.create({
    appointmentId: appointment._id,
    patientId: appointment.patientId,
    invoiceNumber,
    items,
    subtotalMinor,
    discountMinor: input.discountMinor,
    totalMinor,
    paidAmountMinor: 0,
    status: 'UNPAID',
    payments: [],
    currency: 'BDT',
  });
  await AuditLog.create({ actorUserId: auth.userId, action: 'bill.created', resourceType: 'bill', resourceId: String(bill._id), summary: { invoiceNumber, totalMinor }, requestId });
  return { bill: bill.toObject() };
}

export async function listBills(auth: AuthContext, page: number, limit: number) {
  const filter: Record<string, unknown> = {};
  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
    if (!profile) return { items: [], pagination: { page, limit, total: 0, pages: 0 } };
    filter.patientId = profile._id;
  } else if (auth.role !== 'admin' && auth.role !== 'receptionist') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  }
  const [docs, total] = await Promise.all([
    Bill.find(filter).sort({ createdAt: -1 }).skip((page-1)*limit).limit(limit)
      .populate('patientId', 'patientNumber userId')
      .lean(),
    Bill.countDocuments(filter),
  ]);
  // Additive safe shaping: linked patient name for staff views; the raw
  // patientId stays available for existing clients.
  const items = await Promise.all(docs.map(async (doc: any) => {
    const patient = doc.patientId && typeof doc.patientId === 'object' ? doc.patientId : null;
    const user = patient?.userId ? await User.findById(patient.userId).select('fullName').lean() : null;
    return {
      ...doc,
      patient: patient
        ? { id: String(patient._id), patientNumber: patient.patientNumber, fullName: user?.fullName ?? null }
        : null,
    };
  }));
  return { items, pagination: { page, limit, total, pages: Math.ceil(total/limit) } };
}

export async function getBill(auth: AuthContext, id: string) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(400, 'VALIDATION_ERROR', 'A resource identifier is invalid.');
  const b: any = await Bill.findById(id).lean();
  if (!b) throw notFound();
  if (auth.role === 'patient') {
    const profile = await PatientProfile.findOne({ userId: auth.userId }).lean();
    if (!profile || String(b.patientId) !== String(profile._id)) throw notFound();
  } else if (auth.role !== 'admin' && auth.role !== 'receptionist') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  }
  return { bill: b };
}

export async function recordPayment(auth: AuthContext, id: string, input: PaymentInput, requestId?: string) {
  if (auth.role !== 'admin' && auth.role !== 'receptionist') throw new AppError(403, 'FORBIDDEN', 'You do not have permission.');
  const b: any = await Bill.findById(id).lean();
  if (!b) throw notFound();
  if (b.status === 'VOID') throw new AppError(409, 'INVALID_STATE', 'Cannot pay a voided bill.');
  if (b.status === 'PAID') throw new AppError(409, 'INVALID_STATE', 'Bill is already fully paid.');
  const remaining = b.totalMinor - b.paidAmountMinor;
  if (input.amountMinor > remaining) throw new AppError(422, 'VALIDATION_ERROR', 'Payment exceeds outstanding balance.');

  const newPaid = b.paidAmountMinor + input.amountMinor;
  const newStatus = newPaid >= b.totalMinor ? 'PAID' : 'PARTIALLY_PAID';
  const updated = await Bill.findOneAndUpdate(
    { _id: id, paidAmountMinor: b.paidAmountMinor, status: { $ne: 'PAID' } },
    { $set: { paidAmountMinor: newPaid, status: newStatus }, $push: { payments: { amountMinor: input.amountMinor, method: input.method, reference: input.reference, paidAt: new Date() } } },
    { new: true }
  ).lean();
  if (!updated) throw new AppError(409, 'CONCURRENT_MODIFICATION', 'Bill was modified concurrently. Please retry.');
  await AuditLog.create({ actorUserId: auth.userId, action: 'bill.payment_recorded', resourceType: 'bill', resourceId: id, summary: { amountMinor: input.amountMinor, status: newStatus }, requestId });
  return { bill: updated };
}
