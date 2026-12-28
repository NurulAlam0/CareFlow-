import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_TRANSITIONS,
  PAYMENT_STATUSES,
  canTransition,
  evaluatePaymentTransition,
  isTerminalPaymentStatus,
} from '../src/server/modules/payments/payment-state';
import { sanitizeGatewayDiagnostics } from '../src/server/modules/payments/payment-sanitizer';

const verified = {
  gatewayValidationId: 'VAL-1',
  bankTransactionReference: 'BANK-1',
  validatedAt: new Date('2027-06-16T10:00:00.000Z'),
};

test('the transition table is closed and every listed edge is allowed', () => {
  assert.equal(PAYMENT_STATUSES.length, 9);
  for (const [from, targets] of Object.entries(ALLOWED_TRANSITIONS)) {
    for (const to of targets) {
      assert.equal(canTransition(from as never, to), true, `${from} -> ${to}`);
    }
  }
});

test('terminal states have no outgoing transitions and retries need a new transaction', () => {
  for (const terminal of ['paid', 'failed', 'cancelled', 'expired'] as const) {
    assert.equal(isTerminalPaymentStatus(terminal), true);
    assert.equal(ALLOWED_TRANSITIONS[terminal].length, 0);
    assert.equal(canTransition(terminal, 'created'), false);
    assert.equal(canTransition(terminal, 'failed'), false);
  }
  assert.equal(canTransition('created', 'paid'), false);
  assert.equal(canTransition('session_pending', 'paid'), false);
  assert.equal(canTransition('awaiting_payment', 'paid'), false);
});

test('duplicate delivery of the same state is a no-op, not a transition', () => {
  assert.deepEqual(evaluatePaymentTransition('paid', 'paid'), { allowed: true });
  assert.deepEqual(evaluatePaymentTransition('validation_pending', 'validation_pending'), { allowed: true });
  assert.deepEqual(evaluatePaymentTransition('review_required', 'review_required'), { allowed: true });
});

test('paid requires gateway verification evidence', () => {
  assert.deepEqual(evaluatePaymentTransition('validation_pending', 'paid', verified), { allowed: true });
  assert.deepEqual(evaluatePaymentTransition('validation_pending', 'paid', { ...verified, gatewayValidationId: '  ' }), {
    allowed: false,
    reason: 'UNVERIFIED',
  });
  assert.deepEqual(evaluatePaymentTransition('validation_pending', 'paid', { ...verified, bankTransactionReference: '' }), {
    allowed: false,
    reason: 'UNVERIFIED',
  });
  assert.deepEqual(evaluatePaymentTransition('validation_pending', 'paid', { ...verified, validatedAt: null }), {
    allowed: false,
    reason: 'UNVERIFIED',
  });
});

test('risk level 1 is never auto-paid', () => {
  assert.deepEqual(evaluatePaymentTransition('validation_pending', 'paid', { ...verified, riskLevel: 1 }), {
    allowed: false,
    reason: 'RISK_REVIEW',
  });
});

test('review_required requires an approved review and risk clearance before payment', () => {
  const approved = { ...verified, reviewStatus: 'approved' as const, riskLevel: 0 };
  assert.deepEqual(evaluatePaymentTransition('review_required', 'paid', approved), { allowed: true });
  assert.deepEqual(evaluatePaymentTransition('review_required', 'paid', { ...approved, reviewStatus: 'pending' }), {
    allowed: false,
    reason: 'REVIEW_REQUIRED',
  });
  assert.deepEqual(evaluatePaymentTransition('review_required', 'paid', { ...approved, reviewStatus: 'rejected' }), {
    allowed: false,
    reason: 'REVIEW_REQUIRED',
  });
  assert.deepEqual(evaluatePaymentTransition('review_required', 'paid', { ...approved, riskLevel: 1 }), {
    allowed: false,
    reason: 'RISK_REVIEW',
  });
});

test('a created transaction cannot jump to paid', () => {
  assert.deepEqual(evaluatePaymentTransition('created', 'paid'), { allowed: false, reason: 'INVALID' });
  assert.deepEqual(evaluatePaymentTransition('created', 'paid', verified), { allowed: false, reason: 'INVALID' });
});

test('gateway diagnostics redact sensitive keys, PANs, and deep/nested secrets', () => {
  const sanitized = sanitizeGatewayDiagnostics({
    cardNumber: '4111111111111111',
    cvv: '123',
    password: 'hunter2',
    gateway: {
      status: 'ok',
      bankRef: 'BANK-1',
      note: 'pan 1234567890123456 ok',
      nested: { token: 'secret', amount: 100 },
    },
    items: [{ amount: 100, token: 'abc' }],
  }) as Record<string, any>;

  assert.equal(sanitized.cardNumber, '[REDACTED]');
  assert.equal(sanitized.cvv, '[REDACTED]');
  assert.equal(sanitized.password, '[REDACTED]');
  assert.equal(sanitized.gateway.status, 'ok');
  assert.equal(sanitized.gateway.bankRef, 'BANK-1');
  assert.equal(sanitized.gateway.note, 'pan [REDACTED] ok');
  assert.equal(sanitized.gateway.nested.token, '[REDACTED]');
  assert.equal(sanitized.gateway.nested.amount, 100);
  assert.equal(sanitized.items[0].amount, 100);
  assert.equal(sanitized.items[0].token, '[REDACTED]');
  assert.ok(!JSON.stringify(sanitized).includes('4111111111111111'));
  assert.ok(!JSON.stringify(sanitized).includes('1234567890123456'));
});

test('gateway diagnostics are depth- and size-bounded', () => {
  const deep = sanitizeGatewayDiagnostics({ a: { b: { c: { d: { e: 'x' } } } } }) as Record<string, any>;
  assert.equal(deep.a.b.c.d, '[truncated]');

  const many = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`key${index}`, 'x'.repeat(500)]));
  const huge = sanitizeGatewayDiagnostics(many);
  assert.equal(typeof huge, 'string');
  assert.ok((huge as string).endsWith('…'));
});