import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { User } from '../../src/server/modules/users/user.model';
import { PatientProfile } from '../../src/server/modules/patients/patient-profile.model';
import { Appointment } from '../../src/server/modules/appointments/appointment.model';
import { PaymentTransaction } from '../../src/server/modules/payments/payment-transaction.model';
import {
  createPaymentTransaction,
  recordPaymentReview,
  transitionPaymentTransaction,
  type PaymentActor,
  type PaymentTransitionPatch,
} from '../../src/server/modules/payments/payment.service';

const MONGODB_URI = process.env.PAYMENT_TEST_MONGODB_URI
  ?? 'mongodb://127.0.0.1:27017/careflow_payment_test?replicaSet=rs0';
const DB_NAME = 'careflow_payment_test';

const VERIFICATION: PaymentTransitionPatch = {
  gatewayValidationId: 'VAL-1',
  bankTransactionReference: 'BANK-1',
  validatedAt: new Date('2027-06-16T10:00:00.000Z'),
};

let admin: any;
let patientA: any;
let patientB: any;
let profileA: any;
let profileB: any;
let serialNumber = 0;
let patientNumber = 0;
const FIXED_DOCTOR = new mongoose.Types.ObjectId();

const patientAActor: PaymentActor = {
  userId: '',
  role: 'patient',
  status: 'active',
};
const adminActor: PaymentActor = {
  userId: '',
  role: 'admin',
  status: 'active',
};

before(async () => {
  await mongoose.connect(MONGODB_URI, { dbName: DB_NAME, serverSelectionTimeoutMS: 10_000 });
  await mongoose.connection.dropDatabase();
  await Promise.all([
    User.createIndexes(),
    PatientProfile.createIndexes(),
    Appointment.createIndexes(),
    PaymentTransaction.createIndexes(),
  ]);

  admin = await User.create({
    fullName: 'Payment Test Admin',
    email: 'payment.admin@example.test',
    passwordHash: 'not-a-real-password-hash',
    role: 'admin',
    status: 'active',
  });
  patientA = await User.create({
    fullName: 'Payment Test Patient A',
    email: 'payment.patient.a@example.test',
    passwordHash: 'not-a-real-password-hash',
    role: 'patient',
    status: 'active',
  });
  patientB = await User.create({
    fullName: 'Payment Test Patient B',
    email: 'payment.patient.b@example.test',
    passwordHash: 'not-a-real-password-hash',
    role: 'patient',
    status: 'active',
  });

  profileA = await PatientProfile.create({ userId: patientA._id, patientNumber: 'PT000001' });
  profileB = await PatientProfile.create({ userId: patientB._id, patientNumber: 'PT000002' });

  patientAActor.userId = String(patientA._id);
  adminActor.userId = String(admin._id);
});

after(async () => {
  try {
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  } catch (error) {
    console.error('payment test teardown: could not drop test database', error);
  }
  try {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  } catch {
    // ignore
  }
});

async function makeAppointment(
  patientId: mongoose.Types.ObjectId,
  feeMinor: number,
  overrides: {
    status?: 'BOOKED' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW';
    isActiveBooking?: boolean;
    currency?: 'BDT';
  } = {},
) {
  serialNumber += 1;
  return Appointment.create({
    slotId: new mongoose.Types.ObjectId(),
    patientId,
    doctorId: FIXED_DOCTOR,
    appointmentDate: '2027-06-16',
    serialNumber,
    status: overrides.status ?? 'BOOKED',
    isActiveBooking: overrides.isActiveBooking ?? true,
    consultationFeeMinor: feeMinor,
    currency: overrides.currency ?? 'BDT',
  });
}

async function createForPatientA(
  feeMinor: number,
  idempotencyKey: string,
  riskLevel = 0,
  actor: PaymentActor = patientAActor,
) {
  const appointment = await makeAppointment(profileA._id, feeMinor);
  const transaction = await createPaymentTransaction({
    auth: actor,
    appointmentId: String(appointment._id),
    idempotencyKey,
    riskLevel,
  });
  return { appointment, transaction };
}

async function moveToValidation(id: string) {
  await transitionPaymentTransaction({ id, to: 'session_pending' });
  await transitionPaymentTransaction({ id, to: 'awaiting_payment' });
  return transitionPaymentTransaction({ id, to: 'validation_pending' });
}

