// Server-only module. Shared AI gateway service used by all CareFlow agents.
// Orchestrates: feature flag -> quota -> cache -> provider call -> Zod
// validation -> evidence allowlist -> fallback -> audit metadata.
// AI is optional: every failure path returns a deterministic fallback and core
// workflows keep working without it.
// Never stores or logs prompts, credentials or patient data.
import { aiEnv } from './ai.config';
import { AIDailyQuota, AiAgentRun } from './ai.models';
import { ProviderError, type ChatResult, complete } from './gateway';
import { reserveQuota, cacheGet, cacheKey, cacheSet, type QuotaCollection } from './quota';
import { AppError } from '../../errors/app-error';
import { createHash } from 'node:crypto';
import { AiOutputSchema, type AiOutput, type Evidence } from './ai.validation';

export type AiRunResult = {
  output: AiOutput;
  mode: 'live' | 'fallback';
  provider?: string;
  model?: string;
  evidence: Evidence[];
  generatedAt: string;
};

type AiRunDeps = {
  completeFn?: (system: string, data: string) => Promise<ChatResult>;
  quotaCollection?: QuotaCollection;
  runCollection?: {
    create: (docs: unknown[]) => Promise<unknown>;
  };
  now?: number;
  cacheTtlMs?: number;
};

const MAX_FACT_TEXT = 700;

function normalizeFacts(facts: Evidence[]): Evidence[] {
  return facts.map((f) => ({ id: f.id, text: f.text.slice(0, MAX_FACT_TEXT) }));
}

function hashInput(facts: Evidence[]): string {
  return createHash('sha256').update(JSON.stringify(facts)).digest('hex');
}

function safeLog(message: string, meta: Record<string, unknown>): void {
  const sanitized = { ...meta };
  for (const key of ['prompt', 'key', 'secret', 'token', 'authorization', 'data']) {
    if (key in sanitized) delete (sanitized as Record<string, unknown>)[key];
  }
  console.log(JSON.stringify({ component: 'ai', event: message, ...sanitized }));
}

/**
 * Run one bounded, read-only AI turn over server-prepared facts.
 *
 * Callers (agent routes) must authenticate the actor, enforce role/ownership,
 * and supply only minimum-necessary, de-identified facts with an opaque
 * server-generated evidence-ID allowlist.
 */
