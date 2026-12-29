import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { resetAiEnvForTesting } from '../src/server/modules/ai/ai.config';
import { aiEnv } from '../src/server/modules/ai/ai.config';
import { runAI } from '../src/server/modules/ai/ai.service';
import { complete, ProviderError } from '../src/server/modules/ai/gateway';
import { cacheClear, cacheKey, reserveQuota, utcDateString, type QuotaCollection } from '../src/server/modules/ai/quota';
import { type Evidence, AiOutputSchema } from '../src/server/modules/ai/ai.validation';

type EvidenceInput = { id: string; text: string };

const FACTS: EvidenceInput[] = [
  { id: 'E1', text: 'Cardiology: 2 available slots on 2027-06-16 at 14:30 and 16:00.' },
  { id: 'E2', text: 'Neurology: 1 available slot on 2027-06-17 at 10:00.' },
];

const OK_COMPLETE = async (): Promise<{ text: string; provider: string; model: string }> => ({
  text: '{"summary":"Two slots match.","suggestions":[{"text":"Choose 14:30.","evidenceIds":["E1"]}]}',
  provider: 'openrouter',
  model: 'openrouter/free',
});

function env(overrides: Record<string, string>): void {
  resetAiEnvForTesting();
  for (const [key, value] of Object.entries(overrides)) process.env[key] = value;
}

function enabledEnv(): void {
  env({
    AI_AGENTS_ENABLED: 'true',
    AI_PROVIDER: 'openrouter',
    AI_MODEL: 'openrouter/free',
    AI_TIMEOUT_MS: '8000',
    AI_MAX_OUTPUT_TOKENS: '450',
    AI_PER_USER_DAILY_LIMIT: '5',
    AI_GLOBAL_DAILY_LIMIT: '30',
    OPENROUTER_API_KEY: 'sk-test-secret-key',
  });
}

function makeQuotaFake(): QuotaCollection & { counts(): Map<string, number> } {
  const store = new Map<string, { count: number }>();
  return {
    findOneAndUpdate: async (filter: unknown, update: unknown, _options: unknown) => {
      const f = filter as { userId?: string | null; date?: string; count?: { $lt?: number } };
      const key = `${String(f.userId ?? 'null')}|${String(f.date ?? '')}`;
      let entry = store.get(key);
      if (!entry) { entry = { count: 0 }; store.set(key, entry); }
      const u = update as { $inc?: { count?: number } };
      if (u.$inc) {
        const max = f.count?.['$lt'] ?? Number.MAX_SAFE_INTEGER;
        if (entry.count < max) { entry.count += 1; return { count: entry.count }; }
        return null;
      }
      return { count: entry.count };
    },
    counts: () => store,
  } as unknown as QuotaCollection & { counts(): Map<string, number> };
}

function makeRunFake() {
  const stored: unknown[] = [];
  return {
    create: async (docs: unknown[]) => { stored.push(...docs); },
    stored,
  };
}

afterEach(() => {
  cacheClear();
  resetAiEnvForTesting();
});

test('ai disabled: fallback without provider calls', async () => {
  env({ AI_AGENTS_ENABLED: 'false', AI_PROVIDER: 'openrouter', AI_MODEL: 'openrouter/free', OPENROUTER_API_KEY: 'sk-secret-key' });
  let providerCalled = false;
  const result = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1', 'E2'], userId: 'user-1',
    deps: {
      completeFn: async () => { providerCalled = true; throw new Error('must not be called'); },
      quotaCollection: makeQuotaFake(),
      runCollection: makeRunFake(),
    },
  });
  assert.equal(providerCalled, false);
  assert.equal(result.mode, 'fallback');
  assert.equal(result.output.summary, 'AI unavailable — showing verified records.');
  assert.equal(result.provider, undefined);
  assert.equal(result.model, undefined);
  assert.equal(result.evidence.length, 2);
});

