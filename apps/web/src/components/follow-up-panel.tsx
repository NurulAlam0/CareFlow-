"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, CalendarCheck, Clock, Loader2, RefreshCw } from 'lucide-react';
import { apiRequest } from '@/lib/api';

type FuRole = 'patient' | 'doctor' | 'admin' | 'receptionist';

type BookedAppointment = {
  id: string;
  status: string;
  appointmentDate: string;
  serialNumber: number;
  startsAt: string | null;
  endsAt: string | null;
  consultationFeeMinor: number | null;
  currency: string;
  reason: string | null;
};

type FollowUpItem = {
  id: string;
  appointmentId: string;
  doctorId: string;
  patientId: string;
  suggestedAt: string;
  reason: string;
  instructions: string | null;
  status: 'recommended' | 'booking' | 'booked';
  bookedAppointmentId: string | null;
  createdAt: string;
  bookedAppointment: BookedAppointment | null;
};

type FollowUpData = {
  items: FollowUpItem[];
  bookedAppointment: BookedAppointment | null;
  permissions: { canRecommend: boolean; canBook: boolean };
};

type Slot = { _id: string; startsAt: string; endsAt: string };

const SPIN_STYLE = { animation: 'hf-spin 0.8s linear infinite' } as const;
const STATUS_LABELS: Record<FollowUpItem['status'], string> = {
  recommended: 'Recommended',
  booking: 'Booking…',
  booked: 'Booked',
};