export async function runAI({
  agent,
  task,
  system,
  facts,
  evidenceIds,
  userId,
  requestId,
  deps = {},
}: {
  agent: string;
  task: string;
  system: string;
  facts: Evidence[];
  evidenceIds: string[];
  userId: string | null;
  requestId?: string;
  deps?: AiRunDeps;
}): Promise<AiRunResult> {
  const normalizedFacts = normalizeFacts(facts);
  const generatedAt = new Date(deps.now ?? Date.now()).toISOString();
  const completeFn = deps.completeFn ?? complete;
  const quotaCollection = deps.quotaCollection ?? AIDailyQuota;
  const runCollection = deps.runCollection ?? AiAgentRun;
  const cacheTtlMs = deps.cacheTtlMs ?? 5 * 60 * 1000;

  const recordRun = async (status: string, mode: 'live' | 'fallback', durationMs: number, model?: string) => {
    try {
      await runCollection.create([
        {
          actorUserId: userId,
          agent,
          inputHash: hashInput(normalizedFacts),
          model: model ?? '',
          mode,
          status,
          durationMs,
        },
      ]);
    } catch {
      // Audit metadata must never fail the request.
    }
  };

  const fallback = (status: string, model?: string): AiRunResult => ({
    mode: 'fallback',
    provider: undefined,
    model,
    output: {
      summary: normalizedFacts.length ? 'AI unavailable — showing verified records.' : 'No matching records.',
      suggestions: normalizedFacts.slice(0, 5).map((f) => ({ text: f.text, evidenceIds: [f.id] })),
    },
    evidence: normalizedFacts,
    generatedAt,
  });

  const start = Date.now();

  // 1. Feature flag — disabled means no provider call at all.
  if (!aiEnv.AI_AGENTS_ENABLED) {
    await recordRun('disabled', 'fallback', Date.now() - start);
    safeLog('ai.disabled', { agent, userId, requestId });
    return fallback('disabled');
  }

  // 2. No records — never call the model.
  if (!normalizedFacts.length) {
    await recordRun('empty', 'fallback', Date.now() - start);
    return fallback('empty');
  }

  // 3. Persistent, atomic quotas: per-user then global.
  try {
    await reserveQuota(userId, aiEnv.AI_PER_USER_DAILY_LIMIT, { collection: quotaCollection, now: deps.now });
    await reserveQuota(null, aiEnv.AI_GLOBAL_DAILY_LIMIT, { collection: quotaCollection, now: deps.now });
  } catch (error) {
    const quotaError = error as AppError | unknown;
    if (quotaError instanceof AppError && quotaError.code === 'QUOTA_EXCEEDED') {
      await recordRun('quota_exceeded', 'fallback', Date.now() - start);
      safeLog('ai.quota_exceeded', { agent, userId, requestId });
      return fallback('quota_exceeded');
    }
    throw error;
  }

  // 4. Bounded TTL cache dedup. Key hashes only non-sensitive scoped inputs.
  const cacheKeyHex = cacheKey([userId ?? 'global', agent, hashInput(normalizedFacts)]);
  const cached = cacheGet<AiRunResult>(cacheKeyHex);
  if (cached) return cached;

  // 4b. Provider must be configured (server-held key present) before any call.
  if (!aiEnv.OPENROUTER_API_KEY) {
    await recordRun('not_configured', 'fallback', Date.now() - start);
    safeLog('ai.not_configured', { agent, userId, requestId });
    return fallback('not_configured');
  }

  // 5. Provider call.
  let reply: ChatResult;
  try {
    reply = await completeFn(system, JSON.stringify({ task, facts: normalizedFacts }));
  } catch (error) {
    const durationMs = Date.now() - start;
    if (error instanceof ProviderError) {
      await recordRun(error.retryable ? 'provider_timeout' : 'provider_error', 'fallback', durationMs);
      safeLog('ai.provider_error', { agent, userId, retryable: error.retryable, requestId });
    } else {
      await recordRun('provider_error', 'fallback', durationMs);
      safeLog('ai.provider_error', { agent, userId, unexpected: true, requestId });
    }
    return fallback('provider_error');
  }

  const durationMs = Date.now() - start;

  // 6. Strict structured output validation.
  let output: AiOutput;
  try {
    const raw = reply.text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, '');
    output = AiOutputSchema.parse(JSON.parse(raw));
  } catch {
    await recordRun('invalid_output', 'fallback', durationMs, reply.model);
    safeLog('ai.invalid_output', { agent, userId, requestId });
    return fallback('invalid_output', reply.model);
  }

  // 7. Evidence IDs must come from the server-provided allowlist.
  const allowed = new Set(evidenceIds);
  const invalidEvidence = output.suggestions.some((suggestion) =>
    suggestion.evidenceIds.some((id) => !allowed.has(id)),
  );
  if (invalidEvidence) {
    await recordRun('invalid_evidence', 'fallback', durationMs, reply.model);
    safeLog('ai.invalid_evidence', { agent, userId, requestId });
    return fallback('invalid_evidence', reply.model);
  }

  const result: AiRunResult = {
    mode: 'live',
    provider: reply.provider,
    model: reply.model,
    output,
    evidence: normalizedFacts,
    generatedAt,
  };

  cacheSet(cacheKeyHex, result, cacheTtlMs);

  try {
    await recordRun('ok', 'live', durationMs, reply.model);
  } catch {
    // Best-effort audit metadata.
  }

  safeLog('ai.ok', { agent, userId, mode: 'live', durationMs, requestId });
  return result;
}
