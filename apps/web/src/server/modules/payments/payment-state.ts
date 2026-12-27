export const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  created: ['session_pending', 'cancelled', 'expired'],
  session_pending: ['awaiting_payment', 'failed', 'cancelled', 'expired'],
  awaiting_payment: ['validation_pending', 'failed', 'cancelled', 'expired'],
  validation_pending: ['paid', 'review_required', 'failed', 'cancelled'],
  paid: [],
  failed: ['created'],
  cancelled: ['created'],
  expired: ['created'],
  review_required: ['paid', 'failed', 'cancelled'],
};

export function canTransition(from: string, to: string): boolean {
  return (ALLOWED_TRANSITIONS[from] ?? []).includes(to);
}
