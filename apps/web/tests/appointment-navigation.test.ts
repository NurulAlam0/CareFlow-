import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { runAppointmentNavigationAgent } from '../src/server/modules/ai/agents/appointment-navigation.service';
import type { AuthContext } from '../src/server/auth/authenticate';
import type { AgentDeps } from '../src/server/modules/ai/agents/appointment-navigation.service';
import type { AppointmentNavigationInput } from '../src/server/modules/ai/agents/appointment-navigation.validation';

const AUTH: AuthContext = { userId: 'user-patient-1', role: 'patient', status: 'active' };

const BASE_INPUT: AppointmentNavigationInput = {
  departmentId: 'dept-1',
  date: '2027-06-16',
  timePreference: 'afternoon',
};

// Slot times are UTC. Hospital timezone is Asia/Dhaka (UTC+6).
// Morning window: 06:00-12:00 Dhaka = 00:00-06:00 UTC
// Afternoon window: 12:00-18:00 Dhaka = 06:00-12:00 UTC
// Evening window: 18:00-22:00 Dhaka = 12:00-16:00 UTC
const SLOTS: Array<{ _id: string; startsAt: string; endsAt: string }> = [
  { _id: 'slot-1', startsAt: '2027-06-16T02:30:00Z', endsAt: '2027-06-16T02:45:00Z' }, // 08:30 Dhaka = morning
  { _id: 'slot-2', startsAt: '2027-06-16T07:30:00Z', endsAt: '2027-06-16T07:45:00Z' }, // 13:30 Dhaka = afternoon
  { _id: 'slot-3', startsAt: '2027-06-16T10:00:00Z', endsAt: '2027-06-16T10:15:00Z' }, // 16:00 Dhaka = afternoon (not evening)
];

const AI_RESULT = {
  mode: 'live' as const,
  output: {
    summary: 'Two afternoon slots match.',
    suggestions: [{ text: 'Choose 13:30.', evidenceIds: ['E2'] }],
  },
  provider: 'openrouter',
  model: 'openrouter/free',
  evidence: [{ id: 'E1', text: 'fact 1' }, { id: 'E2', text: 'fact 2' }, { id: 'E3', text: 'fact 3' }],
  generatedAt: '2027-06-16T10:00:00Z',
};

function makeDeps(overrides: Partial<AgentDeps> = {}): AgentDeps {
  return {
    findDepartment: async () => ({ _id: 'dept-1', name: 'Cardiology', isActive: true }),
    findDoctor: async () => ({
      _id: 'doc-1',
      doctorCode: 'Dr. Ahmed',
      departmentIds: ['dept-1'],
      isActive: true,
    }),
    findDoctorsInDepartment: async () => [
      { _id: 'doc-1', doctorCode: 'Dr. Ahmed', userId: { role: 'doctor', status: 'active' }, isActive: true },
    ],
    listAvailableSlots: async () => ({ items: SLOTS }),
    runAi: async () => AI_RESULT,
    ...overrides,
  };
}

afterEach(() => {});

test('patient can call the agent and receives validated suggestions', async () => {
  const deps = makeDeps();
  const result = await runAppointmentNavigationAgent({
    auth: AUTH,
    input: BASE_INPUT,
    requestId: 'req-1',
    deps,
  });
  assert.equal(result.mode, 'live');
  assert.equal(result.provider, 'openrouter');
  assert.equal(result.output.summary, 'Two afternoon slots match.');
  // Afternoon filter keeps slot-2 (E1) and slot-3 (E2). AI references E2 -> slot-3.
  assert.deepEqual(result.output.suggestions, [{ text: 'Choose 13:30.', evidenceIds: ['E2'], slots: [SLOTS[2]] }]);
  assert.equal(result.slots.length, 2);
});

test('inactive department is rejected', async () => {
  const deps = makeDeps({ findDepartment: async () => ({ _id: 'dept-1', name: 'Cardiology', isActive: false }) });
  await assert.rejects(
    () => runAppointmentNavigationAgent({ auth: AUTH, input: BASE_INPUT, requestId: 'req-1', deps }),
    (error: any) => error.statusCode === 404,
  );
});