test('successful provider response returns validated structured output', async () => {
  enabledEnv();
  let sentData: string | null = null;
  const result = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1', 'E2'], userId: 'user-1',
    deps: {
      completeFn: async (_system, data) => { sentData = data; return OK_COMPLETE(); },
      quotaCollection: makeQuotaFake(),
      runCollection: makeRunFake(),
    },
  });
  assert.equal(result.mode, 'live');
  assert.equal(result.output.summary, 'Two slots match.');
  assert.deepEqual(result.output.suggestions, [{ text: 'Choose 14:30.', evidenceIds: ['E1'] }]);
  assert.equal(result.provider, 'openrouter');
  assert.equal(result.model, 'openrouter/free');
  assert.equal(result.evidence.length, 2);
  // facts sent to provider are bounded and valid JSON
  const payload = JSON.parse(sentData!);
  assert.ok(Array.isArray(payload.facts) && payload.facts.length === 2);
  assert.equal(payload.facts[0].text.length, FACTS[0].text.length);
  AiOutputSchema.parse(result.output);
});

test('Patient AI provider boundary drops raw prompts, private facts and caller-supplied instructions', async () => {
  enabledEnv();
  const outbound: Array<{ system: string; data: string }> = [];
  const rawMessage = 'Jane Example reports severe symptoms; appointment appt-private-123.';
  const privateFact = 'Jane Example, diagnosis and prescription details.';
  const result = await runAI({
    agent: 'patient-ai',
    task: rawMessage,
    system: rawMessage,
    facts: [{ id: 'PRIVATE-ID', text: privateFact }],
    evidenceIds: ['PRIVATE-ID'],
    userId: 'patient-user-private',
    patientAiPublicContext: {
      intents: ['departments'],
      page: 'book-appointment',
      activeDepartmentCount: 2,
    },
    deps: {
      completeFn: async (system, data) => {
        outbound.push({ system, data });
        return OK_COMPLETE();
      },
      quotaCollection: makeQuotaFake(),
      runCollection: makeRunFake(),
    },
  });
  assert.equal(result.mode, 'live');
  assert.equal(outbound.length, 1);
  const wirePayload = `${outbound[0].system}\n${outbound[0].data}`;
  const providerData = JSON.parse(outbound[0].data);
  const providerTask = JSON.parse(providerData.task);
  assert.ok(!wirePayload.includes(rawMessage));
  assert.ok(!wirePayload.includes(privateFact));
  assert.ok(!wirePayload.includes('PRIVATE-ID'));
  assert.ok(!wirePayload.includes('appt-private-123'));
  assert.ok(!wirePayload.includes('patient-user-private'));
  assert.ok(wirePayload.includes('Active departments listed: 2.'));
  assert.deepEqual(providerTask, { intents: ['departments'], page: 'book-appointment' });
});

test('Patient AI preserves AI-disabled fallback without provider calls', async () => {
  env({ AI_AGENTS_ENABLED: 'false', AI_PROVIDER: 'openrouter', AI_MODEL: 'openrouter/free', OPENROUTER_API_KEY: 'sk-test-key' });
  let providerCalled = false;
  const result = await runAI({
    agent: 'patient-ai',
    task: 'raw symptoms and patient message',
    system: 'caller instructions',
    facts: [{ id: 'E1', text: 'private medical details' }],
    evidenceIds: ['E1'],
    userId: 'patient-user-1',
    patientAiPublicContext: {
      intents: ['departments'],
      activeDepartmentCount: 1,
    },
    deps: {
      completeFn: async () => { providerCalled = true; return OK_COMPLETE(); },
      quotaCollection: makeQuotaFake(),
      runCollection: makeRunFake(),
    },
  });
  assert.equal(providerCalled, false);
  assert.equal(result.mode, 'fallback');
  assert.deepEqual(result.evidence, [{ id: 'E1', text: 'Active departments listed: 1.' }]);
});

