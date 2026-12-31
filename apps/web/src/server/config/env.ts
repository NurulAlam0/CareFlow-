import { z } from 'zod';
import { isAbsolute } from 'node:path';
import { isSafePrivateMedicalStoragePath } from './private-storage';
import { parseCspExtraImageOrigins } from '../security/content-security-policy';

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
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  COOKIE_DOMAIN: z.string().optional().default(''),
  LOG_LEVEL: z.string().default('info'),
  // One-time admin bootstrap; only consumed by `scripts/seed-admin.ts`.
  SEED_ADMIN_NAME: z.string().optional(),
  SEED_ADMIN_EMAIL: z.string().email().optional(),
  SEED_ADMIN_PASSWORD: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().trim().optional().default(''),
  GOOGLE_CLIENT_SECRET: z.string().trim().optional().default(''),
  // Optional SSLCommerz Sandbox configuration (Prompt 32).
  SSLCOMMERZ_SANDBOX: z.enum(['true', 'false']).optional().default('true').transform((value) => value === 'true'),
  SSLCOMMERZ_STORE_ID: z.string().optional(),
  SSLCOMMERZ_STORE_PASSWORD: z.string().optional(),
  // Secure medical document upload configuration (Prompt 34D).
  MEDICAL_UPLOAD_DIR: z.string().optional(),
  MEDICAL_UPLOAD_STORAGE_DURABLE: z.enum(['true', 'false']).default('false'),
  MEDICAL_MAX_FILE_SIZE_MB: z.coerce.number().int().positive().default(10).transform((value) => Number(value)),
  MEDICAL_MAX_UPLOADS_PER_APPOINTMENT: z.coerce.number().int().positive().default(10).transform((value) => Number(value)),
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  RATE_LIMIT_SINGLE_INSTANCE: z.enum(['true', 'false']).default('false'),
  RATE_LIMIT_EXTERNAL_SHARED: z.enum(['true', 'false']).default('false'),
  CSP_EXTRA_IMAGE_ORIGINS: z.string().optional().default(''),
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
}).superRefine((config, context) => {
  const production = config.NODE_ENV === 'production';
  const cookieSecure = production || config.COOKIE_SECURE === 'true';
  if (production && config.COOKIE_SECURE === 'false') {
    context.addIssue({
      code: 'custom',
      path: ['COOKIE_SECURE'],
      message: 'Secure refresh cookies cannot be disabled in production.',
    });
  }
  if (config.COOKIE_SAME_SITE === 'none' && !cookieSecure) {
    context.addIssue({
      code: 'custom',
      path: ['COOKIE_SAME_SITE'],
      message: 'SameSite=None requires Secure cookies.',
    });
  }
  if (config.SSLCOMMERZ_SANDBOX !== true) {
    context.addIssue({
      code: 'custom',
      path: ['SSLCOMMERZ_SANDBOX'],
      message: 'CareFlow payment integration is restricted to SSLCommerz Sandbox.',
    });
  }
  if (Boolean(config.GOOGLE_CLIENT_ID) !== Boolean(config.GOOGLE_CLIENT_SECRET)) {
    context.addIssue({
      code: 'custom',
      path: ['GOOGLE_CLIENT_ID'],
      message: 'Configure both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or leave both empty.',
    });
  }
  if (config.MEDICAL_UPLOAD_DIR && !isSafePrivateMedicalStoragePath(config.MEDICAL_UPLOAD_DIR)) {
    context.addIssue({
      code: 'custom',
      path: ['MEDICAL_UPLOAD_DIR'],
      message: 'Medical uploads must be outside public and build output directories.',
    });
  }
  try {
    parseCspExtraImageOrigins(config.CSP_EXTRA_IMAGE_ORIGINS);
  } catch (error) {
    context.addIssue({
      code: 'custom',
      path: ['CSP_EXTRA_IMAGE_ORIGINS'],
      message: error instanceof Error ? error.message : 'CSP image origins are invalid.',
    });
  }
  if (production) {
    let appOriginIsHttps = false;
    try {
      appOriginIsHttps = new URL(config.APP_ORIGIN).protocol === 'https:';
    } catch {
      appOriginIsHttps = false;
    }
    if (!appOriginIsHttps) {
      context.addIssue({
        code: 'custom',
        path: ['APP_ORIGIN'],
        message: 'APP_ORIGIN must use HTTPS in production.',
      });
    }
    if (
      !config.MEDICAL_UPLOAD_DIR
      || !isAbsolute(config.MEDICAL_UPLOAD_DIR)
      || !isSafePrivateMedicalStoragePath(config.MEDICAL_UPLOAD_DIR)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['MEDICAL_UPLOAD_DIR'],
        message: 'Production medical storage requires an absolute private-volume path.',
      });
    }
    if (config.MEDICAL_UPLOAD_STORAGE_DURABLE !== 'true') {
      context.addIssue({
        code: 'custom',
        path: ['MEDICAL_UPLOAD_STORAGE_DURABLE'],
        message: 'Production medical storage must be confirmed durable.',
      });
    }
    if (config.RATE_LIMIT_SINGLE_INSTANCE === config.RATE_LIMIT_EXTERNAL_SHARED) {
      context.addIssue({
        code: 'custom',
        path: ['RATE_LIMIT_SINGLE_INSTANCE'],
        message: 'Configure exactly one of single-instance or externally shared rate limiting.',
      });
    }
  }
}).transform((config) => ({
  ...config,
  COOKIE_SECURE: config.NODE_ENV === 'production' || config.COOKIE_SECURE === 'true',
  MEDICAL_UPLOAD_STORAGE_DURABLE: config.MEDICAL_UPLOAD_STORAGE_DURABLE === 'true',
  RATE_LIMIT_SINGLE_INSTANCE: config.RATE_LIMIT_SINGLE_INSTANCE === 'true',
  RATE_LIMIT_EXTERNAL_SHARED: config.RATE_LIMIT_EXTERNAL_SHARED === 'true',
}));

export type ServerEnv = z.infer<typeof envSchema>;

let cached: ServerEnv | null = null;

export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = Object.entries(parsed.error.flatten().fieldErrors)
      .map(([field, messages]) => `${field}: ${(messages ?? []).join(', ')}`)
      .join('; ');
    throw new Error(`Invalid server environment configuration: ${details}`);
  }
  return parsed.data;
}

function loadEnv(): ServerEnv {
  if (cached) return cached;
  cached = parseServerEnv(process.env);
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
