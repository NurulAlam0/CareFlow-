"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CreditCard, Loader2, RefreshCw } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { toHospitalWallTime } from '@/lib/hospital-timezone';
import { MedicalIntakePanel } from '@/components/medical-intake-panel';
import { ZoomConsultationPanel } from '@/components/zoom-consultation-panel';
import { PrescriptionPanel } from '@/components/prescription-panel';
import { FollowUpPanel } from '@/components/follow-up-panel';
import { ConsultationHistoryPanel } from '@/components/consultation-history-panel';

type AppointmentDetails = {
  id: string;
  serialNumber: number;
  status: string;
  isActiveBooking: boolean;
  appointmentDate: string;
  startsAt: string | null;
  endsAt: string | null;
  reason: string | null;
  /** null when the caller role may not see intake (staff) or nothing exists yet. */
  intakeStatus: string | null;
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

const APPOINTMENT_STATUS_LABELS: Record<string, string> = {
  BOOKED: 'Booked',
  CONFIRMED: 'Confirmed',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
  NO_SHOW: 'No show',
};

const QUEUE_STATUS_LABELS: Record<string, string> = {
  NOT_CHECKED_IN: 'Not checked in',
  WAITING: 'Waiting',
  CALLED: 'Called',
  IN_CONSULTATION: 'In consultation',
  COMPLETED: 'Completed',
  NO_SHOW: 'No show',
};

const TERMINAL_STATUSES = new Set(['failed', 'cancelled', 'expired', 'paid']);
const ACTIVE_STATUSES = new Set(['created', 'session_pending', 'awaiting_payment', 'validation_pending']);

export function canPatientInitiateAppointmentPayment(
  role: WorkspaceRole,
  appointment: Pick<AppointmentDetails, 'status' | 'isActiveBooking' | 'consultationFeeMinor'> | null,
  hasPaid: boolean,
  latestPaymentStatus: string | null,
): boolean {
  return role === 'patient'
    && appointment !== null
    && appointment.isActiveBooking
    && ['BOOKED', 'CONFIRMED'].includes(appointment.status)
    && appointment.consultationFeeMinor !== null
    && appointment.consultationFeeMinor > 0
    && !hasPaid
    && latestPaymentStatus !== 'review_required';
}

function paymentClass(status: string): string {
  if (status === 'paid') return 'status-pill';
  if (TERMINAL_STATUSES.has(status)) return 'status-pill inactive';
  return 'status-pill warning';
}

function appointmentPillClass(status: string): string {
  if (status === 'CANCELLED' || status === 'NO_SHOW') return 'status-pill inactive';
  if (status === 'BOOKED') return 'status-pill warning';
  return 'status-pill';
}

function queuePillClass(queueStatus: string): string {
  if (queueStatus === 'NOT_CHECKED_IN') return 'status-pill inactive';
  if (queueStatus === 'COMPLETED' || queueStatus === 'NO_SHOW') return 'status-pill warning';
  return 'status-pill';
}

/** Hospital-local wall time (`HH:mm`, Asia/Dhaka) — never the browser timezone. */
function timeLabel(iso: string | null): string | null {
  if (!iso) return null;
  return toHospitalWallTime(iso).slice(11, 16);
}

function dateLabel(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/** Missing values stay visible but clearly "absent" instead of a bare dash. */
function valueOr(value: string | null | undefined, fallback = 'Not available') {
  if (value) return <>{value}</>;
  return <span style={{ color: '#8a969f' }}>{fallback}</span>;
}

function newIdempotencyKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `pay-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

type Guidance = {
  tone: 'success' | 'info' | 'warning' | 'danger';
  title: string;
  text: string;
};

/**
 * Plain-language "what happens next" for the patient. Returns null for staff
 * roles and for states that need no explanation, so the banner never blocks
 * or repeats the actions already available on the page.
 */
function nextStepGuidance(input: {
  isPatient: boolean;
  isDoctor: boolean;
  appointment: AppointmentDetails;
  paid: PaymentStatus | null;
  canStartPayment: boolean;
  intakeStatus: string | null;
}): Guidance | null {
  const { isPatient, isDoctor, appointment, paid, canStartPayment, intakeStatus } = input;
  const intakeShared = intakeStatus === 'submitted' || intakeStatus === 'reviewed';

  // The doctor's version of the banner: whether the patient has sent symptoms.
  if (isDoctor) {
    if (!['BOOKED', 'CONFIRMED'].includes(appointment.status)) return null;
    if (intakeStatus === 'submitted') {
      return {
        tone: 'info',
        title: 'Patient has submitted symptoms',
        text: 'Open the Medical information section below to review the symptoms, history and reports the patient shared.',
      };
    }
    if (intakeStatus === 'draft') {
      return {
        tone: 'info',
        title: 'Patient is filling in medical information',
        text: 'A draft exists in the Medical information section below. Drafts are visible to you; submitted information arrives marked as submitted.',
      };
    }
    return {
      tone: 'warning',
      title: 'No medical information yet',
      text: 'The patient has not shared symptoms or medical history for this visit. You can still proceed from the booking reason shown below.',
    };
  }

  if (!isPatient) return null;

  const queue = appointment.queueStatus;
  const serial = appointment.serialNumber ? ` (serial #${appointment.serialNumber})` : '';

  if (appointment.status === 'CANCELLED') {
    return {
      tone: 'danger',
      title: 'Appointment cancelled',
      text: 'This appointment was cancelled. You can book a new appointment whenever you are ready.',
    };
  }
  if (appointment.status === 'NO_SHOW') {
    return {
      tone: 'warning',
      title: 'Marked as no show',
      text: 'This appointment was not attended. Contact reception if you would like to rebook it.',
    };
  }
  if (appointment.status === 'COMPLETED') {
    return {
      tone: 'success',
      title: 'Visit completed',
      text: 'Your consultation is finished. Prescriptions and bills for this visit are available below.',
    };
  }
  if (queue === 'IN_CONSULTATION') {
    return { tone: 'success', title: 'With the doctor now', text: 'Your consultation is in progress.' };
  }
  if (queue === 'CALLED') {
    return {
      tone: 'info',
      title: 'It is your turn',
      text: 'You have been called — please go to the consultation room now.',
    };
  }
  if (queue === 'WAITING') {
    return {
      tone: 'info',
      title: 'Waiting for your turn',
      text: `You are checked in${serial}. Please stay in the waiting area.`,
    };
  }
  if (paid) {
    if (!intakeShared) {
      return {
        tone: 'info',
        title: 'Next: share your symptoms with your doctor',
        text: 'Your payment is confirmed. Before the visit, describe your problem in the Medical information section below — your doctor reads it to prepare for your consultation (in person or on Zoom).',
      };
    }
    return {
      tone: 'success',
      title: 'You are all set',
      text: `Your payment is confirmed, your symptoms are shared with the doctor, and this appointment is booked. Arrive about 15 minutes early and check in at reception.`,
    };
  }
  if (canStartPayment) {
    return {
      tone: 'info',
      title: 'Payment pending',
      text: 'Pay the consultation fee to confirm your booking. The appointment is confirmed only after the gateway verifies the payment.',
    };
  }
  if (appointment.consultationFeeMinor === null || appointment.consultationFeeMinor <= 0) {
    if (!intakeShared) {
      return {
        tone: 'info',
        title: 'Next: share your symptoms with your doctor',
        text: 'No payment is needed for this appointment. Describe your problem in the Medical information section below so your doctor can prepare for your visit.',
      };
    }
    return {
      tone: 'success',
      title: 'Appointment confirmed',
      text: 'Your symptoms are shared with the doctor. Please arrive a few minutes early and check in at reception.',
    };
  }
  if (queue === 'NOT_CHECKED_IN') {
    return {
      tone: 'info',
      title: 'Check in when you arrive',
      text: 'Please check in at the reception counter on arrival to join the queue.',
    };
  }
  return null;
}

const GUIDANCE_TONES: Record<Guidance['tone'], { background: string; borderColor: string; iconBg: string; iconColor: string; icon: string }> = {
  success: { background: '#f4faf7', borderColor: '#d7e8e1', iconBg: '#e7f7ef', iconColor: '#18a06a', icon: '✓' },
  info: { background: '#f2f8fc', borderColor: '#d7e6f2', iconBg: '#e7f1f9', iconColor: '#2b6cb0', icon: 'i' },
  warning: { background: '#fff8ec', borderColor: '#f0d9ae', iconBg: '#fff0d6', iconColor: '#99611b', icon: '!' },
  danger: { background: '#fff2f2', borderColor: '#f2d7d7', iconBg: '#ffe9e9', iconColor: '#a73333', icon: '✕' },
};

function GuidanceBanner({ guidance }: { guidance: Guidance }) {
  const tone = GUIDANCE_TONES[guidance.tone];
  return (
    <div
      className="notice-card"
      role="status"
      style={{ marginBottom: 18, background: tone.background, borderColor: tone.borderColor }}
    >
      <div className="notice-icon" style={{ background: tone.iconBg, color: tone.iconColor, fontWeight: 800 }}>
        {tone.icon}
      </div>
      <div>
        <strong>{guidance.title}</strong>
        <p>{guidance.text}</p>
      </div>
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="panel" style={{ marginBottom: 18 }} aria-busy="true" aria-live="polite">
      <div className="panel-body">
        <div className="hf-skeleton" style={{ height: 20, width: '35%', marginBottom: 16 }} />
        <div className="hf-skeleton" style={{ height: 14, width: '72%', marginBottom: 10 }} />
        <div className="hf-skeleton" style={{ height: 14, width: '58%', marginBottom: 10 }} />
        <div className="hf-skeleton" style={{ height: 14, width: '44%' }} />
        <div className="cell-sub" style={{ marginTop: 18 }}>Loading appointment…</div>
      </div>
    </div>
  );
}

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
  const [paymentsError, setPaymentsError] = useState('');
  const [paying, setPaying] = useState(false);
  const [actionError, setActionError] = useState('');
  // Kept in sync by the intake panel so the guidance banner reacts immediately
  // when the patient submits their symptoms.
  const [intakeStatus, setIntakeStatus] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  // The two requests are settled independently: a payment-status failure must
  // never hide the appointment itself (and vice versa).
  const load = useCallback(async (silent = false) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setLoading(true);
    const [appointmentResult, paymentResult] = await Promise.allSettled([
      apiRequest<{ appointment: AppointmentDetails }>(`/appointments/${appointmentId}`),
      apiRequest<{ payments: PaymentStatus[] }>(`/payments/appointment/${appointmentId}`),
    ]);
    if (requestId !== requestIdRef.current) return;

    if (appointmentResult.status === 'fulfilled') {
      setAppointment(appointmentResult.value.appointment);
      setIntakeStatus(appointmentResult.value.appointment.intakeStatus ?? null);
      setError('');
    } else {
      const reason = appointmentResult.reason;
      setError(reason instanceof Error ? reason.message : 'Unable to load this appointment.');
    }

    if (paymentResult.status === 'fulfilled') {
      setPayments(paymentResult.value.payments);
      setPaymentsError('');
    } else {
      const reason = paymentResult.reason;
      setPaymentsError(reason instanceof Error ? reason.message : 'Unable to load payment status.');
    }

    if (!silent) setLoading(false);
  }, [appointmentId]);

  useEffect(() => { void load(); }, [load]);

  const paid = payments.find((payment) => payment.status === 'paid') ?? null;
  const latest = payments[0] ?? null;
  const canStartPayment = canPatientInitiateAppointmentPayment(
    role,
    appointment,
    Boolean(paid),
    latest?.status ?? null,
  );
  const canRetry = canStartPayment && latest !== null && ACTIVE_STATUSES.has(latest.status);
  const isPatient = role === 'patient';

  // Quiet background refresh while a payment (or a failed status load) is in
  // flight, so the page recovers without the user pressing anything.
  useEffect(() => {
    if (!appointment || paid) return;
    const shouldPoll = paymentsError
      || (latest !== null && latest.status !== 'review_required' && !TERMINAL_STATUSES.has(latest.status));
    if (!shouldPoll) return;
    const timer = setInterval(() => { void load(true); }, 5000);
    return () => clearInterval(timer);
  }, [appointment, paid, latest?.id, latest?.status, paymentsError, load]);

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

  const backHref =
    role === 'patient' ? '/patient/appointments'
      : role === 'doctor' ? '/doctor/appointments'
        : role === 'admin' ? '/admin/appointments'
          : '/receptionist/appointments';

  const guidance = appointment
    ? nextStepGuidance({
      isPatient,
      isDoctor: role === 'doctor',
      appointment,
      paid,
      canStartPayment,
      intakeStatus,
    })
    : null;

  const payButton = canStartPayment ? (
    <button className="primary-button" onClick={() => void handlePay()} disabled={paying}>
      {paying && <Loader2 size={15} style={{ animation: 'hf-spin 0.8s linear infinite' }} />}
      {paying ? 'Redirecting to checkout…' : canRetry ? 'Retry payment' : 'Pay now'}
    </button>
  ) : null;

  const payNote = (
    <div className="cell-sub" style={{ marginTop: 8 }}>
      You will be redirected to the SSLCommerz sandbox checkout. The appointment is confirmed only
      after gateway verification.
    </div>
  );

  return (
    <div>
      <div className="section-heading" style={{ marginTop: 0 }}>
        <div>
          <h2>Appointment details</h2>
          <p>
            {isPatient
              ? 'Your appointment, medical information and payment status in one workspace.'
              : 'Appointment workspace for your role.'}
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

      {loading && !appointment && !error && <LoadingSkeleton />}

      {error && !appointment && !loading && (
        <div className="empty-state" role="alert">
          <strong>We could not load this appointment</strong>
          {error}
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 18, flexWrap: 'wrap' }}>
            <button className="primary-button" onClick={() => void load()} disabled={loading}>
              Try again
            </button>
            <Link className="secondary-button" href={backHref}>
              Back to list
            </Link>
          </div>
        </div>
      )}

      {error && appointment && (
        <div
          className="form-error"
          role="alert"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}
        >
          <span>Could not refresh the latest details. Showing the last loaded information. ({error})</span>
          <button className="secondary-button" onClick={() => void load()} disabled={loading} style={{ padding: '7px 12px' }}>
            Retry
          </button>
        </div>
      )}

      {appointment && (
        <>
          {guidance && <GuidanceBanner guidance={guidance} />}

          <section className="panel" style={{ marginBottom: 18 }}>
            <div className="panel-header">
              <div>
                <h2>Overview</h2>
                <p>Appointment, clinician and visit details.</p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <span className={appointmentPillClass(appointment.status)}>
                  {APPOINTMENT_STATUS_LABELS[appointment.status] ?? appointment.status}
                </span>
                <span className={queuePillClass(appointment.queueStatus)}>
                  {QUEUE_STATUS_LABELS[appointment.queueStatus] ?? appointment.queueStatus}
                </span>
              </div>
            </div>
            <div className="panel-body">
              <div className="form-grid">
                <div className="field">
                  <label>Doctor</label>
                  <span>
                    {appointment.doctor
                      ? `${appointment.doctor.fullName ?? appointment.doctor.doctorCode}${appointment.doctor.specialty ? ` · ${appointment.doctor.specialty}` : ''}`
                      : <span style={{ color: '#8a969f' }}>Not available</span>}
                  </span>
                </div>
                <div className="field">
                  <label>Department</label>
                  <span>{valueOr(appointment.department?.name)}</span>
                </div>
                <div className="field">
                  <label>Date</label>
                  <span>{dateLabel(appointment.appointmentDate)}</span>
                </div>
                <div className="field">
                  <label>Time</label>
                  <span>
                    {timeLabel(appointment.startsAt)
                      ? `${timeLabel(appointment.startsAt)}–${timeLabel(appointment.endsAt) ?? '—'} (Asia/Dhaka)`
                      : <span style={{ color: '#8a969f' }}>Not scheduled</span>}
                  </span>
                </div>
                <div className="field">
                  <label>Serial number</label>
                  <span>#{appointment.serialNumber}</span>
                </div>
                <div className="field">
                  <label>Queue status</label>
                  <span>{QUEUE_STATUS_LABELS[appointment.queueStatus] ?? appointment.queueStatus}</span>
                </div>
                <div className="field">
                  <label>Consultation fee</label>
                  <span>
                    {appointment.consultationFeeMinor !== null && appointment.consultationFeeMinor > 0
                      ? `${(appointment.consultationFeeMinor / 100).toFixed(2)} ${appointment.currency}`
                      : <span style={{ color: '#8a969f' }}>No fee payable</span>}
                  </span>
                </div>
                <div className="field">
                  <label>Reason</label>
                  <span>{valueOr(appointment.reason, 'No reason given')}</span>
                </div>
                <div className="field">
                  <label>Patient</label>
                  <span>
                    {appointment.patient
                      ? `${appointment.patient.fullName ?? 'Patient'} (${appointment.patient.patientNumber})`
                      : <span style={{ color: '#8a969f' }}>Not available</span>}
                  </span>
                </div>
                <div className="field">
                  <label>Appointment ID</label>
                  <code>{appointment.id}</code>
                </div>
              </div>
            </div>
          </section>

          <MedicalIntakePanel
            appointmentId={appointmentId}
            role={role}
            appointmentStatus={appointment.status}
            onIntakeStatusChange={setIntakeStatus}
          />

          <ZoomConsultationPanel appointmentId={appointmentId} role={role} />

          <PrescriptionPanel appointmentId={appointmentId} role={role} />

          <FollowUpPanel appointmentId={appointmentId} role={role} />

          <ConsultationHistoryPanel appointmentId={appointmentId} role={role} />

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

              {paymentsError && (
                <div
                  className="notice-card"
                  role="alert"
                  style={{ marginBottom: 16, background: '#fff8ec', borderColor: '#f0d9ae' }}
                >
                  <div className="notice-icon" style={{ background: '#fff0d6', color: '#99611b' }}>!</div>
                  <div>
                    <strong>Payment status unavailable</strong>
                    <p>We could not load payment information right now. The rest of this page still works.</p>
                  </div>
                  <button
                    className="secondary-button"
                    onClick={() => void load(true)}
                    disabled={loading}
                    style={{ marginLeft: 'auto' }}
                  >
                    Retry
                  </button>
                </div>
              )}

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
                    <div className="field"><label>Bank reference</label><span>{valueOr(paid.bankTransactionReference)}</span></div>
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
                  <div style={{ marginTop: 16, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <Link className="primary-button" href={`/payment/success?reference=${paid.merchantTransactionId}`}>
                      View success page
                    </Link>
                    <Link className="secondary-button" href={`/payment/result?reference=${paid.merchantTransactionId}`}>
                      View receipt
                    </Link>
                  </div>
                </div>
              )}

              {!paid && latest && !paymentsError && (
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
                        <p>
                          {canStartPayment
                            ? 'This appointment is still unconfirmed. You can start a new payment attempt.'
                            : 'A new payment attempt is unavailable because this appointment is no longer payable.'}
                        </p>
                      </div>
                    </div>
                  )}

                  {payButton && (
                    <div style={{ marginTop: 18 }}>
                      {payButton}
                      {payNote}
                    </div>
                  )}

                  {!canStartPayment && !paid && isPatient && latest?.status === 'review_required' && (
                    <div className="cell-sub" style={{ marginTop: 14 }}>
                      This payment requires review. No new payment can be started until the care team acts on it.
                    </div>
                  )}
                  {!canStartPayment && !paid && isPatient && latest?.status !== 'review_required' && (
                    <div className="cell-sub" style={{ marginTop: 14 }}>
                      {!appointment.isActiveBooking
                        ? 'This appointment is no longer active, so no new payment can be started.'
                        : appointment.consultationFeeMinor === null || appointment.consultationFeeMinor <= 0
                          ? 'No consultation fee is payable for this appointment.'
                          : 'A new payment cannot be started for this appointment right now.'}
                    </div>
                  )}
                  {!canStartPayment && !paid && !isPatient && (
                    <div className="cell-sub" style={{ marginTop: 14 }}>
                      Payment status is shown for authorized staff. No payment action is available from this workspace.
                    </div>
                  )}
                </div>
              )}

              {!paid && !latest && !paymentsError && (
                <div className="empty-state">
                  <strong>No payment attempt yet</strong>
                  {isPatient
                    ? canStartPayment
                      ? 'Start a payment to pay the consultation fee and confirm your appointment.'
                      : !appointment.isActiveBooking
                        ? 'This appointment is no longer active, so no payment can be started for it.'
                        : appointment.consultationFeeMinor === null || appointment.consultationFeeMinor <= 0
                          ? 'No consultation fee is payable for this appointment — nothing to pay here.'
                          : 'A payment cannot be started for this appointment right now.'
                    : 'No payment has been initiated for this appointment yet.'}
                  {payButton && (
                    <div style={{ marginTop: 16 }}>
                      {payButton}
                      {payNote}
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
        </>
      )}
    </div>
  );
}
