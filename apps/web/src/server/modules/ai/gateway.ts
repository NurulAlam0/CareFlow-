// Server-only module. OpenRouter provider adapter for the CareFlow AI gateway.
// Only the fixed openrouter provider is allowed; no client-provided models,
// base URLs or keys are ever accepted. Credentials never leave the server.
import { aiEnv } from './ai.config';

export class ProviderError extends Error {
  public readonly retryable: boolean;
  constructor(message: string, retryable = false) {
    super(message);
    this.name = 'ProviderError';
    this.retryable = retryable;
  }
}

export type ChatResult = { text: string; provider: string; model: string };

interface AiChoice { message?: { content?: unknown }; }
interface AiPayload { choices?: AiChoice[]; }

type OpenRouterConfig = { url: string; model: string; key: string };

/** Allowlist of one provider: openrouter. Fixed URL and server-held model/key. */
function providerConfig(): OpenRouterConfig | undefined {
  if (!aiEnv.AI_AGENTS_ENABLED) return undefined;
  if (aiEnv.AI_PROVIDER !== 'openrouter') return undefined;
  if (!aiEnv.AI_MODEL) return undefined;
  if (!aiEnv.OPENROUTER_API_KEY) return undefined;
  return {
    url: 'https://openrouter.ai/api/v1/chat/completions',
    model: aiEnv.AI_MODEL,
    key: aiEnv.OPENROUTER_API_KEY,
  };
}

/** Retryable even though the response arrived: transient free-model quirks. */
const RETRYABLE_OUTPUT_ERRORS = new Set(['No usable output', 'Invalid provider response']);
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 400;

/**
 * One chat completion through the configured provider.
 *
 * - Short, configurable timeout via AbortSignal.timeout.
 * - 429/401/402 are never retried (no quota/billing circumvention).
 * - Network/timeout/5xx failures and empty or malformed bodies are retried
 *   up to MAX_ATTEMPTS total: the free model pool routes each request to a
 *   different model, so a fresh attempt usually lands on a healthy one.
 * - Provider credentials are never logged or returned.
 */
export async function complete(
  system: string,
  data: string,
  opts: { fetcher?: typeof fetch; timeoutMs?: number } = {},
): Promise<ChatResult> {
  const fetcher = opts.fetcher ?? fetch;
  const timeoutMs = opts.timeoutMs ?? aiEnv.AI_TIMEOUT_MS;

  const config = providerConfig();
  if (!config) throw new ProviderError('AI is disabled or not configured', false);

  let lastError: ProviderError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await attemptComplete(config, system, data, fetcher, timeoutMs);
    } catch (error) {
      lastError = error instanceof ProviderError ? error : new ProviderError('Provider unavailable', true);
      const retryable = lastError.retryable || RETRYABLE_OUTPUT_ERRORS.has(lastError.message);
      if (!retryable || attempt === MAX_ATTEMPTS) throw lastError;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
  /* istanbul ignore next — loop always returns or throws. */
  throw lastError!;
}

async function attemptComplete(
  config: OpenRouterConfig,
  system: string,
  data: string,
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<ChatResult> {
  let response: Response;
  try {
    response = await fetcher(config.url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + config.key,
        'HTTP-Referer': 'https://careflow.local',
        'X-Title': 'CareFlow',
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: data },
        ],
        max_tokens: aiEnv.AI_MAX_OUTPUT_TOKENS,
        stream: false,
      }),
    });
  } catch {
    throw new ProviderError('Provider unavailable', true);
  }

  if (!response.ok) {
    throw new ProviderError(`Provider request failed: ${response.status}`, response.status >= 500);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ProviderError('Invalid provider response', false);
  }

  const choices = (payload as AiPayload).choices;
  const text = choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new ProviderError('No usable output', false);
  if (text.length > 10_000) throw new ProviderError('Provider output too long', false);

  const model =
    typeof (payload as { model?: unknown }).model === 'string' ? (payload as { model: string }).model : config.model;
  return { text, provider: 'openrouter', model };
}
