import { env } from '@/server/config/env';
import { AppError } from '@/server/errors/app-error';
import { sanitizeGatewayDiagnostics } from './payment-sanitizer';
import { z } from 'zod';

/**
 * Server-only SSLCommerz Sandbox order-validation and transaction-query client.
 *
 * Both endpoints are read-only gateway lookups used to verify a payment before it
 * is allowed to move toward success. They are Sandbox-only, HTTPS-only, TLS
 * verification is left enabled (Node fetch verifies by default), and every
 * request is bounded by a timeout. Credentials and full request URLs are never
 * logged and never fall back to Live.
 */

const VALIDATION_ENDPOINT = 'https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php';
const QUERY_ENDPOINT = 'https://sandbox.sslcommerz.com/validator/api/merchantTransIDvalidationAPI.php';
const SANDBOX_HOSTNAME = 'sandbox.sslcommerz.com';
const REQUEST_TIMEOUT_MS = 15_000;

const MIN_AMOUNT_MINOR = 1_000; // BDT 10.00
const MAX_AMOUNT_MINOR = 50_000_000; // BDT 500,000.00

/** Canonical gateway status classes used for reconciliation decisions. */
export type GatewayStatusClass = 'valid' | 'pending' | 'failed' | 'cancelled' | 'expired' | 'unknown';

const VALID_STATUSES = ['VALID', 'VALIDATED'];
const PENDING_STATUSES = ['PENDING', 'UNATTEMPTED', 'UNATTEMPTED_TXN'];
const FAILED_STATUSES = ['FAILED', 'INVALID_TRANSACTION', 'INVALID', 'TRANSACTION_FAILED'];
const CANCELLED_STATUSES = ['CANCELLED', 'CANCEL'];
const EXPIRED_STATUSES = ['EXPIRED'];

export function classifyGatewayStatus(raw: string | undefined | null): GatewayStatusClass {
  const value = (raw ?? '').toString().trim().toUpperCase();
  if (VALID_STATUSES.includes(value)) return 'valid';
  if (PENDING_STATUSES.includes(value)) return 'pending';
  if (FAILED_STATUSES.includes(value)) return 'failed';
  if (CANCELLED_STATUSES.includes(value)) return 'cancelled';
  if (EXPIRED_STATUSES.includes(value)) return 'expired';
  return 'unknown';
}

/**
 * Convert a decimal amount string/number to integer minor units without floating
 * point. Rejects malformed input or more than two decimal places so a hostile
 * amount cannot slip through rounding.
 */
export function parseAmountToMinor(input: string | number | null | undefined): number {
  if (input === null || input === undefined) {
    throw new AppError(502, 'GATEWAY_INVALID_RESPONSE', 'The gateway response is missing an amount.');
  }
  const text = typeof input === 'number' ? input.toString() : String(input).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) {
    throw new AppError(502, 'GATEWAY_INVALID_RESPONSE', 'The gateway returned a malformed amount.');
  }
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const [major, minor = '0'] = unsigned.split('.');
  const minorPadded = minor.padEnd(2, '0');
  const minorUnits = Number(major) * 100 + Number(minorPadded);
  const result = negative ? -minorUnits : minorUnits;
  if (!Number.isSafeInteger(result)) {
    throw new AppError(502, 'GATEWAY_INVALID_RESPONSE', 'The gateway amount is out of range.');
  }
  return result;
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

interface GatewayConfig {
  sandbox: boolean;
  storeId: string;
  storePassword: string;
}

function loadConfig(): GatewayConfig {
  return {
    sandbox: env.SSLCOMMERZ_SANDBOX === true,
    storeId: env.SSLCOMMERZ_STORE_ID ?? '',
    storePassword: env.SSLCOMMERZ_STORE_PASSWORD ?? '',
  };
}

function requireSandbox(config: GatewayConfig): void {
  if (config.sandbox !== true) {
    throw new AppError(503, 'SANDBOX_DISABLED', 'SSLCommerz sandbox mode is disabled.');
  }
  if (!config.storeId || !config.storePassword) {
    throw new AppError(503, 'SANDBOX_CREDENTIALS_MISSING', 'SSLCommerz sandbox credentials are not configured.');
  }
}

function requireSandboxHostname(url: URL): void {
  if (url.hostname !== SANDBOX_HOSTNAME || url.protocol !== 'https:') {
    throw new AppError(502, 'GATEWAY_UNTRUSTED_ENDPOINT', 'The gateway endpoint is not an approved HTTPS sandbox host.');
  }
}