test('creates a transaction from the trusted appointment fee and currency snapshot', async () => {
  const { appointment, transaction } = await createForPatientA(50000, 'valid-creation');

  assert.equal(transaction.amountMinor, 50000);
  assert.equal(transaction.currency, 'BDT');
  assert.equal(transaction.provider, 'sslcommerz');
  assert.equal(transaction.status, 'created');
  assert.equal(transaction.riskLevel, 0);
  assert.equal(transaction.reviewStatus, 'none');
  assert.match(
    transaction.merchantTransactionId,
    /^CF-\d+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  assert.equal(String(transaction.appointmentId), String(appointment._id));
  assert.equal(String(transaction.patientId), String(profileA._id));
  assert.ok(transaction.createdAt instanceof Date);
});

test('preserves amount and currency snapshots and rejects immutable writes', async () => {
  const { appointment, transaction } = await createForPatientA(12345, 'snapshot-integrity');
  const originalAmount = transaction.amountMinor;
  const originalCurrency = transaction.currency;

  await assert.rejects(
    () => transitionPaymentTransaction({
      id: String(transaction._id),
      to: 'validation_pending',
      patch: { amountMinor: 1 } as unknown as PaymentTransitionPatch,
    }),
    (error: any) => error.code === 'PAYMENT_IMMUTABLE_FIELD',
  );

  await Appointment.updateOne({ _id: appointment._id }, { $set: { consultationFeeMinor: 999999 } }).lean();
  await PaymentTransaction.updateOne(
    { _id: transaction._id },
    { $set: { amountMinor: 1, currency: 'USD' } },
  ).catch(() => undefined);

  const after = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(after!.amountMinor, originalAmount);
  assert.equal(after!.currency, originalCurrency);
  assert.equal(String(after!.appointmentId), String(appointment._id));
});

test('enforces patient ownership and allows staff to pay for a patient', async () => {
  const appointmentB = await makeAppointment(profileB._id, 44400);

  await assert.rejects(
    () => createPaymentTransaction({
      auth: patientAActor,
      appointmentId: String(appointmentB._id),
      idempotencyKey: 'ownership-patient',
    }),
    (error: any) => error.statusCode === 403 && error.code === 'PAYMENT_PATIENT_MISMATCH',
  );

  const staffTransaction = await createPaymentTransaction({
    auth: adminActor,
    appointmentId: String(appointmentB._id),
    idempotencyKey: 'ownership-staff',
  });
  assert.equal(String(staffTransaction.patientId), String(profileB._id));
  assert.equal(staffTransaction.amountMinor, 44400);
});

test('rejects doctors from creating payment transactions', async () => {
  const appointment = await makeAppointment(profileA._id, 86600);
  await assert.rejects(
    () => createPaymentTransaction({
      auth: { userId: 'doctor-user', role: 'doctor', status: 'active' },
      appointmentId: String(appointment._id),
      idempotencyKey: 'doctor-denied',
    }),
    (error: any) => error.statusCode === 403 && error.code === 'PAYMENT_FORBIDDEN_ROLE',
  );
});

test('returns the same transaction for a repeated idempotency key', async () => {
  const { appointment } = await createForPatientA(77700, 'idem-sequential');
  const first = await createPaymentTransaction({
    auth: patientAActor,
    appointmentId: String(appointment._id),
    idempotencyKey: 'idem-sequential',
  });
  const second = await createPaymentTransaction({
    auth: patientAActor,
    appointmentId: String(appointment._id),
    idempotencyKey: 'idem-sequential',
  });

  assert.equal(String(first._id), String(second._id));
  assert.equal(await PaymentTransaction.countDocuments({ idempotencyKey: 'idem-sequential' }), 1);
});

test('concurrent identical idempotency keys create exactly one transaction', async () => {
  const appointment = await makeAppointment(profileA._id, 88800);
  const [first, second] = await Promise.all([
    createPaymentTransaction({
      auth: patientAActor,
      appointmentId: String(appointment._id),
      idempotencyKey: 'idem-concurrent',
    }),
    createPaymentTransaction({
      auth: patientAActor,
      appointmentId: String(appointment._id),
      idempotencyKey: 'idem-concurrent',
    }),
  ]);

  assert.equal(String(first._id), String(second._id));
  assert.equal(await PaymentTransaction.countDocuments({ idempotencyKey: 'idem-concurrent' }), 1);
});

test('generates unique merchant transaction IDs and the unique index rejects duplicates', async () => {
  const ids = new Set<string>();
  for (let index = 0; index < 20; index += 1) {
    const { transaction } = await createForPatientA(1000 + index, `merchant-${index}`);
    ids.add(transaction.merchantTransactionId);
  }
  assert.equal(ids.size, 20);

  const existing = await PaymentTransaction.findOne().lean();
  assert.ok(existing);
  await assert.rejects(
    () => PaymentTransaction.create({
      merchantTransactionId: existing!.merchantTransactionId,
      appointmentId: new mongoose.Types.ObjectId(),
      patientId: new mongoose.Types.ObjectId(),
      amountMinor: 1,
      currency: 'BDT',
      status: 'created',
    }),
    (error: any) => error.code === 11000,
  );
});

test('rejects invalid transitions and cannot jump from created to paid', async () => {
  const { transaction } = await createForPatientA(12300, 'invalid-transition');

  await assert.rejects(
    () => transitionPaymentTransaction({ id: String(transaction._id), to: 'paid' }),
    (error: any) => error.code === 'PAYMENT_INVALID_TRANSITION',
  );
  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'created');

  await moveToValidation(String(transaction._id));
  await assert.rejects(
    () => transitionPaymentTransaction({ id: String(transaction._id), to: 'paid' }),
    (error: any) => error.code === 'PAYMENT_VERIFICATION_REQUIRED',
  );
  assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, 'validation_pending');
});

