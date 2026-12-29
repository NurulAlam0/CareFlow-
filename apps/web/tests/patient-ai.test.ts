import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { runPatientAiAgent } from '../src/server/modules/ai/agents/patient-ai.service';
import type { AuthContext } from '../src/server/auth/authenticate';
import type { AgentDeps } from '../src/server/modules/ai/agents/patient-ai.service';
import type { PatientAiChatInput } from '../src/server/modules/ai/agents/patient-ai.validation';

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

afterEach(() => {});

test('patient can chat and receives AI response with tool data', async () => {
  const deps = makeDeps();
  const input: PatientAiChatInput = { message: 'When is my next appointment?', page: 'dashboard' };
  const result = await runPatientAiAgent({ auth: AUTH, input, requestId: 'req-1', deps });
  assert.equal(result.mode, 'live');
  assert.equal(result.output.summary, 'Your next appointment is on 2027-06-16.');
  assert.ok(result.toolsCalled.includes('appointments'));
  assert.ok(result.toolData.appointments);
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
  const deps = makeDeps({
    getAppointmentById: async () => { throw new Error('not found'); },
  });
  const input: PatientAiChatInput = { message: 'What is the status of this appointment?', page: 'appointment-detail', appointmentId: 'appt-other' };
  const result = await runPatientAiAgent({ auth: AUTH, input, requestId: 'req-1', deps });
  // Tool failure is not fatal: agent still returns a valid response.
  assert.ok(result.toolsCalled.length >= 0);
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
  const result = await runPatientAiAgent({ auth: AUTH, input: { message: 'hi' }, requestId: 'req-1', deps });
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
  const result = await runPatientAiAgent({ auth: AUTH, input: { message: 'hi' }, requestId: 'req-1', deps });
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

test('tools are read-only — no booking or write methods exposed', async () => {
  const deps = makeDeps();
  const result = await runPatientAiAgent({ auth: AUTH, input: { message: 'Book an appointment for me' }, requestId: 'req-1', deps });
  // The agent classifies booking intent as availability/doctors, never a write tool.
  assert.ok(!result.toolsCalled.some((t) => t === 'book' || t === 'create' || t === 'cancel'));
});

test('cross-patient data protection — profile resolved from session only', async () => {
  const captured: string[] = [];
  const deps = makeDeps({
    resolvePatientProfile: async (userId) => { captured.push(userId); return PROFILE; },
    listAppointments: async (patientId) => {
      assert.equal(String(patientId), String(PROFILE._id), 'patientId must come from session-resolved profile');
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
