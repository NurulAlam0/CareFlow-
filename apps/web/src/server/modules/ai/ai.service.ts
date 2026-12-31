// Server-only module. Shared AI gateway service used by all CareFlow agents.
// Orchestrates: feature flag -> quota -> cache -> provider call -> Zod
// validation -> evidence allowlist -> fallback -> audit metadata.
// AI is optional: every failure path returns a deterministic fallback and core
// workflows keep working without it.
// Never stores or logs prompts, credentials or patient data.
import { aiEnv } from './ai.config';
import { AIDailyQuota, AiAgentRun } from './ai.models';
import { ProviderError, type ChatResult, complete } from './gateway';
import { AI_OUTPUT_CONTRACT } from './output-contract';
import { reserveQuota, cacheGet, cacheKey, cacheSet, type QuotaCollection } from './quota';
import { AppError } from '../../errors/app-error';
import { createHash } from 'node:crypto';
import { AiOutputSchema, type AiOutput, type Evidence } from './ai.validation';
import { z } from 'zod';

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
const PatientAiPublicContextSchema = z.object({
  intents: z.array(z.enum(['departments', 'doctors', 'availability'])).min(1).max(3),
  page: z.enum(['book-appointment']).optional(),
  activeDepartmentCount: z.number().int().min(0).max(100).optional(),
  activeDoctorCount: z.number().int().min(0).max(1000).optional(),
  availableSlots: z.array(z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: z.string().regex(/^\d{2}:\d{2}$/),
  }).strict()).max(50).optional(),
}).strict();

export type PatientAiPublicContext = z.infer<typeof PatientAiPublicContextSchema>;

function patientAiPublicFacts(context: PatientAiPublicContext): Evidence[] {
  const facts: Evidence[] = [];
  if (context.activeDepartmentCount !== undefined) {
    facts.push({ id: `E${facts.length + 1}`, text: `Active departments listed: ${context.activeDepartmentCount}.` });
  }
  if (context.activeDoctorCount !== undefined) {
    facts.push({ id: `E${facts.length + 1}`, text: `Active doctors listed: ${context.activeDoctorCount}.` });
  }
  for (const slot of context.availableSlots ?? []) {
    facts.push({
      id: `E${facts.length + 1}`,
      text: `Available appointment time: ${slot.time} on ${slot.date}.`,
    });
  }
  return facts;
}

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
 * Patient AI instead supplies a strict public-context DTO; this gateway
 * discards its free-form task, instructions, and facts.
 */