test('accepts verified gateway validation before payment', async () => {
  const { transaction } = await createForPatientA(23400, 'verify-required');
  await moveToValidation(String(transaction._id));

  const paid = await transitionPaymentTransaction({
    id: String(transaction._id),
    to: 'paid',
    patch: VERIFICATION,
  });

  assert.equal(paid.status, 'paid');
  assert.ok(paid.validatedAt instanceof Date);
  assert.ok(paid.paidAt instanceof Date);
  assert.equal(paid.gatewayValidationId, 'VAL-1');
  assert.equal(paid.bankTransactionReference, 'BANK-1');

  const after = await PaymentTransaction.findById(transaction._id).lean();
  assert.equal(after!.status, 'paid');
  assert.equal(after!.gatewayValidationId, 'VAL-1');
  assert.equal(after!.bankTransactionReference, 'BANK-1');
});

test('duplicate transition delivery is idempotent', async () => {
  const { transaction } = await createForPatientA(34500, 'duplicate-delivery');
  await moveToValidation(String(transaction._id));

  const first = await transitionPaymentTransaction({
    id: String(transaction._id),
    to: 'paid',
    patch: VERIFICATION,
  });
  const second = await transitionPaymentTransaction({
    id: String(transaction._id),
    to: 'paid',
    patch: VERIFICATION,
  });

  assert.equal(String(first._id), String(second._id));
  assert.equal(first.status, 'paid');
  assert.equal(first.paidAt?.getTime(), second.paidAt?.getTime());
  assert.equal(await PaymentTransaction.countDocuments({ _id: transaction._id, status: 'paid' }), 1);
});

test('terminal states reject outgoing transitions', async () => {
  const paid = await createForPatientA(45600, 'terminal-paid');
  await moveToValidation(String(paid.transaction._id));
  await transitionPaymentTransaction({
    id: String(paid.transaction._id),
    to: 'paid',
    patch: VERIFICATION,
  });
  await assert.rejects(
    () => transitionPaymentTransaction({ id: String(paid.transaction._id), to: 'failed' }),
    (error: any) => error.code === 'PAYMENT_INVALID_TRANSITION',
  );
  assert.equal((await PaymentTransaction.findById(paid.transaction._id).lean())!.status, 'paid');

  for (const [terminal, key] of [
    ['failed', 'terminal-failed'],
    ['cancelled', 'terminal-cancelled'],
    ['expired', 'terminal-expired'],
  ] as const) {
    const { transaction } = await createForPatientA(46000, key);
    await moveToValidation(String(transaction._id));
    await transitionPaymentTransaction({ id: String(transaction._id), to: terminal });
    await assert.rejects(
      () => transitionPaymentTransaction({ id: String(transaction._id), to: 'created' }),
      (error: any) => error.code === 'PAYMENT_INVALID_TRANSITION',
    );
    assert.equal((await PaymentTransaction.findById(transaction._id).lean())!.status, terminal);
  }
});

