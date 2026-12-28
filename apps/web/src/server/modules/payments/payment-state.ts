/**
 * Payment lifecycle states and the explicit transition table.
 *
 * The table is deliberately closed: states not listed cannot be reached. A
 * payment is never "paid" by a status name alone — the domain service also
 * requires verified gateway evidence and a risk review decision (see
 * evaluatePaymentTransition).
 */
export const PAYMENT_STATUSES = [
  'created',
  'session_pending',
  'awaiting_payment',
  'validation_pending',
  'paid',
  'failed',
  'cancelled',
  'expired',
  'review_required',
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const REVIEW_STATUSES = ['none', 'pending', 'approved', 'rejected'] as const;

export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const PAYMENT_PROVIDERS = ['sslcommerz'] as const;

export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

/** Terminal attempts: a retry must be a new transaction, not a state reset. */
export const TERMINAL_PAYMENT_STATUSES = ['paid', 'failed', 'cancelled', 'expired'] as const;

export const ACTIVE_PAYMENT_STATUSES = [
  'created',
  'session_pending',
  'awaiting_payment',
  'validation_pending',
  'review_required',
] as const;

export type ActivePaymentStatus = (typeof ACTIVE_PAYMENT_STATUSES)[number];

export const ALLOWED_TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  created: ['session_pending', 'review_required', 'cancelled', 'expired'],
  session_pending: ['awaiting_payment', 'failed', 'cancelled', 'expired'],
  awaiting_payment: ['validation_pending', 'review_required', 'failed', 'cancelled', 'expired'],
  validation_pending: ['paid', 'review_required', 'failed', 'cancelled', 'expired'],
  paid: [],
  failed: [],
  cancelled: [],
  expired: [],
  review_required: ['paid', 'failed', 'cancelled'],
};

export function isPaymentStatus(value: unknown): value is PaymentStatus {
  return typeof value === 'string' && (PAYMENT_STATUSES as readonly string[]).includes(value);
}

export function isReviewStatus(value: unknown): value is ReviewStatus {
  return typeof value === 'string' && (REVIEW_STATUSES as readonly string[]).includes(value);
}

export function isTerminalPaymentStatus(status: PaymentStatus): boolean {
  return (TERMINAL_PAYMENT_STATUSES as readonly PaymentStatus[]).includes(status);
}

export function isActivePaymentStatus(status: PaymentStatus): boolean {
  return (ACTIVE_PAYMENT_STATUSES as readonly PaymentStatus[]).includes(status);
}

export function canTransition(from: PaymentStatus, to: PaymentStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export interface PaymentTransitionGuard {
  riskLevel?: number | null;
  reviewStatus?: ReviewStatus | null;
  gatewayValidationId?: string | null;
  bankTransactionReference?: string | null;
  validatedAt?: Date | null;
}

export type TransitionDenialReason =
  | 'TERMINAL'
  | 'INVALID'
  | 'UNVERIFIED'
  | 'RISK_REVIEW'
  | 'REVIEW_REQUIRED';

export type TransitionEvaluation =
  | { allowed: true }
  | { allowed: false; reason: TransitionDenialReason };

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Pure decision helper shared by the domain service and unit tests.
 *
 * Rules:
 * - the same state is a duplicate/no-op, not a transition;
 * - terminal states accept no outgoing transitions;
 * - `paid` requires verified gateway evidence (validation ID + bank reference +
 *   validated timestamp), risk level other than 1, and an approved review when
 *   the transaction is already in `review_required`.
 */
export function evaluatePaymentTransition(
  current: PaymentStatus,
  next: PaymentStatus,
  guard: PaymentTransitionGuard = {},
): TransitionEvaluation {
  if (current === next) return { allowed: true };
  if (isTerminalPaymentStatus(current)) return { allowed: false, reason: 'TERMINAL' };
  if (!canTransition(current, next)) return { allowed: false, reason: 'INVALID' };

  if (next === 'paid') {
    if (guard.riskLevel === 1) return { allowed: false, reason: 'RISK_REVIEW' };
    if (guard.reviewStatus === 'rejected') return { allowed: false, reason: 'REVIEW_REQUIRED' };
    if (current === 'review_required' && guard.reviewStatus !== 'approved') {
      return { allowed: false, reason: 'REVIEW_REQUIRED' };
    }
    if (!hasText(guard.gatewayValidationId) || !hasText(guard.bankTransactionReference) || !guard.validatedAt) {
      return { allowed: false, reason: 'UNVERIFIED' };
    }
  }

  return { allowed: true };
}