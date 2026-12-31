import { env } from '@/server/config/env';
import { AppError } from '@/server/errors/app-error';
import { sanitizeGatewayDiagnostics } from './payment-sanitizer';
import { z } from 'zod';

const SANDBOX_ENDPOINT = 'https://sandbox.sslcommerz.com/gwprocess/v4/api.php';
const SANDBOX_HOSTNAME = 'sandbox.sslcommerz.com';
const REQUEST_TIMEOUT_MS = 30_000;

const MIN_AMOUNT_MINOR = 1_000; // BDT 10.00
const MAX_AMOUNT_MINOR = 50_000_000; // BDT 500,000.00

const GatewayResponseSchema = z.object({
  status: z.string(),
  sessionkey: z.string().optional(),
  GatewayPageURL: z.string().optional(),
  failedreason: z.string().optional(),
  error: z.string().optional(),
});

export type GatewayResponse = z.infer<typeof GatewayResponseSchema>;

export interface SslCommerzConfig {
  sandbox: boolean;
  storeId: string;
  storePassword: string;
}

function loadConfig(): SslCommerzConfig {
  return {
    sandbox: env.SSLCOMMERZ_SANDBOX === true,
    storeId: env.SSLCOMMERZ_STORE_ID ?? '',
    storePassword: env.SSLCOMMERZ_STORE_PASSWORD ?? '',
  };
}

export interface InitiateSessionRequest {
  store_id: string;
  store_passwd: string;
  total_amount: string;
  currency: string;
  tran_id: string;
  success_url: string;
  fail_url: string;
  cancel_url: string;
  /** Server-to-server IPN endpoint (SSLCommerz posts the final result here). */
  ipn_url: string;
  cus_name: string;
  cus_email: string;
  cus_add1: string;
  cus_city: string;
  cus_postcode: string;
  cus_country: string;
  cus_phone: string;
  shipping_method: string;
  product_name: string;
  product_category: string;
  product_profile: string;
}

export interface InitiateSessionResult {
  sessionKey: string;
  gatewayPageURL: URL;
}

export class SslCommerzGatewayError extends Error {
  public readonly code: string;
  public readonly diagnostics?: unknown;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode: number, diagnostics?: unknown) {
    super(message);
    this.name = 'SslCommerzGatewayError';
    this.code = code;
    this.statusCode = statusCode;
    this.diagnostics = diagnostics;
  }
}

function requireSandboxConfig(config: SslCommerzConfig): void {
  if (config.sandbox !== true) {
    throw new AppError(503, 'SANDBOX_DISABLED', 'SSLCommerz sandbox mode is disabled.');
  }
  if (!config.storeId || !config.storePassword) {
    throw new AppError(503, 'SANDBOX_CREDENTIALS_MISSING', 'SSLCommerz sandbox credentials are not configured.');
  }
}

function formatAmountMinor(amountMinor: number): string {
  const major = Math.floor(amountMinor / 100);
  const minor = amountMinor % 100;
  return `${major}.${minor.toString().padStart(2, '0')}`;
}

function validateAmountConstraints(amountMinor: number): void {
  if (amountMinor < MIN_AMOUNT_MINOR) {
    throw new AppError(422, 'PAYMENT_AMOUNT_BELOW_MINIMUM', `The payment amount must be at least BDT ${formatAmountMinor(MIN_AMOUNT_MINOR)}.`);
  }
  if (amountMinor > MAX_AMOUNT_MINOR) {
    throw new AppError(422, 'PAYMENT_AMOUNT_ABOVE_MAXIMUM', `The payment amount cannot exceed BDT ${formatAmountMinor(MAX_AMOUNT_MINOR)}.`);
  }
}

function validateGatewayPageURL(value: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new AppError(422, 'GATEWAY_INVALID_URL', 'The payment gateway returned an invalid checkout URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new AppError(422, 'GATEWAY_UNTRUSTED_URL', 'The payment gateway checkout URL must use HTTPS.');
  }
  if (parsed.hostname !== SANDBOX_HOSTNAME) {
    throw new AppError(422, 'GATEWAY_UNTRUSTED_HOST', 'The payment gateway checkout URL host is not approved.');
  }
  return parsed;
}

function parseGatewayResponse(text: string): GatewayResponse {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AppError(502, 'GATEWAY_INVALID_RESPONSE', 'The payment gateway returned an unparseable response.');
  }

  const validated = GatewayResponseSchema.safeParse(parsed);
  if (!validated.success) {
    throw new AppError(502, 'GATEWAY_INVALID_RESPONSE', 'The payment gateway returned an invalid response.');
  }
  return validated.data;
}

export function sandboxGatewayRejectionMessage(diagnostics: unknown): string {
  const failedReason =
    diagnostics !== null
    && typeof diagnostics === 'object'
    && 'failedreason' in diagnostics
    && typeof diagnostics.failedreason === 'string'
      ? diagnostics.failedreason.trim().toLowerCase()
      : '';

  if (failedReason === 'store password credential mismatch.') {
    return 'The configured SSLCommerz Sandbox Store ID and Store Password do not match.';
  }
  return 'The payment gateway rejected the session request.';
}

export async function initiateSandboxSession(
  params: InitiateSessionRequest,
  config: SslCommerzConfig = loadConfig(),
): Promise<InitiateSessionResult> {
  requireSandboxConfig(config);

  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === 'store_id' || key === 'store_passwd') continue;
    body.set(key, value);
  }
  body.set('store_id', config.storeId);
  body.set('store_passwd', config.storePassword);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(SANDBOX_ENDPOINT, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
      },
      body,
      signal: controller.signal,
    });

    const text = await response.text();
    const data = parseGatewayResponse(text);

    if (data.status !== 'SUCCESS') {
      throw new SslCommerzGatewayError(
        'GATEWAY_REJECTED',
        'The payment gateway rejected the session request.',
        422,
        sanitizeGatewayDiagnostics(data),
      );
    }

    if (!data.sessionkey) {
      throw new AppError(502, 'GATEWAY_MISSING_SESSION_KEY', 'The payment gateway did not return a session key.');
    }

    if (!data.GatewayPageURL) {
      throw new AppError(502, 'GATEWAY_MISSING_URL', 'The payment gateway did not return a checkout URL.');
    }

    const gatewayUrl = validateGatewayPageURL(data.GatewayPageURL);

    return {
      sessionKey: data.sessionkey,
      gatewayPageURL: gatewayUrl,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof SslCommerzGatewayError) throw error;
    if (error instanceof DOMException || (error as { name?: string }).name === 'AbortError') {
      throw new AppError(504, 'GATEWAY_TIMEOUT', 'The payment gateway request timed out.');
    }
    throw new AppError(502, 'GATEWAY_ERROR', 'An unexpected error occurred while contacting the payment gateway.');
  } finally {
    clearTimeout(timeoutId);
  }
}

export {
  formatAmountMinor,
  validateAmountConstraints,
  MIN_AMOUNT_MINOR,
  MAX_AMOUNT_MINOR,
  SANDBOX_ENDPOINT,
};