test('risk level 1 enters review and is never auto-paid, while risk 0 can be paid', async () => {
  const risky = await createForPatientA(56700, 'risk-1', 1);
  assert.equal(risky.transaction.status, 'review_required');
  assert.equal(risky.transaction.reviewStatus, 'pending');

  const stayed = await transitionPaymentTransaction({
    id: String(risky.transaction._id),
    to: 'paid',
    patch: VERIFICATION,
  });
  assert.equal(stayed.status, 'review_required');
  assert.equal((await PaymentTransaction.findById(risky.transaction._id).lean())!.status, 'review_required');

  const normal = await createForPatientA(56800, 'risk-0', 0);
  await moveToValidation(String(normal.transaction._id));
  const paid = await transitionPaymentTransaction({
    id: String(normal.transaction._id),
    to: 'paid',
    patch: VERIFICATION,
  });
  assert.equal(paid.status, 'paid');
});

test('concurrent paid transitions produce one paid document', async () => {
  const { transaction } = await createForPatientA(67800, 'concurrent-paid');
  await moveToValidation(String(transaction._id));

  const [first, second] = await Promise.all([
    transitionPaymentTransaction({ id: String(transaction._id), to: 'paid', patch: VERIFICATION }),
    transitionPaymentTransaction({ id: String(transaction._id), to: 'paid', patch: VERIFICATION }),
  ]);

  assert.equal(String(first._id), String(second._id));
  assert.equal(first.status, 'paid');
  assert.equal(second.status, 'paid');
  assert.equal(await PaymentTransaction.countDocuments({ _id: transaction._id, status: 'paid' }), 1);

  const after = await PaymentTransaction.findById(transaction._id).lean();
  assert.ok(after!.paidAt instanceof Date);
});

test('review_required blocks payment until approved, and rejection blocks payment', async () => {
  const approved = await createForPatientA(78900, 'review-approved');
  await moveToValidation(String(approved.transaction._id));
  await transitionPaymentTransaction({
    id: String(approved.transaction._id),
    to: 'review_required',
    patch: { riskLevel: 0, reviewStatus: 'pending' },
  });

  await assert.rejects(
    () => transitionPaymentTransaction({
      id: String(approved.transaction._id),
      to: 'paid',
      patch: VERIFICATION,
    }),
    (error: any) => error.code === 'PAYMENT_REVIEW_REQUIRED',
  );

  const approvedDecision = await recordPaymentReview(String(approved.transaction._id), 'approved');
  assert.equal(approvedDecision.reviewStatus, 'approved');
  const paid = await transitionPaymentTransaction({
    id: String(approved.transaction._id),
    to: 'paid',
    patch: VERIFICATION,
  });
  assert.equal(paid.status, 'paid');

  const rejected = await createForPatientA(79000, 'review-rejected');
  await moveToValidation(String(rejected.transaction._id));
  await transitionPaymentTransaction({
    id: String(rejected.transaction._id),
    to: 'review_required',
    patch: { riskLevel: 0, reviewStatus: 'pending' },
  });
  await recordPaymentReview(String(rejected.transaction._id), 'rejected');
  await assert.rejects(
    () => transitionPaymentTransaction({
      id: String(rejected.transaction._id),
      to: 'paid',
      patch: VERIFICATION,
    }),
    (error: any) => error.code === 'PAYMENT_REVIEW_REQUIRED',
  );
  const failed = await transitionPaymentTransaction({ id: String(rejected.transaction._id), to: 'failed' });
  assert.equal(failed.status, 'failed');
});

