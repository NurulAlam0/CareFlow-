import mongoose from 'mongoose';
import Link from 'next/link';
import { connectDatabase } from '@/server/config/db';
import { PaymentTransaction } from '@/server/modules/payments/payment-transaction.model';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{ reference?: string | string[] }>;

type PaymentResultRecord = {
  _id: string;
  merchantTransactionId: string;
  status: string;
  amountMinor: number;
  currency: string;
  paidAt: Date | null;
  validatedAt: Date | null;
  bankTransactionReference: string | null;
  riskLevel: number;
  reviewStatus: string;
  appointmentId: string;
};

const STATUS_LABELS: Record<string, string> = {
  created: 'Created',
  session_pending: 'Session pending',
  awaiting_payment: 'Awaiting payment',
  validation_pending: 'Verifying payment',
  paid: 'Paid',
  failed: 'Failed',
  cancelled: 'Cancelled',
  expired: 'Expired',
  review_required: 'Needs review',
};

function statusClass(status: string): string {
  if (status === 'paid') return 'status-pill';
  if (status === 'failed' || status === 'cancelled' || status === 'expired') return 'status-pill inactive';
  return 'status-pill warning';
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function PaymentResultPage({ searchParams }: { searchParams: SearchParams }) {
  const reference = first((await searchParams).reference);

  let transaction: PaymentResultRecord | null = null;

  if (reference) {
    await connectDatabase();
    const query = mongoose.isValidObjectId(reference)
      ? { _id: reference }
      : { merchantTransactionId: reference };
    transaction = (await PaymentTransaction.findOne(query)
      .select('_id merchantTransactionId status amountMinor currency paidAt validatedAt bankTransactionReference riskLevel reviewStatus appointmentId')
      .lean()) as PaymentResultRecord | null;
  }

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: '40px 20px' }}>
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2>Payment status</h2>
            <p>SSLCommerz sandbox verification result</p>
          </div>
          <Link className="secondary-button" href="/patient/appointments">My appointments</Link>
        </div>
        <div className="panel-body">
          {!reference && (
            <div className="empty-state">
              <strong>No payment reference</strong>
              This page is opened after a checkout. Return to your appointment to check the latest status.
            </div>
          )}

          {reference && !transaction && (
            <div className="empty-state">
              <strong>Payment not found</strong>
              We could not find a payment for that reference. If you completed a checkout, return to your appointment and refresh.
            </div>
          )}

          {transaction && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                <div>
                  <div className="cell-sub">Status</div>
                  <div style={{ marginTop: 6 }}>
                    <span className={statusClass(transaction.status)}>{STATUS_LABELS[transaction.status] ?? transaction.status}</span>
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="cell-sub">Amount</div>
                  <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--navy)' }}>
                    {(transaction.amountMinor / 100).toFixed(2)} {transaction.currency}
                  </div>
                </div>
              </div>

              <div className="form-grid" style={{ marginTop: 22 }}>
                <div className="field"><label>Transaction reference</label><code>{transaction.merchantTransactionId}</code></div>
                <div className="field"><label>Payment ID</label><code>{transaction._id}</code></div>
                <div className="field"><label>Bank reference</label><span>{transaction.bankTransactionReference ?? '—'}</span></div>
                <div className="field"><label>Paid at</label><span>{transaction.paidAt ? new Date(transaction.paidAt).toLocaleString() : '—'}</span></div>
                <div className="field"><label>Validated at</label><span>{transaction.validatedAt ? new Date(transaction.validatedAt).toLocaleString() : '—'}</span></div>
                <div className="field"><label>Risk / review</label><span>{transaction.riskLevel === 1 ? `Level 1 (${transaction.reviewStatus})` : 'Normal'}</span></div>
              </div>

              {transaction.status === 'paid' && (
                <div className="notice-card" style={{ marginTop: 22 }}>
                  <div className="notice-icon">✓</div>
                  <div>
                    <strong>Payment verified</strong>
                    <p>This payment was confirmed by the payment gateway, not by the browser redirect.</p>
                  </div>
                </div>
              )}

              {transaction.status === 'review_required' && (
                <div className="notice-card" style={{ marginTop: 22, background: '#fff8ec', borderColor: '#f0d9ae' }}>
                  <div className="notice-icon" style={{ background: '#fff0d6', color: '#99611b' }}>!</div>
                  <div>
                    <strong>Under review</strong>
                    <p>Risk-level 1 payments are never auto-confirmed. The care team will review this payment.</p>
                  </div>
                </div>
              )}

              {!['paid', 'failed', 'cancelled', 'expired'].includes(transaction.status) && (
                <div className="notice-card" style={{ marginTop: 22 }}>
                  <div className="notice-icon">…</div>
                  <div>
                    <strong>Payment still in progress</strong>
                    <p>The gateway has not confirmed a final result yet. Refresh this page or return to your appointment.</p>
                  </div>
                </div>
              )}

              <div style={{ marginTop: 24, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <Link className="primary-button" href={`/patient/appointments/${transaction.appointmentId}`}>
                  Back to appointment details
                </Link>
                <Link className="secondary-button" href="/patient/appointments">My appointments</Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}