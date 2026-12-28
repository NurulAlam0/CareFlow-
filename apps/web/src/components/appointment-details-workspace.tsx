"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CreditCard, Loader2, RefreshCw } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { MedicalIntakePanel } from '@/components/medical-intake-panel';
import { ZoomConsultationPanel } from '@/components/zoom-consultation-panel';
import { PrescriptionPanel } from '@/components/prescription-panel';
import { FollowUpPanel } from '@/components/follow-up-panel';

type AppointmentDetails = {
  id: string;
  serialNumber: number;
  status: string;
  appointmentDate: string;
  startsAt: string | null;
  endsAt: string | null;
  reason: string | null;
  queueStatus: string;
  consultationFeeMinor: number | null;
  currency: string;
  doctor: { id: string; doctorCode: string; specialty: string | null; fullName: string | null } | null;
  department: { id: string; name: string } | null;
  patient: { id: string; patientNumber: string; fullName: string | null } | null;
};

type PaymentStatus = {
  id: string;
  merchantTransactionId: string;
  status: string;
  amountMinor: number;
  currency: string;
  paidAt: string | null;
  validatedAt: string | null;
  riskLevel: number;
  reviewStatus: string;
  bankTransactionReference: string | null;
  createdAt: string;
};

type WorkspaceRole = 'patient' | 'doctor' | 'admin' | 'receptionist';

