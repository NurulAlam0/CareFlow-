import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { runReceptionQueueBriefAgent } from '../src/server/modules/ai/agents/reception-queue-brief.service';
import type { AuthContext } from '../src/server/auth/authenticate';
import type { AgentDeps, WaitingAppointment } from '../src/server/modules/ai/agents/reception-queue-brief.service';
import type { ReceptionQueueBriefInput } from '../src/server/modules/ai/agents/reception-queue-brief.validation';

const AUTH: AuthContext = { userId: 'user-receptionist-1', role: 'receptionist', status: 'active' };

const BASE_INPUT: ReceptionQueueBriefInput = {
  date: '2027-06-16',
};

// FIXED_NOW = 10:30 Dhaka = 04:30 UTC (hospital timezone Asia/Dhaka = UTC+6)
const FIXED_NOW = new Date('2027-06-16T04:30:00Z');

// APPOINTMENTS (all for 2027-06-16):
// appt-1: WAITING, checked in 09:00 Dhaka -> waited 90 min by 10:30 Dhaka
// appt-2: NOT_CHECKED_IN, booked 09:30 Dhaka -> waited 60 min by 10:30 Dhaka
// appt-3: WAITING, checked in 10:15 Dhaka -> waited 15 min by 10:30 Dhaka
const APPOINTMENTS: WaitingAppointment[] = [
  {
    _id: 'appt-1',
    appointmentDate: '2027-06-16',
    queueStatus: 'WAITING',
    createdAt: '2027-06-16T02:00:00Z', // 08:00 Dhaka
    checkedInAt: '2027-06-16T03:00:00Z', // 09:00 Dhaka
    doctorId: { _id: 'doc-1', doctorCode: 'Dr. Ahmed', departmentIds: ['dept-1'] },
  },
  {
    _id: 'appt-2',
    appointmentDate: '2027-06-16',
    queueStatus: 'NOT_CHECKED_IN',
    createdAt: '2027-06-16T03:30:00Z', // 09:30 Dhaka
    checkedInAt: null,
    doctorId: { _id: 'doc-1', doctorCode: 'Dr. Ahmed', departmentIds: ['dept-1'] },
  },
  {
    _id: 'appt-3',
    appointmentDate: '2027-06-16',
    queueStatus: 'WAITING',
    createdAt: '2027-06-16T04:00:00Z', // 10:00 Dhaka
    checkedInAt: '2027-06-16T04:15:00Z', // 10:15 Dhaka
    doctorId: { _id: 'doc-2', doctorCode: 'Dr. Khan', departmentIds: ['dept-2'] },
  },
];

const DEPARTMENTS = [
  { _id: 'dept-1', name: 'Cardiology', isActive: true },
  { _id: 'dept-2', name: 'Neurology', isActive: true },
];

const AI_RESULT = {
  mode: 'live' as const,
  output: {
    summary: 'Three patients waiting; longest wait is one hour.',
    suggestions: [{ text: 'Call Dr. Khan next.', evidenceIds: ['E3'] }],
  },
  provider: 'openrouter',
  model: 'openrouter/free',
  evidence: [
    { id: 'E1', text: 'fact 1' },
    { id: 'E2', text: 'fact 2' },
    { id: 'E3', text: 'fact 3' },
  ],
  generatedAt: '2027-06-16T04:30:00Z',
};

function makeDeps(overrides: Partial<AgentDeps> = {}): AgentDeps {
  return {
    now: () => FIXED_NOW,
    listWaitingAppointments: async () => APPOINTMENTS,
    findDepartments: async () => DEPARTMENTS,
    runAi: async () => AI_RESULT,
    ...overrides,
  };
}

afterEach(() => {});

test('receptionist can call the agent and receives validated suggestions', async () => {
  const deps = makeDeps();
  const result = await runReceptionQueueBriefAgent({
    auth: AUTH,
    input: BASE_INPUT,
    requestId: 'req-1',
    deps,
  });
  assert.equal(result.mode, 'live');
  assert.equal(result.provider, 'openrouter');
  assert.equal(result.waitingCount, 3);
  assert.equal(result.longestWaitMinutes, 90); // appt-1 checked in at 09:00 Dhaka
  assert.equal(result.output.summary, 'Three patients waiting; longest wait is one hour.');
  assert.equal(result.doctorWorkload.length, 2);
  assert.equal(result.departmentWorkload.length, 2);
});

test('aggregate queue data is correct', async () => {
  const deps = makeDeps();
  const result = await runReceptionQueueBriefAgent({
    auth: AUTH,
    input: BASE_INPUT,
    requestId: 'req-1',
    deps,
  });
  assert.equal(result.waitingCount, 3);
  assert.equal(result.longestWaitMinutes, 90);
  const ahmed = result.doctorWorkload.find((d) => d.doctorCode === 'Dr. Ahmed');
  const khan = result.doctorWorkload.find((d) => d.doctorCode === 'Dr. Khan');
  assert.equal(ahmed?.waitingCount, 2);
  assert.equal(khan?.waitingCount, 1);
});

test('department workload aggregates are correct', async () => {
  const deps = makeDeps();
  const result = await runReceptionQueueBriefAgent({
    auth: AUTH,
    input: BASE_INPUT,
    requestId: 'req-1',
    deps,
  });
  const cardiology = result.departmentWorkload.find((d) => d.departmentName === 'Cardiology');
  const neurology = result.departmentWorkload.find((d) => d.departmentName === 'Neurology');
  assert.equal(cardiology?.waitingCount, 2);
  assert.equal(neurology?.waitingCount, 1);
});