function formatInstant(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString([], {
    timeZone: 'Asia/Dhaka',
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit' });
}

/** Hospital-local date (`YYYY-MM-DD`, Asia/Dhaka) of an instant. */
function hospitalDateOf(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

function statusPillClass(status: string): string {
  if (status === 'CONFIRMED' || status === 'booked') return 'status-pill';
  if (status === 'BOOKED' || status === 'recommended' || status === 'booking') return 'status-pill warning';
  return 'status-pill inactive';
}

export function FollowUpPanel({
  appointmentId,
  role,
}: {
  appointmentId: string;
  role: FuRole;
}) {
  const [data, setData] = useState<FollowUpData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [saving, setSaving] = useState(false);

  // Recommend form (doctor)
  const [suggestedDate, setSuggestedDate] = useState('');
  const [suggestedTime, setSuggestedTime] = useState('');
  const [reason, setReason] = useState('');
  const [instructions, setInstructions] = useState('');

  // Slot picker (patient)
  const [bookingItemId, setBookingItemId] = useState<string | null>(null);
  const [pickerDate, setPickerDate] = useState('');
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const [bookingSlotId, setBookingSlotId] = useState('');

  const isDoctor = role === 'doctor';
  const isPatient = role === 'patient';
  const workspaceHref = isPatient ? '/patient/appointments' : '/doctor/appointments';

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError('');
    try {
      const result = await apiRequest<FollowUpData>(`/appointments/${appointmentId}/follow-ups`);
      setData(result);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load the follow-up plan.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [appointmentId]);

  useEffect(() => { void load(); }, [load]);

  async function handleRecommend() {
    if (saving) return;
    setActionError('');
    if (!suggestedDate || !suggestedTime || !reason.trim()) {
      setActionError('Please choose a suggested date and time and give a reason.');
      return;
    }
    // The doctor enters hospital-local time (Asia/Dhaka); pin the offset so
    // the instant is unambiguous regardless of the browser's timezone.
    const suggestedAt = new Date(`${suggestedDate}T${suggestedTime}:00+06:00`);
    if (Number.isNaN(suggestedAt.getTime()) || suggestedAt.getTime() <= Date.now()) {
      setActionError('Please choose a future date and time for the follow-up.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest(`/appointments/${appointmentId}/follow-ups`, {
        method: 'POST',
        body: JSON.stringify({
          suggestedAt: suggestedAt.toISOString(),
          reason: reason.trim(),
          ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
        }),
      });
      setReason('');
      setInstructions('');
      await load(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save the follow-up recommendation.');
    } finally {
      setSaving(false);
    }
  }

  function openSlotPicker(item: FollowUpItem) {
    setBookingItemId(item.id);
    setPickerDate(hospitalDateOf(item.suggestedAt));
    setSlots([]);
    setSlotsError('');
  }

  async function findSlots() {
    if (!bookingItemId || !pickerDate) return;
    const item = data?.items.find((entry) => entry.id === bookingItemId);
    if (!item) return;
    setSlotsLoading(true);
    setSlotsError('');
    setSlots([]);
    try {
      const result = await apiRequest<{ items: Slot[] }>(
        `/slots?doctorId=${encodeURIComponent(item.doctorId)}&date=${encodeURIComponent(pickerDate)}`,
      );
      setSlots(result.items);
      if (result.items.length === 0) {
        setSlotsError('No open slots for this doctor on that date. Try another day.');
      }
    } catch (err) {
      setSlotsError(err instanceof Error ? err.message : 'Unable to load available slots.');
    } finally {
      setSlotsLoading(false);
    }
  }

  async function handleBook(slotId: string) {
    if (!bookingItemId || bookingSlotId) return;
    setActionError('');
    setBookingSlotId(slotId);
    try {
      await apiRequest(`/follow-ups/${bookingItemId}/book`, {
        method: 'POST',
        body: JSON.stringify({ slotId }),
      });
      setBookingItemId(null);
      setSlots([]);
      await load(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to book the follow-up.');
    } finally {
      setBookingSlotId('');
    }
  }

  const items = data?.items ?? [];
  const booked = data?.bookedAppointment ?? null;
  const latestRecommended = items.find((item) => item.status === 'recommended') ?? null;

  return (
    <section className="panel" style={{ marginBottom: 18 }}>
      <div className="panel-header">
        <div>
          <h2>Follow-up Plan</h2>
          <p>
            {isDoctor
              ? 'Recommend a follow-up visit and track whether it has been booked.'
              : 'Your follow-up recommendation and the linked appointment status.'}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {booked && <span className={statusPillClass(booked.status)}>Follow-up {booked.status}</span>}
          <CalendarCheck size={20} style={{ color: 'var(--teal)' }} />
        </div>
      </div>
      <div className="panel-body">
        {loadError && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{loadError}</div>}
        {actionError && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{actionError}</div>}

        {loading && !data && (
          <div className="empty-state"><Loader2 size={20} style={SPIN_STYLE} /> Loading follow-up plan…</div>
        )}

        {data && !isDoctor && !isPatient && (
          <div className="notice-card">
            <div className="notice-icon">i</div>
            <div>
              <strong>Private follow-up plan</strong>
              <p>Follow-up plans are only available to the patient and the assigned doctor.</p>
            </div>
          </div>
        )}

        {/* Doctor: recommend a follow-up ----------------------------------- */}
        {data && isDoctor && data.permissions.canRecommend && (
          <div style={{ marginBottom: 20 }}>
            <div className="cell-sub" style={{ marginBottom: 8 }}>Recommend a follow-up</div>
            <div className="form-grid">
              <div className="field">
                <label>Suggested date</label>
                <input type="date" value={suggestedDate} onChange={(e) => setSuggestedDate(e.target.value)} />
              </div>
              <div className="field">
                <label>Suggested time (Asia/Dhaka)</label>
                <input type="time" value={suggestedTime} onChange={(e) => setSuggestedTime(e.target.value)} />
              </div>
              <div className="field">
                <label>Reason *</label>
                <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Review blood pressure after medication change" />
              </div>
              <div className="field">
                <label>Instructions for the patient</label>
                <textarea value={instructions} maxLength={2000} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. Bring your BP diary and current medicines." />
              </div>
            </div>
            <button type="button" className="primary-button" onClick={() => void handleRecommend()} disabled={saving}>
              {saving ? <Loader2 size={15} style={SPIN_STYLE} /> : <CalendarPlus size={15} />}
              {saving ? 'Saving…' : 'Recommend follow-up'}
            </button>
          </div>
        )}

        {/* Recommendations ------------------------------------------------- */}
        {items.length === 0 && (
          <div className="empty-state" style={{ padding: '18px 12px' }}>
            {isDoctor
              ? 'No follow-up has been recommended for this appointment yet.'
              : 'Your doctor has not recommended a follow-up for this appointment yet.'}
          </div>
        )}

        {items.map((item) => (
          <div key={item.id} style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14, marginBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <div>
                <div className="cell-sub">Suggested date &amp; time</div>
                <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Clock size={15} /> {formatInstant(item.suggestedAt)} (Asia/Dhaka)
                </div>
              </div>
              <span className={statusPillClass(item.status)}>{STATUS_LABELS[item.status]}</span>
            </div>
            <div style={{ marginTop: 10 }}>
              <div className="cell-sub">Reason</div>
              <p style={{ margin: '2px 0 0' }}>{item.reason}</p>
            </div>
            {item.instructions && (
              <div style={{ marginTop: 10 }}>
                <div className="cell-sub">Instructions</div>
                <p style={{ margin: '2px 0 0', whiteSpace: 'pre-wrap' }}>{item.instructions}</p>
              </div>
            )}

            {item.bookedAppointment && (
              <div className="notice-card" style={{ marginTop: 12 }}>
                <div className="notice-icon" style={{ background: '#e3f4ec', color: '#17664a' }}>✓</div>
                <div>
                  <strong>Follow-up appointment linked</strong>
                  <p>
                    {item.bookedAppointment.appointmentDate} · serial #{item.bookedAppointment.serialNumber} ·{' '}
                    <span className={statusPillClass(item.bookedAppointment.status)}>{item.bookedAppointment.status}</span>
                  </p>
                  <Link className="text-link" href={`${workspaceHref}/${item.bookedAppointment.id}`}>
                    Open the follow-up appointment
                  </Link>
                </div>
              </div>
            )}

            {/* Patient: book this recommendation ---------------------------- */}
            {isPatient && data?.permissions.canBook && item.status === 'recommended' && latestRecommended?.id === item.id && (
              <div style={{ marginTop: 12 }}>
                {bookingItemId !== item.id ? (
                  <button type="button" className="primary-button" onClick={() => openSlotPicker(item)}>
                    <CalendarCheck size={15} /> Book follow-up
                  </button>
                ) : (
                  <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 12 }}>
                    <div className="cell-sub" style={{ marginBottom: 8 }}>
                      Choose an available slot with this doctor (existing booking workflow).
                    </div>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label>Date</label>
                        <input type="date" value={pickerDate} onChange={(e) => setPickerDate(e.target.value)} />
                      </div>
                      <button type="button" className="secondary-button" onClick={() => void findSlots()} disabled={slotsLoading}>
                        {slotsLoading ? <Loader2 size={15} style={SPIN_STYLE} /> : <Clock size={15} />}
                        {slotsLoading ? 'Searching…' : 'Find slots'}
                      </button>
                      <button type="button" className="text-link" onClick={() => { setBookingItemId(null); setSlots([]); }}>
                        Cancel
                      </button>
                    </div>
                    {slotsError && <div className="form-error" role="alert" style={{ marginTop: 10 }}>{slotsError}</div>}
                    {slots.length > 0 && (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
                        {slots.map((slot) => (
                          <button
                            key={slot._id}
                            type="button"
                            className="secondary-button"
                            onClick={() => void handleBook(slot._id)}
                            disabled={Boolean(bookingSlotId)}
                          >
                            {bookingSlotId === slot._id
                              ? <Loader2 size={15} style={SPIN_STYLE} />
                              : `${formatTime(slot.startsAt)} – ${formatTime(slot.endsAt)}`}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="cell-sub" style={{ marginTop: 10 }}>
                      The slot is reserved through the standard booking flow and stays BOOKED until the consultation fee is paid.
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}

        {/* Follow-up appointment status ------------------------------------ */}
        <div style={{ marginTop: 18 }}>
          <div className="cell-sub" style={{ marginBottom: 8 }}>Follow-up appointment status</div>
          {!booked && (
            <div className="empty-state" style={{ padding: '18px 12px' }}>
              {isDoctor
                ? 'The patient has not booked a follow-up appointment yet.'
                : 'No follow-up appointment has been booked yet. Book one from the recommendation above.'}
            </div>
          )}
          {booked && (
            <div className="form-grid">
              <div className="field">
                <label>Date</label>
                <span>{booked.appointmentDate}</span>
              </div>
              <div className="field">
                <label>Time</label>
                <span>{booked.startsAt ? `${formatTime(booked.startsAt)}–${formatTime(booked.endsAt ?? booked.startsAt)} (Asia/Dhaka)` : '—'}</span>
              </div>
              <div className="field">
                <label>Serial number</label>
                <span>#{booked.serialNumber}</span>
              </div>
              <div className="field">
                <label>Status</label>
                <span className={statusPillClass(booked.status)}>{booked.status}</span>
              </div>
              <div className="field">
                <label>Consultation fee</label>
                <span>
                  {booked.consultationFeeMinor !== null
                    ? `${(booked.consultationFeeMinor / 100).toFixed(2)} ${booked.currency}`
                    : '—'}
                </span>
              </div>
              <div className="field">
                <label>Payment</label>
                <span>
                  {booked.status === 'BOOKED'
                    ? 'Payment required to confirm'
                    : booked.status === 'CONFIRMED' ? 'Paid & confirmed' : '—'}
                </span>
              </div>
            </div>
          )}
          {booked && booked.status === 'BOOKED' && (
            <div className="notice-card" style={{ marginTop: 12, background: '#fff8ec', borderColor: '#f0d9ae' }}>
              <div className="notice-icon" style={{ background: '#fff0d6', color: '#99611b' }}>!</div>
              <div>
                <strong>Confirmation pending payment</strong>
                <p>
                  This follow-up is booked but not yet confirmed. Open the follow-up appointment to pay the
                  consultation fee through the usual payment flow — it becomes CONFIRMED only after gateway verification.
                </p>
              </div>
            </div>
          )}
        </div>

        <div style={{ marginTop: 16 }}>
          <button type="button" className="secondary-button" onClick={() => { void load(); }} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>
    </section>
  );
}