test('doctor not in department is rejected', async () => {
  const deps = makeDeps({
    findDoctor: async () => ({
      _id: 'doc-2',
      doctorCode: 'Dr. Khan',
      departmentIds: ['dept-2'],
      isActive: true,
    }),
  });
  await assert.rejects(
    () => runAppointmentNavigationAgent({
      auth: AUTH,
      input: { ...BASE_INPUT, doctorId: 'doc-2' },
      requestId: 'req-1',
      deps,
    }),
    (error: any) => error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
});

test('inactive doctor is rejected', async () => {
  const deps = makeDeps({
    findDoctor: async () => ({
      _id: 'doc-1',
      doctorCode: 'Dr. Ahmed',
      departmentIds: ['dept-1'],
      isActive: false,
    }),
  });
  await assert.rejects(
    () => runAppointmentNavigationAgent({
      auth: AUTH,
      input: { ...BASE_INPUT, doctorId: 'doc-1' },
      requestId: 'req-1',
      deps,
    }),
    (error: any) => error.statusCode === 404,
  );
});

test('morning preference filters slots', async () => {
  const deps = makeDeps({ findDoctor: async () => ({ _id: 'doc-1', doctorCode: 'Dr. Ahmed', departmentIds: ['dept-1'], isActive: true }) });
  const result = await runAppointmentNavigationAgent({
    auth: AUTH,
    input: { ...BASE_INPUT, doctorId: 'doc-1', timePreference: 'morning' },
    requestId: 'req-1',
    deps,
  });
  // Only slot-1 (02:30 UTC = 08:30 Dhaka) falls in morning window (06:00-12:00 Dhaka)
  assert.equal(result.slots.length, 1);
  assert.equal(result.slots[0]._id, 'slot-1');
});

test('afternoon preference filters slots', async () => {
  const deps = makeDeps({ findDoctor: async () => ({ _id: 'doc-1', doctorCode: 'Dr. Ahmed', departmentIds: ['dept-1'], isActive: true }) });
  const result = await runAppointmentNavigationAgent({
    auth: AUTH,
    input: { ...BASE_INPUT, doctorId: 'doc-1', timePreference: 'afternoon' },
    requestId: 'req-1',
    deps,
  });
  // slot-2 (07:30 UTC = 13:30 Dhaka) and slot-3 (10:00 UTC = 16:00 Dhaka) are afternoon
  assert.equal(result.slots.length, 2);
});

test('evening preference returns no slots', async () => {
  const deps = makeDeps({ findDoctor: async () => ({ _id: 'doc-1', doctorCode: 'Dr. Ahmed', departmentIds: ['dept-1'], isActive: true }) });
  const result = await runAppointmentNavigationAgent({
    auth: AUTH,
    input: { ...BASE_INPUT, doctorId: 'doc-1', timePreference: 'evening' },
    requestId: 'req-1',
    deps,
  });
  // No slots fall in evening window (18:00-22:00 Dhaka = 12:00-16:00 UTC)
  assert.equal(result.slots.length, 0);
  assert.equal(result.output.summary, 'No matching records.');
});

test('no available slots means no provider call', async () => {
  let aiCalled = false;
  const deps = makeDeps({
    findDoctor: async () => ({ _id: 'doc-1', doctorCode: 'Dr. Ahmed', departmentIds: ['dept-1'], isActive: true }),
    listAvailableSlots: async () => ({ items: [] }),
    runAi: async () => { aiCalled = true; return AI_RESULT; },
  });
  const result = await runAppointmentNavigationAgent({ auth: AUTH, input: BASE_INPUT, requestId: 'req-1', deps });
  assert.equal(aiCalled, false);
  assert.equal(result.mode, 'fallback');
  assert.equal(result.output.summary, 'No matching records.');
});

test('unknown evidence IDs in AI response are rejected with fallback', async () => {
  const deps = makeDeps({
    findDoctor: async () => ({ _id: 'doc-1', doctorCode: 'Dr. Ahmed', departmentIds: ['dept-1'], isActive: true }),
    runAi: async () => ({
      mode: 'live',
      output: { summary: 'x', suggestions: [{ text: 'y', evidenceIds: ['E99'] }] },
      provider: 'openrouter',
      model: 'm',
      evidence: [],
      generatedAt: '2027-06-16T10:00:00Z',
    }),
  });
  const result = await runAppointmentNavigationAgent({ auth: AUTH, input: BASE_INPUT, requestId: 'req-1', deps });
  assert.equal(result.mode, 'fallback');
  assert.equal(result.output.summary, 'AI unavailable — showing verified records.');
});

test('provider failure returns fallback and does not throw', async () => {
  const deps = makeDeps({
    findDoctor: async () => ({ _id: 'doc-1', doctorCode: 'Dr. Ahmed', departmentIds: ['dept-1'], isActive: true }),
    runAi: async () => { throw new Error('network down'); },
  });
  const result = await runAppointmentNavigationAgent({ auth: AUTH, input: BASE_INPUT, requestId: 'req-1', deps });
  assert.equal(result.mode, 'fallback');
  assert.equal(result.output.summary, 'AI unavailable — showing verified records.');
});

test('no fabricated slot information — suggestions only reference real slots', async () => {
  const deps = makeDeps({
    findDoctor: async () => ({ _id: 'doc-1', doctorCode: 'Dr. Ahmed', departmentIds: ['dept-1'], isActive: true }),
    runAi: async () => ({
      mode: 'live',
      output: { summary: 'x', suggestions: [{ text: 'Fake slot', evidenceIds: ['E99'] }] },
      provider: 'openrouter',
      model: 'm',
      evidence: [],
      generatedAt: '2027-06-16T10:00:00Z',
    }),
  });
  const result = await runAppointmentNavigationAgent({ auth: AUTH, input: BASE_INPUT, requestId: 'req-1', deps });
  // Unknown evidence ID triggers fallback, so no fake slot is exposed
  assert.equal(result.mode, 'fallback');
});

test('facts sent to AI contain no patient identity or medical data', async () => {
  let sentFacts: any = null;
  const deps = makeDeps({
    findDoctor: async () => ({ _id: 'doc-1', doctorCode: 'Dr. Ahmed', departmentIds: ['dept-1'], isActive: true }),
    runAi: async (params) => { sentFacts = params.facts; return AI_RESULT; },
  });
  await runAppointmentNavigationAgent({ auth: AUTH, input: BASE_INPUT, requestId: 'req-1', deps });
  const factsText = JSON.stringify(sentFacts);
  assert.ok(!factsText.includes('user-patient-1'));
  assert.ok(!factsText.includes('patient'));
  assert.ok(!factsText.includes('symptom'));
  assert.ok(!factsText.includes('diagnosis'));
  assert.ok(!factsText.includes('prescription'));
  assert.ok(!factsText.includes('medical'));
  assert.ok(factsText.includes('Cardiology'));
  assert.ok(factsText.includes('2027-06-16'));
});

test('agent never books — result contains only read-only data', async () => {
  const deps = makeDeps({
    findDoctor: async () => ({ _id: 'doc-1', doctorCode: 'Dr. Ahmed', departmentIds: ['dept-1'], isActive: true }),
  });
  const result = await runAppointmentNavigationAgent({ auth: AUTH, input: BASE_INPUT, requestId: 'req-1', deps });
  // Agent result contains only read-only data, no booking references
  assert.ok(!result.output.summary.includes('booked'));
  assert.ok(!result.output.summary.includes('appointment created'));
  assert.equal(result.slots.length, 2);
});

test('unknown time preference → no filtering', async () => {
  const deps = makeDeps({
    findDoctor: async () => ({ _id: 'doc-1', doctorCode: 'Dr. Ahmed', departmentIds: ['dept-1'], isActive: true }),
  });
  const result = await runAppointmentNavigationAgent({
    auth: AUTH,
    input: { ...BASE_INPUT, doctorId: 'doc-1', timePreference: 'midnight' as any },
    requestId: 'req-1',
    deps,
  });
  assert.equal(result.slots.length, 3);
});