const PAYMENT_STATUS_LABELS: Record<string, string> = {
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

const TERMINAL_STATUSES = new Set(['failed', 'cancelled', 'expired', 'paid']);
const ACTIVE_STATUSES = new Set(['created', 'session_pending', 'awaiting_payment', 'validation_pending']);

function paymentClass(status: string): string {
  if (status === 'paid') return 'status-pill';
  if (TERMINAL_STATUSES.has(status)) return 'status-pill inactive';
  return 'status-pill warning';
}

function timeLabel(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function newIdempotencyKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `pay-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const FUTURE_SECTIONS = [
  {
    title: 'Consultation History',
    note: 'Authorized consultation notes and records will be available here.',
  },
];

export function AppointmentDetailsWorkspace({
  appointmentId,
  role,
}: {
  appointmentId: string;
  role: WorkspaceRole;
}) {
  const [appointment, setAppointment] = useState<AppointmentDetails | null>(null);
  const [payments, setPayments] = useState<PaymentStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [paying, setPaying] = useState(false);
  const [actionError, setActionError] = useState('');
  const requestIdRef = useRef(0);

  const load = useCallback(async (silent = false) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setLoading(true);
    setError('');
    try {
      const [appointmentResult, paymentResult] = await Promise.all([
        apiRequest<AppointmentDetails>(`/appointments/${appointmentId}`),
        apiRequest<{ payments: PaymentStatus[] }>(`/payments/appointment/${appointmentId}`),
      ]);
      if (requestId !== requestIdRef.current) return;
      setAppointment(appointmentResult);
      setPayments(paymentResult.payments);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load this appointment.');
    } finally {
      if (requestId === requestIdRef.current && !silent) setLoading(false);
    }
  }, [appointmentId]);

  useEffect(() => { void load(); }, [load]);

  const paid = payments.find((payment) => payment.status === 'paid') ?? null;
  const latest = payments[0] ?? null;
  const canStartPayment =
    role === 'patient' &&
    !paid &&
    (latest === null || (latest !== null && latest.status !== 'review_required'));
  const canRetry = canStartPayment && latest !== null && ACTIVE_STATUSES.has(latest.status);

  useEffect(() => {
    if (!appointment || paid || !latest) return;
    if (latest.status === 'review_required' || TERMINAL_STATUSES.has(latest.status)) return;
    const timer = setInterval(() => { void load(true); }, 5000);
    return () => clearInterval(timer);
  }, [appointment, paid, latest?.id, latest?.status, load]);

  async function handlePay() {
    setPaying(true);
    setActionError('');
    try {
      const result = await apiRequest<{ checkoutUrl: string }>('/payments/initiate', {
        method: 'POST',
        body: JSON.stringify({ appointmentId, idempotencyKey: newIdempotencyKey() }),
      });
      window.location.assign(result.checkoutUrl);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to start the payment.');
      setPaying(false);
    }
  }

  const isPatient = role === 'patient';
  const backHref =
    role === 'patient' ? '/patient/appointments'
      : role === 'doctor' ? '/doctor/appointments'
        : role === 'admin' ? '/admin/appointments'
          : '/receptionist/appointments';

  return (
    <div>
      <div className="section-heading" style={{ marginTop: 0 }}>
        <div>
          <h2>Appointment details</h2>
          <p>
            {isPatient ? 'Your appointment, medical information and payment status in one workspace.' : 'Appointment workspace for your role.'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button className="secondary-button" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
          <Link className="secondary-button" href={backHref}>
            Back to list
          </Link>
        </div>
      </div>

      {error && <div className="form-error" role="alert">{error}</div>}

      {loading && !appointment && <div className="empty-state"><Loader2 size={20} style={{ animation: 'hf-spin 0.8s linear infinite' }} /> Loading appointment…</div>}

      {appointment && (
        <>
          <section className="panel" style={{ marginBottom: 18 }}>
            <div className="panel-header">
              <div>
                <h2>Overview</h2>
                <p>Appointment, clinician and visit details.</p>
              </div>
              <span className={appointment.status === 'CANCELLED' || appointment.status === 'NO_SHOW' ? 'status-pill inactive' : 'status-pill'}>
                {appointment.status}
              </span>
            </div>
            <div className="panel-body">
              <div className="form-grid">
                <div className="field"><label>Doctor</label><span>{appointment.doctor?.fullName ?? '—'}{appointment.doctor?.specialty ? ` · ${appointment.doctor.specialty}` : ''}</span></div>
                <div className="field"><label>Department</label><span>{appointment.department?.name ?? '—'}</span></div>
                <div className="field"><label>Date</label><span>{appointment.appointmentDate}</span></div>
                <div className="field"><label>Time</label><span>{timeLabel(appointment.startsAt)}–{timeLabel(appointment.endsAt)} (Asia/Dhaka)</span></div>
                <div className="field"><label>Serial number</label><span>#{appointment.serialNumber}</span></div>
                <div className="field"><label>Queue status</label><span>{appointment.queueStatus}</span></div>
                <div className="field"><label>Consultation fee</label><span>{appointment.consultationFeeMinor !== null ? `${(appointment.consultationFeeMinor / 100).toFixed(2)} ${appointment.currency}` : '—'}</span></div>
                <div className="field"><label>Reason</label><span>{appointment.reason || '—'}</span></div>
                <div className="field"><label>Patient</label><span>{appointment.patient?.fullName ?? '—'} ({appointment.patient?.patientNumber ?? '—'})</span></div>
                <div className="field"><label>Appointment ID</label><code>{appointment.id}</code></div>
              </div>
            </div>
          </section>

          <MedicalIntakePanel
            appointmentId={appointmentId}
            role={role}
            appointmentStatus={appointment.status}
          />

          <ZoomConsultationPanel appointmentId={appointmentId} role={role} />

          <PrescriptionPanel appointmentId={appointmentId} role={role} />

          <FollowUpPanel appointmentId={appointmentId} role={role} />

          <section className="panel" style={{ marginBottom: 18 }}>
            <div className="panel-header">
              <div>
                <h2>Payment &amp; Receipt</h2>
                <p>Verified SSLCommerz sandbox payment status for this appointment.</p>
              </div>
              <CreditCard size={20} style={{ color: 'var(--teal)' }} />
            </div>
            <div className="panel-body">
              {actionError && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{actionError}</div>}

              {paid && (
                <div style={{ border: '1px solid #d7e8e1', background: '#f4faf7', borderRadius: 12, padding: 18 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                    <div>
                      <div className="cell-sub">Payment status</div>
                      <div style={{ marginTop: 4 }}><span className="status-pill">Paid</span></div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className="cell-sub">Amount</div>
                      <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--navy)' }}>
                        {(paid.amountMinor / 100).toFixed(2)} {paid.currency}
                      </div>
                    </div>
                  </div>
                  <div className="form-grid" style={{ marginTop: 18 }}>
                    <div className="field"><label>Transaction reference</label><code>{paid.merchantTransactionId}</code></div>
                    <div className="field"><label>Bank reference</label><span>{paid.bankTransactionReference ?? '—'}</span></div>
                    <div className="field"><label>Paid at</label><span>{paid.paidAt ? new Date(paid.paidAt).toLocaleString() : '—'}</span></div>
                    <div className="field"><label>Payment ID</label><code>{paid.id}</code></div>
                  </div>
                  <div className="notice-card" style={{ marginTop: 18, background: '#ffffff', borderColor: '#d7e8e1' }}>
                    <div className="notice-icon">✓</div>
                    <div>
                      <strong>Payment verified</strong>
                      <p>Confirmed by the payment gateway — not by the browser redirect.</p>
                    </div>
                  </div>
                  <div style={{ marginTop: 16 }}>
                    <Link className="secondary-button" href={`/payment/result?reference=${paid.merchantTransactionId}`}>View receipt</Link>
                  </div>
                </div>
              )}

              {!paid && latest && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                    <div>
                      <div className="cell-sub">Latest payment attempt</div>
                      <div style={{ marginTop: 4 }}><span className={paymentClass(latest.status)}>{PAYMENT_STATUS_LABELS[latest.status] ?? latest.status}</span></div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className="cell-sub">Amount</div>
                      <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--navy)' }}>
                        {(latest.amountMinor / 100).toFixed(2)} {latest.currency}
                      </div>
                    </div>
                  </div>

                  {latest.status === 'review_required' && (
                    <div className="notice-card" style={{ marginTop: 18, background: '#fff8ec', borderColor: '#f0d9ae' }}>
                      <div className="notice-icon" style={{ background: '#fff0d6', color: '#99611b' }}>!</div>
                      <div>
                        <strong>Under review</strong>
                        <p>Risk-level 1 payments are never auto-confirmed. The care team will review this payment.</p>
                      </div>
                    </div>
                  )}

                  {latest.status === 'awaiting_payment' && (
                    <div className="notice-card" style={{ marginTop: 18 }}>
                      <div className="notice-icon">…</div>
                      <div>
                        <strong>Waiting for payment</strong>
                        <p>Complete the SSLCommerz sandbox checkout, or retry with a new session.</p>
                      </div>
                    </div>
                  )}

                  {(latest.status === 'failed' || latest.status === 'cancelled' || latest.status === 'expired') && (
                    <div className="notice-card" style={{ marginTop: 18 }}>
                      <div className="notice-icon">!</div>
                      <div>
                        <strong>Payment not completed</strong>
                        <p>This appointment is still unconfirmed. You can start a new payment attempt.</p>
                      </div>
                    </div>
                  )}

                  {canStartPayment && (
                    <div style={{ marginTop: 18 }}>
                      <button className="primary-button" onClick={() => void handlePay()} disabled={paying}>
                        {paying ? 'Redirecting to checkout…' : canRetry ? 'Retry Payment' : 'Pay Now'}
                      </button>
                      <div className="cell-sub" style={{ marginTop: 8 }}>
                        You will be redirected to the SSLCommerz sandbox checkout. The appointment is confirmed only after gateway verification.
                      </div>
                    </div>
                  )}

                  {!canStartPayment && !paid && isPatient && latest?.status === 'review_required' && (
                    <div className="cell-sub" style={{ marginTop: 14 }}>
                      This payment requires review. No new payment can be started until the care team acts on it.
                    </div>
                  )}
                  {!canStartPayment && !paid && !isPatient && (
                    <div className="cell-sub" style={{ marginTop: 14 }}>
                      Payment status is shown for authorized staff. No payment action is available from this workspace.
                    </div>
                  )}
                </div>
              )}

              {!paid && !latest && (
                <div className="empty-state">
                  <strong>No payment attempt yet</strong>
                  {isPatient ? 'Start a payment to pay the consultation fee and confirm your appointment.' : 'No payment has been initiated for this appointment yet.'}
                  {canStartPayment && (
                    <div style={{ marginTop: 16 }}>
                      <button className="primary-button" onClick={() => void handlePay()} disabled={paying}>
                        {paying ? 'Redirecting to checkout…' : 'Pay Now'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {payments.length > 1 && (
                <div style={{ marginTop: 22 }}>
                  <div className="cell-sub" style={{ marginBottom: 8 }}>Payment attempts</div>
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>Reference</th><th>Status</th><th>Amount</th><th>Started</th></tr></thead>
                      <tbody>
                        {payments.map((payment) => (
                          <tr key={payment.id}>
                            <td><code>{payment.merchantTransactionId}</code></td>
                            <td><span className={paymentClass(payment.status)}>{PAYMENT_STATUS_LABELS[payment.status] ?? payment.status}</span></td>
                            <td>{(payment.amountMinor / 100).toFixed(2)} {payment.currency}</td>
                            <td className="cell-sub">{new Date(payment.createdAt).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </section>

          {FUTURE_SECTIONS.map((section) => (
            <section className="panel" key={section.title} style={{ marginBottom: 18 }}>
              <div className="panel-header">
                <div><h2>{section.title}</h2><p>Part of this appointment workspace.</p></div>
                <span className="status-pill warning">Coming soon</span>
              </div>
              <div className="panel-body">
                <p className="cell-sub" style={{ margin: 0 }}>{section.note} No action is available in this update.</p>
              </div>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