test('reusing an idempotency key for a different appointment conflicts', async () => {
  const firstAppointment = await makeAppointment(profileA._id, 81100);
  const secondAppointment = await makeAppointment(profileA._id, 82200);

  await createPaymentTransaction({
    auth: patientAActor,
    appointmentId: String(firstAppointment._id),
    idempotencyKey: 'shared-key',
  });

  await assert.rejects(
    () => createPaymentTransaction({
      auth: patientAActor,
      appointmentId: String(secondAppointment._id),
      idempotencyKey: 'shared-key',
    }),
    (error: any) => error.code === 'PAYMENT_IDEMPOTENCY_CONFLICT',
  );
  assert.equal(await PaymentTransaction.countDocuments({ idempotencyKey: 'shared-key' }), 1);
});

test('a terminal attempt allows an independent retry with a new key, while the same key stays idempotent', async () => {
  const { appointment, transaction } = await createForPatientA(83300, 'retry-key');
  await moveToValidation(String(transaction._id));
  await transitionPaymentTransaction({ id: String(transaction._id), to: 'cancelled' });

  const sameKey = await createPaymentTransaction({
    auth: patientAActor,
    appointmentId: String(appointment._id),
    idempotencyKey: 'retry-key',
  });
  assert.equal(String(sameKey._id), String(transaction._id));
  assert.equal(sameKey.status, 'cancelled');

  const retry = await createPaymentTransaction({
    auth: patientAActor,
    appointmentId: String(appointment._id),
    idempotencyKey: 'retry-new-key',
  });
  assert.notEqual(String(retry._id), String(transaction._id));
  assert.equal(retry.status, 'created');
  assert.equal(await PaymentTransaction.countDocuments({ appointmentId: appointment._id, status: 'cancelled' }), 1);
  assert.equal(await PaymentTransaction.countDocuments({ appointmentId: appointment._id, status: 'created' }), 1);
});

test('sanitizes gateway diagnostics on create and in the model', async () => {
  const appointment = await makeAppointment(profileA._id, 84400);
  const created = await createPaymentTransaction({
    auth: patientAActor,
    appointmentId: String(appointment._id),
    idempotencyKey: 'sanitize-service',
    gatewayDiagnostics: {
      cardNumber: '5500000000000004',
      cvv: '999',
      note: 'ok',
      nested: { password: 'secret' },
    },
  });

  const diagnostics = created.gatewayDiagnostics as any;
  assert.equal(diagnostics.cardNumber, '[REDACTED]');
  assert.equal(diagnostics.cvv, '[REDACTED]');
  assert.equal(diagnostics.note, 'ok');
  assert.equal(diagnostics.nested.password, '[REDACTED]');
  assert.ok(!JSON.stringify(diagnostics).includes('5500000000000004'));

  const direct = await PaymentTransaction.create({
    merchantTransactionId: 'CF-direct-sanitize',
    appointmentId: new mongoose.Types.ObjectId(),
    patientId: new mongoose.Types.ObjectId(),
    amountMinor: 100,
    currency: 'BDT',
    status: 'created',
    gatewayDiagnostics: {
      cardNumber: '4111111111111111',
      cvv: '123',
      note: 'pan 1234567890123456',
    },
  });

  const directDiagnostics = direct.gatewayDiagnostics as any;
  assert.equal(directDiagnostics.cardNumber, '[REDACTED]');
  assert.equal(directDiagnostics.cvv, '[REDACTED]');
  assert.equal(directDiagnostics.note, 'pan [REDACTED]');
  assert.ok(!JSON.stringify(directDiagnostics).includes('4111111111111111'));
});

test('rejects unknown statuses, invalid IDs, and missing transactions', async () => {
  const { transaction } = await createForPatientA(85500, 'validation-errors');

  await assert.rejects(
    () => transitionPaymentTransaction({ id: String(transaction._id), to: 'banana' as never }),
    (error: any) => error.code === 'PAYMENT_INVALID_STATUS',
  );
  await assert.rejects(
    () => transitionPaymentTransaction({ id: 'not-an-object-id', to: 'paid' }),
    (error: any) => error.statusCode === 400,
  );
  await assert.rejects(
    () => transitionPaymentTransaction({ id: new mongoose.Types.ObjectId().toString(), to: 'paid' }),
    (error: any) => error.statusCode === 404,
  );
});