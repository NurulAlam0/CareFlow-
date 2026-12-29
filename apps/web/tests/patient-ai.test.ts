import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { runPatientAiAgent } from '../src/server/modules/ai/agents/patient-ai.service';
import type { AuthContext } from '../src/server/auth/authenticate';
import type { AgentDeps } from '../src/server/modules/ai/agents/patient-ai.service';
import { createDefaultAgentDeps, type PatientAiServicePorts } from '../src/server/modules/ai/agents/patient-ai.service';
import type { PatientAiChatInput } from '../src/server/modules/ai/agents/patient-ai.validation';
import { patientAiChatSchema } from '../src/server/modules/ai/agents/patient-ai.validation';

const AUTH: AuthContext = { userId: 'user-patient-1', role: 'patient', status: 'active' };
const NON_PATIENT_AUTH: AuthContext = { userId: 'user-doc-1', role: 'doctor', status: 'active' };

const PROFILE = { _id: 'profile-1', patientNumber: 'PN-1001' };

const AI_RESULT = {
  mode: 'live' as const,
  output: { summary: 'Your next appointment is on 2027-06-16.', suggestions: [{ text: 'When is my next visit?', evidenceIds: ['E1'] }] },
  provider: 'openrouter',
  model: 'openrouter/free',
  evidence: [{ id: 'E1', text: 'fact 1' }],
  generatedAt: '2027-06-16T10:00:00Z',
};

function makeDeps(overrides: Partial<AgentDeps> = {}): AgentDeps {
  return {
    resolvePatientProfile: async () => PROFILE,
    listDepartments: async () => [
      { _id: 'dept-1', name: 'Cardiology', isActive: true },
      { _id: 'dept-2', name: 'Neurology', isActive: true },
    ],
    listDoctors: async () => ({
      items: [
        { _id: 'doc-1', doctorCode: 'Dr. Ahmed', specialty: 'Cardiology', isActive: true, departmentIds: [{ _id: 'dept-1', name: 'Cardiology' }] },
      ],
      pagination: { page: 1, limit: 10, total: 1, pages: 1 },
    }),
    listAvailableSlots: async () => ({ items: [] }),
    listAppointments: async () => ({
      items: [
        {
          id: 'appt-1', serialNumber: 5, status: 'BOOKED', appointmentDate: '2027-06-16',
          startsAt: '2027-06-16T02:30:00Z', endsAt: '2027-06-16T02:45:00Z',
          doctor: { fullName: 'Dr. Ahmed', doctorCode: 'Dr. Ahmed' },
          department: { name: 'Cardiology' },
          queueStatus: 'WAITING',
        },
      ],
      pagination: { page: 1, limit: 50, total: 1, pages: 1 },
    }),
    getAppointmentById: async () => ({
      id: 'appt-1', serialNumber: 5, status: 'BOOKED', appointmentDate: '2027-06-16',
      startsAt: '2027-06-16T02:30:00Z', endsAt: '2027-06-16T02:45:00Z',
      doctor: { fullName: 'Dr. Ahmed', doctorCode: 'Dr. Ahmed' },
      department: { name: 'Cardiology' },
      queueStatus: 'WAITING',
    }),
    listAppointmentPayments: async () => [
      { id: 'pay-1', status: 'paid', amountMinor: 50000, currency: 'BDT', paidAt: '2027-06-15T10:00:00Z' },
    ],
    getMedicalIntakeByAppointment: async () => ({ intake: { _id: 'intake-1', status: 'submitted', chiefComplaint: 'Headache', submittedAt: '2027-06-10T10:00:00Z', reviewedAt: null }, documents: [] }),
    getConsultation: async () => ({ state: 'upcoming', eligible: false, reason: 'The appointment must be confirmed.', meeting: null }),
    listPrescriptions: async () => ({ items: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } }),
    listFollowUps: async () => ({ items: [], bookedAppointment: null }),
    runAi: async () => AI_RESULT,
    ...overrides,
  };
}

