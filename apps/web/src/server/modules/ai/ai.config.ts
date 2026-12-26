// Server-only module. AI configuration is never exposed to the browser.
import { z } from 'zod';

/**
 * AI environment configuration.
 *
 * Validation is lazy (first read triggers it) so `next build` can import route
 * modules for static analysis without a populated `.env.local`. Missing or
 * invalid values surface inside the request pipeline as a safe 500, never in
 * the browser bundle. All values default to "AI off / safe" so the feature is
 * opt-in and never blocks core hospital workflows.
 */
const aiEnvSchema = z.object({
  AI_AGENTS_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  AI_PROVIDER: z.enum(['openrouter']).default('openrouter'),
  AI_MODEL: z.string().min(1).default('openrouter/free'),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().max(120_000).default(8_000),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().max(4_000).default(450),
  AI_PER_USER_DAILY_LIMIT: z.coerce.number().int().nonnegative().default(5),
  AI_GLOBAL_DAILY_LIMIT: z.coerce.number().int().nonnegative().default(30),
  OPENROUTER_API_KEY: z.string().default(''),
});

export type AiEnv = z.infer<typeof aiEnvSchema>;

let cached: AiEnv | null = null;

function loadAiEnv(): AiEnv {
  if (cached) return cached;
  const parsed = aiEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = Object.entries(parsed.error.flatten().fieldErrors)
      .map(([field, messages]) => `${field}: ${(messages ?? []).join(', ')}`)
      .join('; ');
    throw new Error(`Invalid AI server environment configuration: ${details}`);
  }
  cached = parsed.data;
  return cached;
}

/** Clears the cached environment. Tests only. */
export function resetAiEnvForTesting(): void {
  cached = null;
}

export const aiEnv: AiEnv = new Proxy({} as AiEnv, {
  get: (_target, property: string | symbol) => (loadAiEnv() as Record<string | symbol, unknown>)[property],
  has: (_target, property: string | symbol) => property in loadAiEnv(),
  ownKeys: () => Reflect.ownKeys(loadAiEnv()),
  getOwnPropertyDescriptor: (_target, property: string | symbol) => Reflect.getOwnPropertyDescriptor(loadAiEnv(), property),
});