test('Patient AI rejects untyped provider context without calling provider', async () => {
  enabledEnv();
  let providerCalled = false;
  const result = await runAI({
    agent: 'patient-ai',
    task: 'raw patient text',
    system: 'raw patient text',
    facts: [{ id: 'E1', text: 'private medical details' }],
    evidenceIds: ['E1'],
    userId: 'patient-user-1',
    patientAiPublicContext: { intents: ['appointments'], appointmentId: 'appt-private' },
    deps: {
      completeFn: async () => { providerCalled = true; return OK_COMPLETE(); },
      quotaCollection: makeQuotaFake(),
      runCollection: makeRunFake(),
    },
  });
  assert.equal(providerCalled, false);
  assert.equal(result.mode, 'fallback');
});

test('empty facts never call the provider', async () => {
  enabledEnv();
  let providerCalled = false;
  const result = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: [], evidenceIds: [], userId: 'user-1',
    deps: {
      completeFn: async () => { providerCalled = true; throw new Error('must not be called'); },
      quotaCollection: makeQuotaFake(),
      runCollection: makeRunFake(),
    },
  });
  assert.equal(providerCalled, false);
  assert.equal(result.mode, 'fallback');
  assert.equal(result.output.summary, 'No matching records.');
  assert.equal(result.evidence.length, 0);
});

test('provider failure returns fallback and does not throw', async () => {
  enabledEnv();
  const result = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1', 'E2'], userId: 'user-1',
    deps: {
      completeFn: async () => { throw new Error('network down'); },
      quotaCollection: makeQuotaFake(),
      runCollection: makeRunFake(),
    },
  });
  assert.equal(result.mode, 'fallback');
  assert.equal(result.output.summary, 'AI unavailable — showing verified records.');
});

test('provider timeout returns fallback', async () => {
  enabledEnv();
  // Fetcher that never resolves; AbortSignal.timeout fires after 50 ms.
  const result = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1', 'E2'], userId: 'user-1',
    deps: {
      completeFn: async (_system, _data) => complete(_system, _data, { 
        fetcher: async () => new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 50)),
        timeoutMs: 50,
      }),
      quotaCollection: makeQuotaFake(),
      runCollection: makeRunFake(),
    },
  });
  assert.equal(result.mode, 'fallback');
});

test('invalid provider JSON returns fallback', async () => {
  enabledEnv();
  const result = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1', 'E2'], userId: 'user-1',
    deps: {
      completeFn: async () => ({ text: 'not json at all', provider: 'openrouter', model: 'm' }),
      quotaCollection: makeQuotaFake(),
      runCollection: makeRunFake(),
    },
  });
  assert.equal(result.mode, 'fallback');
});

test('output missing required schema fields returns fallback', async () => {
  enabledEnv();
  const result = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1', 'E2'], userId: 'user-1',
    deps: {
      completeFn: async () => ({ text: '{"summary":"hello"}', provider: 'openrouter', model: 'm' }),
      quotaCollection: makeQuotaFake(),
      runCollection: makeRunFake(),
    },
  });
  assert.equal(result.mode, 'fallback');
});

test('unknown evidence ID returns fallback', async () => {
  enabledEnv();
  const result = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1', 'E2'], userId: 'user-1',
    deps: {
      completeFn: async () => ({
        text: '{"summary":"x","suggestions":[{"text":"y","evidenceIds":["E99"]}]}',
        provider: 'openrouter',
        model: 'm',
      }),
      quotaCollection: makeQuotaFake(),
      runCollection: makeRunFake(),
    },
  });
  assert.equal(result.mode, 'fallback');
});

test('missing API key returns fallback without provider call', async () => {
  env({ AI_AGENTS_ENABLED: 'true', AI_PROVIDER: 'openrouter', AI_MODEL: 'openrouter/free', OPENROUTER_API_KEY: '' });
  let providerCalled = false;
  const result = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1', 'E2'], userId: 'user-1',
    deps: {
      completeFn: async () => { providerCalled = true; throw new Error('no'); },
      quotaCollection: makeQuotaFake(),
      runCollection: makeRunFake(),
    },
  });
  assert.equal(providerCalled, false);
  assert.equal(result.mode, 'fallback');
});

