import mongoose from 'mongoose';
import Link from 'next/link';
import { connectDatabase } from '@/server/config/db';
import { PaymentTransaction } from '@/server/modules/payments/payment-transaction.model';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{ reference?: string | string[] }>;

type SuccessRecord = {
  _id: string;
  merchantTransactionId: string;
  status: string;
  amountMinor: number;
  currency: string;
  paidAt: Date | null;
  appointmentId: string;
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Post-checkout confirmation page.
 *
 * Reached only through the server-side success callback after the gateway has
 * re-validated the payment (the browser redirect itself is never treated as
 * proof). The amount shown is read from the stored transaction snapshot, not
 * from query parameters.
 */
export default async function PaymentSuccessPage({ searchParams }: { searchParams: SearchParams }) {
  const reference = first((await searchParams).reference);

  let transaction: SuccessRecord | null = null;

  if (reference) {
    await connectDatabase();
    const query = mongoose.isValidObjectId(reference)
      ? { _id: reference }
      : { merchantTransactionId: reference };
    transaction = (await PaymentTransaction.findOne(query)
      .select('_id merchantTransactionId status amountMinor currency paidAt appointmentId')
      .lean()) as SuccessRecord | null;
  }

  const paid = transaction?.status === 'paid';
  const appointmentHref = transaction?.appointmentId
    ? `/patient/appointments/${transaction.appointmentId}`
    : '/patient/appointments';

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: '40px 20px' }}>
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2>Payment {paid ? 'successful' : 'status'}</h2>
            <p>SSLCommerz sandbox payment confirmation</p>
          </div>
          <Link className="secondary-button" href="/patient/appointments">
            My appointments
          </Link>
        </div>
        <div className="panel-body">
          {!transaction && (
            <div className="empty-state">
              <strong>No payment reference</strong>
              This page opens after a checkout. Return to your appointments to review the latest
              payment status.
            </div>
          )}

          {transaction && !paid && (
            <div className="empty-state">
              <strong>Payment not confirmed yet</strong>
              The gateway has not confirmed this payment as successful. Check the full payment status
              for the latest update.
              <div style={{ marginTop: 16 }}>
                <Link className="primary-button" href={`/payment/result?reference=${encodeURIComponent(transaction.merchantTransactionId)}`}>
                  View payment status
                </Link>
              </div>
            </div>
          )}

          {transaction && paid && (
            <>
              <div style={{ textAlign: 'center', padding: '10px 0 4px' }}>
                <div
                  aria-hidden="true"
                  style={{
                    width: 72,
                    height: 72,
                    margin: '0 auto 16px',
                    borderRadius: '50%',
                    background: '#e7f7ef',
                    border: '3px solid #18a06a',
                    color: '#18a06a',
                    fontSize: 38,
                    lineHeight: '66px',
                    fontWeight: 800,
                  }}
                >
                  ✓
                </div>
                <h3 style={{ margin: '0 0 6px', fontSize: 22, color: 'var(--navy)' }}>
                  Payment successful
                </h3>
                <p style={{ margin: 0, color: 'var(--muted, #5b6472)' }}>
                  Your consultation fee has been received and verified by the payment gateway.
                </p>
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 16,
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  marginTop: 24,
                  padding: '16px 18px',
                  borderRadius: 12,
                  background: '#f6f8fb',
                  border: '1px solid #e4e9f0',
                }}
              >
                <div>
                  <div className="cell-sub">Amount paid</div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--navy)' }}>
                    {(transaction.amountMinor / 100).toFixed(2)} {transaction.currency}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="cell-sub">Transaction reference</div>
                  <code>{transaction.merchantTransactionId}</code>
                </div>
              </div>

              <div className="form-grid" style={{ marginTop: 22 }}>
                <div className="field">
                  <label>Paid at</label>
                  <span>{transaction.paidAt ? new Date(transaction.paidAt).toLocaleString() : '—'}</span>
                </div>
                <div className="field">
                  <label>Verification</label>
                  <span>Confirmed by SSLCommerz gateway</span>
                </div>
              </div>

              <div className="notice-card" style={{ marginTop: 22 }}>
                <div className="notice-icon">✓</div>
                <div>
                  <strong>Appointment confirmed</strong>
                  <p>Your booking is confirmed. You can check the queue status before your visit.</p>
                </div>
              </div>

              <div
                className="notice-card"
                style={{ marginTop: 14, background: '#f2f8fc', borderColor: '#d7e6f2' }}
              >
                <div className="notice-icon" style={{ background: '#e7f1f9', color: '#2b6cb0' }}>i</div>
                <div>
                  <strong>Next: tell your doctor what&apos;s wrong</strong>
                  <p>
                    Describe your problem, symptoms and medical history in the appointment&apos;s
                    Medical information section. Your doctor reads it before the visit — in person
                    or over Zoom.
                  </p>
                  <Link className="primary-button" href={appointmentHref} style={{ marginTop: 10 }}>
                    Share symptoms with my doctor
                  </Link>
                </div>
              </div>

              <div style={{ marginTop: 24, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <Link className="primary-button" href={appointmentHref}>
                  View appointment details
                </Link>
                <Link className="secondary-button" href="/patient/appointments">
                  My appointments
                </Link>
                <Link
                  className="secondary-button"
                  href={`/payment/result?reference=${encodeURIComponent(transaction.merchantTransactionId)}`}
                >
                  Payment receipt
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