function makeServicePorts(overrides: Partial<PatientAiServicePorts> = {}): PatientAiServicePorts {
  return {
    listAppointments: async () => ({ items: [], pagination: {} }),
    getAppointmentById: async () => null,
    listAppointmentPayments: async () => [],
    getMedicalIntakeByAppointment: async () => ({ intake: null, documents: [] }),
    createOrUpdateMedicalIntake: async () => ({ created: true }),
    updateMedicalIntake: async () => ({}),
    getConsultation: async () => ({ state: 'upcoming', meeting: null, eligibility: {} }),
    listPrescriptions: async () => ({ items: [], pagination: {} }),
    listFollowUps: async () => ({ items: [], bookedAppointment: null }),
    bookAppointment: async () => ({}),
    initiatePaymentSession: async () => ({
      transaction: { _id: 'payment-1', status: 'awaiting_payment' },
      sessionKey: 'private-session-key',
      checkoutUrl: 'https://sandbox.example/checkout',
    }),
    ...overrides,
  };
}

afterEach(() => {});

test('patient can chat and receives AI response with tool data', async () => {
  const deps = makeDeps();
  const input: PatientAiChatInput = { message: 'Which departments are available?', page: 'book-appointment' };
  const result = await runPatientAiAgent({ auth: AUTH, input, requestId: 'req-1', deps });
  assert.equal(result.mode, 'live');
  assert.equal(result.output.summary, 'Your next appointment is on 2027-06-16.');
  assert.ok(result.toolsCalled.includes('departments'));
  assert.ok(result.toolData.departments);
});