test('reserveQuota allows limit claims then rejects', async () => {
  const quota = makeQuotaFake();
  const now = Date.now();
  for (let i = 0; i < 3; i += 1) await reserveQuota('u1', 3, { collection: quota, now });
  let threw = false;
  try { await reserveQuota('u1', 3, { collection: quota, now }); } catch (error) {
    threw = true;
    assert.equal((error as { code?: string }).code, 'QUOTA_EXCEEDED');
    assert.equal((error as { statusCode?: number }).statusCode, 429);
  }
  assert.equal(threw, true);
  // Different user bucket is unaffected.
  await reserveQuota('u2', 3, { collection: quota, now });
});

test('per-user daily quota enforced', async () => {
  env({ ...Object.fromEntries([
    ['AI_AGENTS_ENABLED', 'true'], ['AI_PROVIDER', 'openrouter'], ['AI_MODEL', 'openrouter/free'],
    ['AI_PER_USER_DAILY_LIMIT', '1'], ['AI_GLOBAL_DAILY_LIMIT', '100'], ['OPENROUTER_API_KEY', 'sk-key'],
  ]) as Record<string, string> });
  const quota = makeQuotaFake();
  const runs = makeRunFake();
  const first = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1'], userId: 'u1',
    deps: { completeFn: OK_COMPLETE, quotaCollection: quota, runCollection: runs },
  });
  assert.equal(first.mode, 'live');
  const second = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1'], userId: 'u1',
    deps: { completeFn: OK_COMPLETE, quotaCollection: quota, runCollection: runs },
  });
  assert.equal(second.mode, 'fallback');
  assert.equal(second.output.summary, 'AI unavailable — showing verified records.');
  // One successful run record + one quota-exceeded run record = 2 audit records.
  assert.equal(runs.stored.length, 2);
});

test('global daily quota enforced across users', async () => {
  env({ ...Object.fromEntries([
    ['AI_AGENTS_ENABLED', 'true'], ['AI_PROVIDER', 'openrouter'], ['AI_MODEL', 'openrouter/free'],
    ['AI_PER_USER_DAILY_LIMIT', '100'], ['AI_GLOBAL_DAILY_LIMIT', '1'], ['OPENROUTER_API_KEY', 'sk-key'],
  ]) as Record<string, string> });
  const quota = makeQuotaFake();
  const first = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1'], userId: 'u1',
    deps: { completeFn: OK_COMPLETE, quotaCollection: quota, runCollection: makeRunFake() },
  });
  assert.equal(first.mode, 'live');
  const second = await runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1'], userId: 'u2',
    deps: { completeFn: OK_COMPLETE, quotaCollection: quota, runCollection: makeRunFake() },
  });
  assert.equal(second.mode, 'fallback');
});

test('quota not bypassed by concurrent requests', async () => {
  env({ ...Object.fromEntries([
    ['AI_AGENTS_ENABLED', 'true'], ['AI_PROVIDER', 'openrouter'], ['AI_MODEL', 'openrouter/free'],
    ['AI_PER_USER_DAILY_LIMIT', '1'], ['AI_GLOBAL_DAILY_LIMIT', '100'], ['OPENROUTER_API_KEY', 'sk-key'],
  ]) as Record<string, string> });
  const quota = makeQuotaFake();
  const results = await Promise.all([
    runAI({ agent: 'nav', task: 'fixed task', system: 'fixed system', facts: FACTS, evidenceIds: ['E1'], userId: 'u1', deps: { completeFn: OK_COMPLETE, quotaCollection: quota } }),
    runAI({ agent: 'nav', task: 'fixed task', system: 'fixed system', facts: FACTS, evidenceIds: ['E1'], userId: 'u1', deps: { completeFn: OK_COMPLETE, quotaCollection: quota } }),
  ]);
  const modes = results.map((r) => r.mode);
  assert.equal(modes.filter((m) => m === 'live').length, 1, 'exactly one concurrent claim may succeed');
  assert.equal(modes.filter((m) => m === 'fallback').length, 1);
});