async function gatewayGet(
  endpoint: string,
  params: Record<string, string>,
): Promise<unknown> {
  const url = new URL(endpoint);
  requireSandboxHostname(url);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) url.searchParams.set(key, value);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: controller.signal,
      // TLS certificate verification is enabled by default in Node fetch.
    });

    if (!response.ok) {
      throw new AppError(502, 'GATEWAY_QUERY_FAILED', 'The payment gateway query request failed.');
    }

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new AppError(502, 'GATEWAY_INVALID_RESPONSE', 'The payment gateway returned an unparseable response.');
    }
    return parsed;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof DOMException || (error as { name?: string }).name === 'AbortError') {
      throw new AppError(504, 'GATEWAY_TIMEOUT', 'The payment gateway request timed out.');
    }
    throw new AppError(502, 'GATEWAY_ERROR', 'An unexpected error occurred while contacting the payment gateway.');
  } finally {
    clearTimeout(timeoutId);
  }
}

// --- Order Validation (validationserverAPI) ---

const OrderValidationResponseSchema = z.object({
  status: z.string(),
  tran_id: z.string().optional(),
  val_id: z.string().optional(),
  amount: z.union([z.string(), z.number()]).optional(),
  currency: z.string().optional(),
  currency_type: z.string().optional(),
  risk_level: z.union([z.string(), z.number()]).optional(),
  bank_tran_id: z.string().optional(),
  card_type: z.string().optional(),
  failure_reason: z.string().optional(),
  failedreason: z.string().optional(),
  error: z.string().optional(),
});

export interface OrderValidationResult {
  valid: boolean;
  status: GatewayStatusClass;
  tranId: string;
  valId: string;
  amountMinor: number | null;
  currency: string | null;
  currencyType: string | null;
  riskLevel: number;
  bankTransactionReference: string | null;
  diagnostics: unknown;
}

function tryParseAmountMinor(input: string | number | null | undefined): number | null {
  try {
    return parseAmountToMinor(input);
  } catch {
    return null;
  }
}

/**
 * Validate a sandbox transaction server-side with the official Order Validation
 * API. Returns a normalised result; throws on rejection, malformed responses,
 * gateway auth failures, or any amount/currency/transaction mismatch.
 */
export async function validateSandboxOrder(
  input: { valId: string },
  config: GatewayConfig = loadConfig(),
): Promise<OrderValidationResult> {
  requireSandbox(config);
  if (!input.valId || input.valId.trim().length === 0) {
    throw new AppError(422, 'GATEWAY_MISSING_VAL_ID', 'A validation ID is required to verify this payment.');
  }

  const raw = await gatewayGet(VALIDATION_ENDPOINT, {
    val_id: input.valId,
    store_id: config.storeId,
    store_passwd: config.storePassword,
    format: 'json',
  });

  const parsed = OrderValidationResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(502, 'GATEWAY_INVALID_RESPONSE', 'The payment gateway returned an invalid validation response.');
  }
  const data = parsed.data;

  const status = classifyGatewayStatus(data.status);
  const diagnostics = sanitizeGatewayDiagnostics(data);
  const riskLevel = Number(data.risk_level ?? 0);
  const normalizedRiskLevel = Number.isInteger(riskLevel) && (riskLevel === 0 || riskLevel === 1) ? riskLevel : 1;
  const tranId = data.tran_id ?? '';
  const valId = data.val_id ?? input.valId;
  const bankTransactionReference = data.bank_tran_id?.trim() || null;
  const currencyType = data.currency_type ? data.currency_type.toUpperCase() : null;
  const amountMinor = data.amount !== undefined ? tryParseAmountMinor(data.amount) : null;
  const currency = data.currency ? data.currency.toUpperCase() : null;

  if (status === 'unknown' || data.error) {
    throw new AppError(422, 'GATEWAY_VALIDATION_REJECTED', 'The payment gateway rejected the order validation.');
  }

  // Non-valid results are returned (not thrown) so reconciliation can map them
  // to failed/cancelled/expired or leave the transaction pending. Only a valid
  // result is ever used to move a payment toward `paid`.
  if (status !== 'valid') {
    return {
      valid: false,
      status,
      tranId,
      valId,
      amountMinor,
      currency,
      currencyType,
      riskLevel: normalizedRiskLevel,
      bankTransactionReference,
      diagnostics,
    };
  }

  if (amountMinor === null || currency === null) {
    throw new AppError(502, 'GATEWAY_INVALID_RESPONSE', 'The validation response is missing amount or currency.');
  }

  // BDT-only flow: currency and currency_type must both be BDT.
  if (currency !== 'BDT' || (currencyType !== null && currencyType !== 'BDT')) {
    throw new AppError(422, 'PAYMENT_CURRENCY_MISMATCH', 'The validated currency does not match the stored BDT snapshot.');
  }
  if (amountMinor < MIN_AMOUNT_MINOR || amountMinor > MAX_AMOUNT_MINOR) {
    throw new AppError(422, 'PAYMENT_AMOUNT_OUT_OF_RANGE', 'The validated amount is outside the allowed range.');
  }

  return {
    valid: true,
    status,
    tranId,
    valId,
    amountMinor,
    currency,
    currencyType,
    riskLevel: normalizedRiskLevel,
    bankTransactionReference,
    diagnostics,
  };
}

