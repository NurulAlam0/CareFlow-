/**
 * Gateway diagnostics are attacker/provider-controlled data and must never
 * carry card numbers, CVVs, passwords, tokens, or full PANs. The sanitiser
 * redacts sensitive keys and long digit runs, limits depth/collection size,
 * and truncates the serialized result so a hostile payload cannot bloat the
 * document.
 */

const SENSITIVE_KEY =
  /card|cvv|cvc|password|passcode|secret|token|api[_-]?key|\bpan\b|track|pin|otp|signature|ssn|nid/i;
const LONG_DIGITS = /\b\d{13,19}\b/g;
const MAX_DEPTH = 4;
const MAX_ARRAY_ITEMS = 25;
const MAX_STRING_LENGTH = 500;
const MAX_SERIALIZED_LENGTH = 8000;

function redactLongDigits(value: string): string {
  return value.replace(LONG_DIGITS, '[REDACTED]');
}

export function sanitizeGatewayDiagnostics(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    const truncated = value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
    return redactLongDigits(truncated);
  }

  if (typeof value === 'number' || typeof value === 'boolean') return value;

  if (depth >= MAX_DEPTH) return '[truncated]';

  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeGatewayDiagnostics(item, depth + 1));
  }

  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      result[key] = SENSITIVE_KEY.test(key) ? '[REDACTED]' : sanitizeGatewayDiagnostics(child, depth + 1);
    }
    const serialized = JSON.stringify(result);
    return serialized.length > MAX_SERIALIZED_LENGTH
      ? `${serialized.slice(0, MAX_SERIALIZED_LENGTH)}…`
      : result;
  }

  return String(value);
}