test('non-patient role is rejected', async () => {
  const deps = makeDeps();
  await assert.rejects(
    () => runPatientAiAgent({ auth: NON_PATIENT_AUTH, input: { message: 'hi' }, requestId: 'req-1', deps }),
    (error: any) => error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
});

test('missing patient profile returns graceful fallback', async () => {
  const deps = makeDeps({ resolvePatientProfile: async () => null });
  const result = await runPatientAiAgent({ auth: AUTH, input: { message: 'hi' }, requestId: 'req-1', deps });
  assert.equal(result.mode, 'fallback');
  assert.equal(result.output.summary, 'Your patient profile was not found.');
});

test('tool authorization enforces patient ownership via appointment context', async () => {
  let receivedAuth: AuthContext | undefined;
  const deps = makeDeps({
    getAppointmentById: async (auth) => { receivedAuth = auth; return null; },
  });
  const input: PatientAiChatInput = { message: 'What is the status of this appointment?', page: 'appointment-detail', appointmentId: 'appt-other' };
  const result = await runPatientAiAgent({ auth: AUTH, input, requestId: 'req-1', deps });
  assert.equal(receivedAuth, AUTH);
  assert.equal(result.toolData.appointmentStatus, undefined);
});

test('appointment status tool reads real backend data', async () => {
  const deps = makeDeps();
  const input: PatientAiChatInput = { message: 'What is the status of this appointment?', page: 'appointment-detail', appointmentId: 'appt-1' };
  const result = await runPatientAiAgent({ auth: AUTH, input, requestId: 'req-1', deps });
  assert.ok(result.toolsCalled.includes('appointmentStatus'));
  assert.ok(result.toolData.appointmentStatus);
  assert.equal(result.toolData.appointmentStatus.appointment.status, 'BOOKED');
});

test('payment status tool reads real backend data', async () => {
  const deps = makeDeps();
  const input: PatientAiChatInput = { message: 'Has this appointment been paid?', page: 'appointment-detail', appointmentId: 'appt-1' };
  const result = await runPatientAiAgent({ auth: AUTH, input, requestId: 'req-1', deps });
  assert.ok(result.toolsCalled.includes('payments'));
  assert.equal(result.toolData.payments.payments[0].status, 'paid');
});

test('medical intake tool reads real backend data', async () => {
  const deps = makeDeps();
  const input: PatientAiChatInput = { message: 'What is my medical intake status?', page: 'appointment-detail', appointmentId: 'appt-1' };
  const result = await runPatientAiAgent({ auth: AUTH, input, requestId: 'req-1', deps });
  assert.ok(result.toolsCalled.includes('medicalIntake'));
  assert.equal(result.toolData.medicalIntake.intake.status, 'submitted');
});

test('zoom tool reads real backend data', async () => {
  const deps = makeDeps();
  const input: PatientAiChatInput = { message: 'Is a video consultation available?', page: 'appointment-detail', appointmentId: 'appt-1' };
  const result = await runPatientAiAgent({ auth: AUTH, input, requestId: 'req-1', deps });
  assert.ok(result.toolsCalled.includes('zoom'));
  assert.equal(result.toolData.zoom.consultation.state, 'upcoming');
});

test('prescriptions tool reads real backend data', async () => {
  const deps = makeDeps();
  const input: PatientAiChatInput = { message: 'What are my prescriptions?', page: 'prescriptions' };
  const result = await runPatientAiAgent({ auth: AUTH, input, requestId: 'req-1', deps });
  assert.ok(result.toolsCalled.includes('prescriptions'));
});

test('follow-ups tool reads real backend data', async () => {
  const deps = makeDeps();
  const input: PatientAiChatInput = { message: 'Any follow-up recommendations?', page: 'appointment-detail', appointmentId: 'appt-1' };
  const result = await runPatientAiAgent({ auth: AUTH, input, requestId: 'req-1', deps });
  assert.ok(result.toolsCalled.includes('followUps'));
});

test('departments and doctors tools are read-only and return real data', async () => {
  const deps = makeDeps();
  const input: PatientAiChatInput = { message: 'Which departments are available?', page: 'book-appointment' };
  const result = await runPatientAiAgent({ auth: AUTH, input, requestId: 'req-1', deps });
  assert.ok(result.toolsCalled.includes('departments'));
  assert.ok(result.toolsCalled.includes('doctors'));
  assert.equal(result.toolData.departments.departments.length, 2);
});

test('availability tool reads real slot data', async () => {
  const deps = makeDeps({
    listAvailableSlots: async () => ({
      items: [{ _id: 'slot-1', startsAt: '2027-06-16T02:30:00Z', endsAt: '2027-06-16T02:45:00Z' }],
    }),
  });
  const input: PatientAiChatInput = { message: 'What slots are open?', page: 'book-appointment' };
  const result = await runPatientAiAgent({ auth: AUTH, input, requestId: 'req-1', deps });
  assert.ok(result.toolsCalled.includes('availability'));
});

test('AI disabled / provider failure returns fallback and does not throw', async () => {
  const deps = makeDeps({ runAi: async () => { throw new Error('network down'); } });
  const result = await runPatientAiAgent({ auth: AUTH, input: { message: 'Which departments are available?', page: 'book-appointment' }, requestId: 'req-1', deps });
  assert.equal(result.mode, 'fallback');
  assert.equal(result.output.summary, 'AI unavailable — showing verified records.');
});

test('unknown evidence IDs in AI response trigger fallback', async () => {
  const deps = makeDeps({
    runAi: async () => ({
      mode: 'live',
      output: { summary: 'x', suggestions: [{ text: 'y', evidenceIds: ['E99'] }] },
      provider: 'openrouter', model: 'm', evidence: [], generatedAt: '2027-06-16T10:00:00Z',
    }),
  });
  const result = await runPatientAiAgent({ auth: AUTH, input: { message: 'Which departments are available?', page: 'book-appointment' }, requestId: 'req-1', deps });
  assert.equal(result.mode, 'fallback');
  assert.equal(result.output.summary, 'AI unavailable — showing verified records.');
});

test('no facts from tools means no provider call', async () => {
  let aiCalled = false;
  const deps = makeDeps({
    listAppointments: async () => { throw new Error('no appointments'); },
    runAi: async () => { aiCalled = true; return AI_RESULT; },
  });
  const result = await runPatientAiAgent({ auth: AUTH, input: { message: 'hi', page: 'profile' }, requestId: 'req-1', deps });
  assert.equal(aiCalled, false);
  assert.equal(result.mode, 'fallback');
  assert.equal(result.output.summary, 'No matching records.');
});

test('natural-language booking request never invokes an unconfirmed write action', async () => {
  const deps = makeDeps();
  const result = await runPatientAiAgent({ auth: AUTH, input: { message: 'Book an appointment for me' }, requestId: 'req-1', deps });
  // Booking is a separate explicit action, not an LLM-selected tool.
  assert.ok(!result.toolsCalled.some((t) => t === 'book' || t === 'create' || t === 'cancel'));
});

test('cross-patient data protection — profile resolved from session only', async () => {
  const captured: string[] = [];
  const deps = makeDeps({
    resolvePatientProfile: async (userId) => { captured.push(userId); return PROFILE; },
    listAppointments: async (auth) => {
      assert.equal(auth.userId, AUTH.userId, 'the authenticated identity must be passed to the service');
      return { items: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    },
    runAi: async () => AI_RESULT,
  });
  await runPatientAiAgent({ auth: AUTH, input: { message: 'hi' }, requestId: 'req-1', deps });
  assert.equal(captured[0], AUTH.userId);
});

test('conversation isolation — each call resolves its own profile', async () => {
  let calls = 0;
  const deps = makeDeps({
    resolvePatientProfile: async () => { calls += 1; return PROFILE; },
    listAppointments: async () => ({ items: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } }),
    runAi: async () => AI_RESULT,
  });
  await runPatientAiAgent({ auth: AUTH, input: { message: 'hi' }, requestId: 'req-1', deps });
  await runPatientAiAgent({ auth: AUTH, input: { message: 'hi again' }, requestId: 'req-2', deps });
  assert.equal(calls, 2);
});

test('all default patient adapters pass the verified session identity to services', async () => {
  const received: AuthContext[] = [];
  const capture = (auth: AuthContext) => { received.push(auth); };
  const servicePorts: PatientAiServicePorts = {
    listAppointments: async (auth, options) => {
      capture(auth);
      assert.deepEqual(options, { page: 1, limit: 50 });
      return { items: [], pagination: {} };
    },
    getAppointmentById: async (auth) => {
      capture(auth);
      return {
        id: 'appt-1', doctorId: 'doctor-1', serialNumber: 1, status: 'BOOKED',
        appointmentDate: '2027-06-16', startsAt: '2027-06-16T02:30:00Z', endsAt: '2027-06-16T02:45:00Z',
        doctor: { fullName: 'Doctor' }, department: { name: 'Cardiology' },
      };
    },
    listAppointmentPayments: async (auth) => { capture(auth); return []; },
    getMedicalIntakeByAppointment: async (auth) => { capture(auth); return { intake: null, documents: [] }; },
    createOrUpdateMedicalIntake: async (auth) => { capture(auth); return { created: true }; },
    updateMedicalIntake: async (auth) => { capture(auth); return {}; },
    getConsultation: async (auth) => { capture(auth); return { state: 'upcoming', meeting: null, eligibility: {} }; },
    listPrescriptions: async (auth, page, limit) => {
      capture(auth);
      assert.equal(page, 1);
      assert.equal(limit, 50);
      return { items: [], pagination: {} };
    },
    listFollowUps: async (auth) => { capture(auth); return { items: [], bookedAppointment: null }; },
    bookAppointment: async (auth) => { capture(auth); return {}; },
    initiatePaymentSession: async ({ auth }) => {
      capture(auth);
      return {
        transaction: { _id: 'payment-1', status: 'awaiting_payment' },
        sessionKey: 'private-session-key',
        checkoutUrl: 'https://sandbox.example/checkout',
      };
    },
  };
  const result = await runPatientAiAgent({
    auth: AUTH,
    input: {
      message: 'Which departments, doctors and slots are available? Also check my appointments, status, payment, medical intake, Zoom, prescriptions and follow-up.',
      page: 'appointment-detail',
      appointmentId: 'appt-1',
      doctorId: 'doctor-1',
      date: '2027-06-16',
    },
    requestId: 'req-default-adapters',
    deps: {
      ...createDefaultAgentDeps(servicePorts),
      resolvePatientProfile: async () => PROFILE,
      listDepartments: async () => [{ _id: 'dept-1', name: 'Cardiology', isActive: true }],
      listDoctors: async () => ({ items: [], pagination: {} }),
      listAvailableSlots: async () => ({ items: [] }),
    },
  });
  for (const auth of received) assert.equal(auth, AUTH);
  assert.ok(result.toolsCalled.includes('appointments'));
  assert.ok(result.toolsCalled.includes('appointmentStatus'));
  assert.ok(result.toolsCalled.includes('payments'));
  assert.ok(result.toolsCalled.includes('medicalIntake'));
  assert.ok(result.toolsCalled.includes('zoom'));
  assert.ok(result.toolsCalled.includes('prescriptions'));
  assert.ok(result.toolsCalled.includes('followUps'));
  assert.ok(result.toolsCalled.includes('departments'));
  assert.ok(result.toolsCalled.includes('doctors'));
  assert.ok(result.toolsCalled.includes('availability'));
});

test('Patient AI does not book or initiate payment without explicit confirmation', async () => {
  assert.equal(patientAiChatSchema.safeParse({ message: 'Confirm booking', confirmBooking: true }).success, false);
  let bookingCalls = 0;
  let paymentCalls = 0;
  const deps = makeDeps({
    bookAppointment: async () => { bookingCalls += 1; return {}; },
    initiatePaymentSession: async () => {
      paymentCalls += 1;
      return { transactionId: 'tx', status: 'pending', sessionKey: '', checkoutUrl: '' };
    },
  });
  const result = await runPatientAiAgent({
    auth: AUTH,
    input: { message: 'Review this slot', slotId: 'slot-1' },
    requestId: 'req-booking-preview',
    deps,
  });

  assert.deepEqual(result.toolData.booking, { preview: true, slotId: 'slot-1' });
  assert.equal(bookingCalls, 0);
  assert.equal(paymentCalls, 0);
});

test('confirmed Patient AI booking uses the verified session identity and existing payment service', async () => {
  let bookingAuth: AuthContext | undefined;
  let paymentInput: { auth: AuthContext; appointmentId: string } | undefined;
  const deps = createDefaultAgentDeps(makeServicePorts({
    bookAppointment: async (auth) => {
      bookingAuth = auth;
      return { appointment: { id: 'appointment-created' } };
    },
    initiatePaymentSession: async (input) => {
      paymentInput = input;
      return {
        transaction: { _id: 'payment-1', status: 'awaiting_payment' },
        sessionKey: 'private-session-key',
        checkoutUrl: 'https://sandbox.example/checkout',
      };
    },
  }));
  deps.resolvePatientProfile = async () => PROFILE;
  deps.listDepartments = async () => [];
  deps.listDoctors = async () => ({ items: [], pagination: {} });
  deps.listAvailableSlots = async () => ({ items: [] });
  deps.listAppointments = async () => ({ items: [], pagination: {} });
  deps.runAi = async () => AI_RESULT;

  const result = await runPatientAiAgent({
    auth: AUTH,
    input: { message: 'Book this slot', slotId: 'slot-1', confirmBooking: true },
    requestId: 'req-booking-confirmed',
    deps,
  });

  assert.equal(bookingAuth, AUTH);
  assert.deepEqual(paymentInput, { auth: AUTH, appointmentId: 'appointment-created' });
  assert.deepEqual(result.toolData.booking, { appointment: { id: 'appointment-created' } });
  assert.deepEqual(result.toolData.paymentSession, {
    transactionId: 'payment-1',
    status: 'awaiting_payment',
    checkoutUrl: 'https://sandbox.example/checkout',
  });
  assert.equal('sessionKey' in result.toolData.paymentSession, false);
});

test('confirmed booking reports payment-session failures without hiding the booked appointment', async () => {
  const deps = makeDeps({
    bookAppointment: async () => ({ appointment: { id: 'appointment-created' } }),
    initiatePaymentSession: async () => { throw new Error('gateway details must not reach the response'); },
  });
  const result = await runPatientAiAgent({
    auth: AUTH,
    input: { message: 'Confirm booking', slotId: 'slot-1', confirmBooking: true },
    requestId: 'req-payment-failure',
    deps,
  });

  assert.deepEqual(result.toolData.booking, { appointment: { id: 'appointment-created' } });
  assert.deepEqual(result.toolData.paymentError, {
    code: 'PAYMENT_SESSION_UNAVAILABLE',
    message: 'Your appointment was booked, but a payment session could not be started. Open My Appointments to retry payment.',
  });
  assert.equal(JSON.stringify(result.toolData).includes('gateway details'), false);
});

const MEDICAL_DRAFT = {
  chiefComplaint: 'Headache',
  symptoms: 'Recurring headache',
  symptomDuration: 'Two days',
  currentMedications: '',
  allergies: '',
  medicalHistory: '',
  previousTreatment: '',
  additionalInformation: '',
};

test('Medical Intake write requires explicit confirmation and schema-complete data', async () => {
  assert.equal(patientAiChatSchema.safeParse({ message: 'save it', confirmMedicalIntake: true }).success, false);
  assert.equal(patientAiChatSchema.safeParse({ message: 'show data', patientId: 'other-patient' }).success, false);
  let writeCalls = 0;
  const deps = makeDeps({
    getMedicalIntakeByAppointment: async () => ({ intake: null, documents: [] }),
    createMedicalIntake: async () => { writeCalls += 1; return { created: true }; },
  });
  await runPatientAiAgent({
    auth: AUTH,
    input: { message: 'Save this medical information', page: 'appointment-detail', appointmentId: 'appt-1', medicalIntakeData: MEDICAL_DRAFT },
    requestId: 'req-no-confirm',
    deps,
  });
  assert.equal(writeCalls, 0);
});

test('confirmed Medical Intake save creates a draft through the existing create-or-update service adapter', async () => {
  let createdInput: unknown;
  const deps = createDefaultAgentDeps(makeServicePorts({
    getMedicalIntakeByAppointment: async (auth) => {
      assert.equal(auth, AUTH);
      return { intake: null, documents: [] };
    },
    createOrUpdateMedicalIntake: async (auth, input) => {
      assert.equal(auth, AUTH);
      createdInput = input;
      return { intake: { status: 'draft' }, created: true };
    },
  }));
  deps.resolvePatientProfile = async () => PROFILE;
  const result = await runPatientAiAgent({
    auth: AUTH,
    input: { message: 'Save my draft', appointmentId: 'appt-1', confirmMedicalIntake: true, medicalIntakeData: MEDICAL_DRAFT },
    requestId: 'req-medical-create',
    deps,
  });
  assert.equal((createdInput as { appointmentId: string }).appointmentId, 'appt-1');
  assert.equal(result.toolData.medicalIntakeSave.created, true);
  assert.equal(result.mode, 'fallback');
});

test('confirmed Medical Intake save updates draft only and blocks submitted or reviewed records', async () => {
  for (const status of ['draft', 'submitted', 'reviewed']) {
    let updateCalls = 0;
    const deps = createDefaultAgentDeps(makeServicePorts({
      getMedicalIntakeByAppointment: async () => ({ intake: { status }, documents: [] }),
      updateMedicalIntake: async (auth, appointmentId) => {
        assert.equal(auth, AUTH);
        assert.equal(appointmentId, 'appt-1');
        updateCalls += 1;
        return { status: 'draft' };
      },
    }));
    deps.resolvePatientProfile = async () => PROFILE;
    const result = await runPatientAiAgent({
      auth: AUTH,
      input: { message: 'Save my draft', appointmentId: 'appt-1', confirmMedicalIntake: true, medicalIntakeData: MEDICAL_DRAFT },
      requestId: `req-medical-${status}`,
      deps,
    });
    assert.equal(updateCalls, status === 'draft' ? 1 : 0);
    if (status !== 'draft') assert.ok(result.toolData.medicalIntakeSave.error);
  }
});

test('raw messages and private records never reach the Patient AI provider call', async () => {
  let providerCalled = false;
  const rawPatientMessage = 'My symptoms are severe; my medication is confidential. Patient Jane Example, appointment appt-secret.';
  const deps = makeDeps({
    runAi: async () => { providerCalled = true; return AI_RESULT; },
  });
  const result = await runPatientAiAgent({
    auth: AUTH,
    input: { message: rawPatientMessage, page: 'appointment-detail', appointmentId: 'appt-secret' },
    requestId: 'req-private',
    deps,
  });
  assert.equal(providerCalled, false);
  assert.equal(result.mode, 'fallback');
});

test('public Patient AI gateway context excludes the user question and private tool facts', async () => {
  let received: Parameters<NonNullable<AgentDeps['runAi']>>[0] | undefined;
  const rawPatientMessage = 'My confidential health details are private (patient Jane Example, 555-0101). Which departments are open?';
  const result = await runPatientAiAgent({
    auth: AUTH,
    input: { message: rawPatientMessage, page: 'book-appointment' },
    requestId: 'req-public-context',
    deps: makeDeps({
      runAi: async (params) => { received = params; return AI_RESULT; },
    }),
  });
  assert.equal(result.mode, 'live');
  assert.equal(received?.task.includes(rawPatientMessage), false);
  assert.deepEqual(received?.facts, []);
  assert.deepEqual(received?.patientAiPublicContext, {
    intents: ['departments', 'doctors', 'availability'],
    page: 'book-appointment',
    activeDepartmentCount: 2,
    activeDoctorCount: 1,
    availableSlots: [],
  });
});