// --- Transaction Query (merchantTransIDvalidationAPI) ---

const TransactionQueryResponseSchema = z.object({
  status: z.string(),
  tran_id: z.string().optional(),
  val_id: z.string().optional(),
  amount: z.union([z.string(), z.number()]).optional(),
  currency: z.string().optional(),
  currency_type: z.string().optional(),
  risk_level: z.union([z.string(), z.number()]).optional(),
  bank_tran_id: z.string().optional(),
  sessionkey: z.string().optional(),
  error: z.string().optional(),
});

export interface TransactionQueryResult {
  status: GatewayStatusClass;
  rawStatus: string;
  tranId: string | null;
  valId: string | null;
  amountMinor: number | null;
  currency: string | null;
  currencyType: string | null;
  riskLevel: number | null;
  bankTransactionReference: string | null;
  sessionKey: string | null;
  diagnostics: unknown;
}

/**
 * Query a sandbox transaction by stored session key and/or merchant transaction
 * id. Returns a normalised result; throws on transient/transport failures. A
 * parsed-but-UNKNOWN status is returned (not thrown) so callers can leave the
 * transaction pending for reconciliation.
 */
export async function querySandboxTransaction(
  input: { tranId?: string; sessionKey?: string },
  config: GatewayConfig = loadConfig(),
): Promise<TransactionQueryResult> {
  requireSandbox(config);
  if (!input.tranId && !input.sessionKey) {
    throw new AppError(422, 'GATEWAY_MISSING_QUERY_KEY', 'A transaction id or session key is required to query the gateway.');
  }

  const params: Record<string, string> = {
    store_id: config.storeId,
    store_passwd: config.storePassword,
    format: 'json',
  };
  if (input.tranId) params.tran_id = input.tranId;
  if (input.sessionKey) params.sessionkey = input.sessionKey;

  const raw = await gatewayGet(QUERY_ENDPOINT, params);

  const parsed = TransactionQueryResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(502, 'GATEWAY_INVALID_RESPONSE', 'The payment gateway returned an invalid query response.');
  }
  const data = parsed.data;

  if (data.error) {
    throw new AppError(422, 'GATEWAY_QUERY_REJECTED', 'The payment gateway rejected the transaction query.');
  }

  const status = classifyGatewayStatus(data.status);
  const amountMinor = data.amount !== undefined ? parseAmountToMinor(data.amount) : null;
  const currency = data.currency ? data.currency.toUpperCase() : null;
  const currencyType = data.currency_type ? data.currency_type.toUpperCase() : null;
  const riskLevel = data.risk_level !== undefined ? Number(data.risk_level) : null;

  return {
    status,
    rawStatus: data.status,
    tranId: data.tran_id ?? null,
    valId: data.val_id ?? null,
    amountMinor,
    currency,
    currencyType,
    riskLevel: riskLevel !== null && Number.isInteger(riskLevel) && (riskLevel === 0 || riskLevel === 1) ? riskLevel : null,
    bankTransactionReference: data.bank_tran_id?.trim() || null,
    sessionKey: data.sessionkey ?? null,
    diagnostics: sanitizeGatewayDiagnostics(data),
  };
}

export {
  VALIDATION_ENDPOINT,
  QUERY_ENDPOINT,
  REQUEST_TIMEOUT_MS as ORDER_REQUEST_TIMEOUT_MS,
};