export async function runAI({
  agent,
  task,
  system,
  facts,
  evidenceIds,
  userId,
  requestId,
  patientAiPublicContext,
  deps = {},
}: {
  agent: string;
  task: string;
  system: string;
  facts: Evidence[];
  evidenceIds: string[];
  userId: string | null;
  requestId?: string;
  patientAiPublicContext?: unknown;
  deps?: AiRunDeps;
}): Promise<AiRunResult> {
  const parsedPatientContext = agent === 'patient-ai'
    ? PatientAiPublicContextSchema.safeParse(patientAiPublicContext)
    : null;
  const normalizedFacts = agent === 'patient-ai'
    ? parsedPatientContext?.success ? patientAiPublicFacts(parsedPatientContext.data) : []
    : normalizeFacts(facts);
  const generatedAt = new Date(deps.now ?? Date.now()).toISOString();
  const completeFn = deps.completeFn ?? complete;
  const quotaCollection = deps.quotaCollection ?? AIDailyQuota;
  const runCollection = deps.runCollection ?? AiAgentRun;
  const cacheTtlMs = deps.cacheTtlMs ?? 5 * 60 * 1000;

  const recordRun = async (status: string, mode: 'live' | 'fallback', durationMs: number, model?: string, detail?: string) => {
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
          // Provider failure reason only (e.g. "No usable output") — never prompt data.
          ...(detail ? { summary: detail.slice(0, 200) } : {}),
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

  if (agent === 'patient-ai' && !parsedPatientContext?.success) {
    await recordRun('privacy_rejected', 'fallback', Date.now() - start);
    safeLog('ai.patient_context_rejected', { agent, userId, requestId });
    return fallback('privacy_rejected');
  }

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
  const providerTask = agent === 'patient-ai'
    ? JSON.stringify({
      intents: parsedPatientContext?.success ? parsedPatientContext.data.intents : [],
      page: parsedPatientContext?.success ? parsedPatientContext.data.page ?? null : null,
    })
    : task;
  const providerSystem = agent === 'patient-ai'
    ? 'You are CareFlow’s patient assistant. Explain only the supplied public directory and availability facts. Do not diagnose, give treatment advice, or claim to know private patient records. Reference evidence IDs exactly as supplied. ' + AI_OUTPUT_CONTRACT
    : system;
  const allowedEvidenceIds = agent === 'patient-ai'
    ? normalizedFacts.map((fact) => fact.id)
    : evidenceIds;

  // Free models sometimes answer with prose instead of the JSON contract, so a
  // malformed reply gets one fresh provider attempt before we fall back.
  const MAX_PROVIDER_ATTEMPTS = 2;
  let reply: ChatResult | undefined;
  let output: AiOutput | undefined;
  let durationMs = Date.now() - start;

  for (let attempt = 1; attempt <= MAX_PROVIDER_ATTEMPTS; attempt += 1) {
    try {
      reply = await completeFn(providerSystem, JSON.stringify({ task: providerTask, facts: normalizedFacts }));
    } catch (error) {
      durationMs = Date.now() - start;
      if (error instanceof ProviderError) {
        await recordRun(error.retryable ? 'provider_timeout' : 'provider_error', 'fallback', durationMs, undefined, error.message);
        safeLog('ai.provider_error', { agent, userId, retryable: error.retryable, requestId, detail: error.message });
      } else {
        await recordRun('provider_error', 'fallback', durationMs, undefined, (error as Error)?.message);
        safeLog('ai.provider_error', { agent, userId, unexpected: true, requestId });
      }
      return fallback('provider_error');
    }

    durationMs = Date.now() - start;

    // 6. Strict structured output validation.
    try {
      const raw = reply.text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, '');
      output = AiOutputSchema.parse(JSON.parse(raw));
    } catch {
      if (attempt < MAX_PROVIDER_ATTEMPTS) {
        safeLog('ai.invalid_output_retry', { agent, userId, requestId });
        continue;
      }
      await recordRun('invalid_output', 'fallback', durationMs, reply.model);
      safeLog('ai.invalid_output', { agent, userId, requestId });
      return fallback('invalid_output', reply.model);
    }

    // 7. Evidence IDs must come from the server-provided allowlist.
    const allowed = new Set(allowedEvidenceIds);
    const invalidEvidence = output.suggestions.some((suggestion) =>
      suggestion.evidenceIds.some((id) => !allowed.has(id)),
    );
    if (invalidEvidence) {
      if (attempt < MAX_PROVIDER_ATTEMPTS) {
        safeLog('ai.invalid_evidence_retry', { agent, userId, requestId });
        continue;
      }
      await recordRun('invalid_evidence', 'fallback', durationMs, reply.model);
      safeLog('ai.invalid_evidence', { agent, userId, requestId });
      return fallback('invalid_evidence', reply.model);
    }
    break;
  }

  const validatedReply = reply!;
  const validatedOutput = output!;

  const result: AiRunResult = {
    mode: 'live',
    provider: validatedReply.provider,
    model: validatedReply.model,
    output: validatedOutput,
    evidence: normalizedFacts,
    generatedAt,
  };

  cacheSet(cacheKeyHex, result, cacheTtlMs);

  try {
    await recordRun('ok', 'live', durationMs, validatedReply.model);
  } catch {
    // Best-effort audit metadata.
  }

  safeLog('ai.ok', { agent, userId, mode: 'live', durationMs, requestId });
  return result;
}