test('waiting duration is calculated from check-in time for WAITING patients', async () => {
  const deps = makeDeps();
  const result = await runReceptionQueueBriefAgent({
    auth: AUTH,
    input: BASE_INPUT,
    requestId: 'req-1',
    deps,
  });
  // appt-1: checked in 09:00 Dhaka -> 90 min wait
  // appt-2: not checked in, booked 09:30 Dhaka -> 60 min wait
  // appt-3: checked in 10:15 Dhaka -> 15 min wait
  assert.equal(result.longestWaitMinutes, 90);
});

test('no waiting data means no provider call', async () => {
  let aiCalled = false;
  const deps = makeDeps({
    listWaitingAppointments: async () => [],
    runAi: async () => { aiCalled = true; return AI_RESULT; },
  });
  const result = await runReceptionQueueBriefAgent({
    auth: AUTH,
    input: BASE_INPUT,
    requestId: 'req-1',
    deps,
  });
  assert.equal(aiCalled, false);
  assert.equal(result.mode, 'fallback');
  assert.equal(result.waitingCount, 0);
  assert.equal(result.longestWaitMinutes, 0);
  assert.equal(result.output.summary, 'No matching records.');
});

test('unknown evidence IDs in AI response are rejected with fallback', async () => {
  const deps = makeDeps({
    runAi: async () => ({
      mode: 'live',
      output: { summary: 'x', suggestions: [{ text: 'y', evidenceIds: ['E99'] }] },
      provider: 'openrouter',
      model: 'm',
      evidence: [],
      generatedAt: '2027-06-16T04:30:00Z',
    }),
  });
  const result = await runReceptionQueueBriefAgent({
    auth: AUTH,
    input: BASE_INPUT,
    requestId: 'req-1',
    deps,
  });
  assert.equal(result.mode, 'fallback');
  assert.equal(result.output.summary, 'AI unavailable — showing verified records.');
});

test('provider failure returns fallback and does not throw', async () => {
  const deps = makeDeps({
    runAi: async () => { throw new Error('network down'); },
  });
  const result = await runReceptionQueueBriefAgent({
    auth: AUTH,
    input: BASE_INPUT,
    requestId: 'req-1',
    deps,
  });
  assert.equal(result.mode, 'fallback');
  assert.equal(result.output.summary, 'AI unavailable — showing verified records.');
  assert.equal(result.waitingCount, 3);
  assert.equal(result.longestWaitMinutes, 90);
});

test('no patient information leakage in facts sent to AI', async () => {
  let sentFacts: any = null;
  const deps = makeDeps({
    runAi: async (params) => { sentFacts = params.facts; return AI_RESULT; },
  });
  await runReceptionQueueBriefAgent({ auth: AUTH, input: BASE_INPUT, requestId: 'req-1', deps });
  const factsText = JSON.stringify(sentFacts);
  // No patient identifiers (appointment IDs, patient IDs, etc.)
  assert.ok(!factsText.includes('appt-1'));
  assert.ok(!factsText.includes('appt-2'));
  assert.ok(!factsText.includes('appt-3'));
  assert.ok(!factsText.includes('symptom'));
  assert.ok(!factsText.includes('diagnosis'));
  assert.ok(!factsText.includes('prescription'));
  assert.ok(!factsText.includes('medical history'));
  // Aggregate doctor/department data is fine
  assert.ok(factsText.includes('Dr. Ahmed'));
  assert.ok(factsText.includes('Dr. Khan'));
  assert.ok(factsText.includes('2027-06-16'));
});

test('agent never mutates queue records — result contains only read-only aggregates', async () => {
  const deps = makeDeps();
  const result = await runReceptionQueueBriefAgent({
    auth: AUTH,
    input: BASE_INPUT,
    requestId: 'req-1',
    deps,
  });
  assert.equal(result.waitingCount, 3);
  assert.equal(result.longestWaitMinutes, 90);
  assert.ok(!result.output.summary.includes('called'));
  assert.ok(!result.output.summary.includes('checked in'));
  assert.ok(!result.output.summary.includes('status changed'));
  assert.ok(!result.output.summary.includes('queue updated'));
});

test('evidence IDs are server-generated and sequential', async () => {
  let sentEvidenceIds: string[] = [];
  const deps = makeDeps({
    runAi: async (params) => { sentEvidenceIds = params.evidenceIds; return AI_RESULT; },
  });
  const result = await runReceptionQueueBriefAgent({
    auth: AUTH,
    input: BASE_INPUT,
    requestId: 'req-1',
    deps,
  });
  // 2 base facts + 2 doctor facts + 2 dept facts + 1 threshold warning = 7
  assert.equal(sentEvidenceIds.length, 7);
  assert.ok(sentEvidenceIds.every((id, i) => id === `E${i + 1}`));
  assert.equal(result.evidence[0].id, 'E1');
});

test('operational threshold warning is included when longest wait exceeds threshold', async () => {
  let sentFacts: any = null;
  const deps = makeDeps({
    runAi: async (params) => { sentFacts = params.facts; return AI_RESULT; },
  });
  await runReceptionQueueBriefAgent({ auth: AUTH, input: BASE_INPUT, requestId: 'req-1', deps });
  const factsText = JSON.stringify(sentFacts);
  // longestWaitMinutes = 90 >= 30 threshold
  assert.ok(factsText.includes('Operational warning'));
  assert.ok(factsText.includes('90 minutes'));
  assert.ok(factsText.includes('30 minutes'));
});