test('cache dedups identical requests', async () => {
  cacheClear();
  enabledEnv();
  let calls = 0;
  const quota = makeQuotaFake();
  const runCached = async () => runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1'], userId: 'u1',
    deps: {
      completeFn: async () => { calls += 1; return OK_COMPLETE(); },
      quotaCollection: quota,
      cacheTtlMs: 60_000,
    },
  });
  const first = await runCached();
  const second = await runCached();
  assert.equal(calls, 1, 'provider called once for identical cached request');
  assert.equal(second.mode, 'live');
});

test('cache expires after TTL', async () => {
  cacheClear();
  enabledEnv();
  let calls = 0;
  const quota = makeQuotaFake();
  const runShort = async () => runAI({
    agent: 'nav', task: 'fixed task', system: 'fixed system',
    facts: FACTS, evidenceIds: ['E1'], userId: 'u1',
    deps: {
      completeFn: async () => { calls += 1; return OK_COMPLETE(); },
      quotaCollection: quota,
      cacheTtlMs: 30,
    },
  });
  await runShort();
  assert.equal(calls, 1);
  await new Promise((resolve) => setTimeout(resolve, 50));
  await runShort();
  assert.equal(calls, 2, 'expired cache entry is refetched');
});

test('cache key is a hash containing no raw data', async () => {
  cacheClear();
  const key = cacheKey(['u1', 'nav', 'sensitive-scope-data']);
  assert.equal(key.length, 64);
  assert.ok(!key.includes('u1'));
  assert.ok(!key.includes('nav'));
  assert.ok(!key.includes('sensitive-scope-data'));
  const same = cacheKey(['u1', 'nav', 'sensitive-scope-data']);
  const different = cacheKey(['u1', 'nav', 'other-scope']);
  assert.equal(key, same);
  assert.notEqual(key, different);
  cacheClear();
});

test('run metadata stores hash and never prompt, key or patient text', async () => {
  enabledEnv();
  const stored: unknown[] = [];
  const logs: string[] = [];
  const origLog = console.log;
  console.log = (msg: unknown) => logs.push(String(msg));
  try {
    const result = await runAI({
      agent: 'nav', task: 'fixed task', system: 'fixed system',
      facts: [{ id: 'E1', text: 'Patient John Doe, phone 555-0100, diagnosis flu.' }],
      evidenceIds: ['E1'], userId: 'u1', requestId: 'req-123',
      deps: {
        completeFn: async () => OK_COMPLETE(),
        quotaCollection: makeQuotaFake(),
        runCollection: { create: async (docs: unknown[]) => { stored.push(...docs); } },
      },
    });
    assert.equal(result.mode, 'live');
    const run = stored[0] as { inputHash?: string; model?: string; mode?: string; status?: string; prompt?: string; key?: string };
    assert.equal(run.mode, 'live');
    const inputHash = run.inputHash;
    if (typeof inputHash !== 'string') throw new Error('inputHash should be a string');
    assert.match(inputHash, /^[0-9a-f]{64}$/, 'inputHash is a SHA-256 digest');
    assert.equal(run.prompt, undefined);
    assert.equal(run.key, undefined);
    // Digest is one-way: the facts text is not recoverable.
    assert.notEqual(String(run.inputHash), 'Patient John Doe, phone 555-0100, diagnosis flu.');
    const logText = logs.join('|');
    assert.ok(!logText.includes('sk-test-secret-key'));
    assert.ok(!logText.includes('John Doe'));
    assert.ok(!logText.includes('555-0100'));
  } finally {
    console.log = origLog;
  }
});

test('utcDateString returns YYYY-MM-DD', () => {
  assert.equal(utcDateString(1_718_473_600_000), '2024-06-15');
});
