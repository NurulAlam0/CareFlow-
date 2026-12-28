import { z } from 'zod';

/**
 * Server-side environment schema for the CareFlow modular monolith.
 *
 * Only server variables live here. Nothing in this module may be imported from a
 * client component: no `NEXT_PUBLIC_*` value is read, so MongoDB credentials and the
 * JWT signing secret can never be inlined into browser bundles.
 *
 * Validation is intentionally lazy: `next build` imports route modules for static
 * analysis without executing them, so a missing `.env.local` must not abort the
 * build. The first property read triggers validation and throws a descriptive error
 * inside the request pipeline, where it is converted into a safe 500 response.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ORIGIN: z.string().url().default('http://localhost:3000'),
  MONGODB_URI: z.string().min(1),
  MONGODB_DB: z.string().default('careflow'),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  COOKIE_NAME: z.string().default('careflow_refresh'),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  COOKIE_DOMAIN: z.string().optional().default(''),
  LOG_LEVEL: z.string().default('info'),
  // One-time admin bootstrap; only consumed by `scripts/seed-admin.ts`.
  SEED_ADMIN_NAME: z.string().optional(),
  SEED_ADMIN_EMAIL: z.string().email().optional(),
  SEED_ADMIN_PASSWORD: z.string().optional(),
  // Optional SSLCommerz Sandbox configuration (Prompt 32).
  SSLCOMMERZ_SANDBOX: z.enum(['true', 'false']).optional().default('true').transform((value) => value === 'true'),
  SSLCOMMERZ_STORE_ID: z.string().optional(),
  SSLCOMMERZ_STORE_PASSWORD: z.string().optional(),
  // Secure medical document upload configuration (Prompt 34D).
  MEDICAL_UPLOAD_DIR: z.string().optional(),
  MEDICAL_MAX_FILE_SIZE_MB: z.coerce.number().int().positive().default(10).transform((value) => Number(value)),
  MEDICAL_MAX_UPLOADS_PER_APPOINTMENT: z.coerce.number().int().positive().default(10).transform((value) => Number(value)),
  // Zoom video consultation (Prompt 34E). Server-to-Server OAuth credentials
  // from the Zoom App Marketplace. There is no NEXT_PUBLIC_ prefix, so these
  // values are never inlined into a browser bundle.
  ZOOM_ACCOUNT_ID: z.string().optional().default(''),
  ZOOM_CLIENT_ID: z.string().optional().default(''),
  ZOOM_CLIENT_SECRET: z.string().optional().default(''),
  /**
   * Optional shared Zoom host. Only set this when that single Zoom account is
   * licensed and allowed to host meetings for every doctor; otherwise leave it
   * empty and map each doctor through ZOOM_DOCTOR_HOST_MAP so meetings are
   * created under the doctor's own Zoom user.
   */
  ZOOM_DEFAULT_HOST_EMAIL: z.string().optional().default(''),
  /** JSON object mapping CareFlow `doctorCode` -> Zoom host email. */
  ZOOM_DOCTOR_HOST_MAP: z.string().optional().default(''),
  /** Per-request Zoom HTTP timeout in milliseconds. */
  ZOOM_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
});

export type ServerEnv = z.infer<typeof envSchema>;

let cached: ServerEnv | null = null;

function loadEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = Object.entries(parsed.error.flatten().fieldErrors)
      .map(([field, messages]) => `${field}: ${(messages ?? []).join(', ')}`)
      .join('; ');
    throw new Error(`Invalid server environment configuration: ${details}`);
  }
  cached = parsed.data;
  return cached;
}

/**
 * Property-style access (`env.JWT_ACCESS_SECRET`) matching the original Express
 * config module, but resolved on first use instead of at import time.
 */
export const env: ServerEnv = new Proxy({} as ServerEnv, {
  get: (_target, property: string | symbol) => (loadEnv() as Record<string | symbol, unknown>)[property],
  has: (_target, property: string | symbol) => property in loadEnv(),
  ownKeys: () => Reflect.ownKeys(loadEnv()),
  getOwnPropertyDescriptor: (_target, property: string | symbol) => Reflect.getOwnPropertyDescriptor(loadEnv(), property),
});
