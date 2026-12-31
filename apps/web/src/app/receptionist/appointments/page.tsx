"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { CalendarPlus, RefreshCw, Search } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest, ApiError } from '@/lib/api';
import { isHospitalDate, toHospitalWallTime } from '@/lib/hospital-timezone';

type Appointment = {
  id: string;
  serialNumber: number;
  status: string;
  appointmentDate: string;
  queueStatus: string;
  reason: string | null;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
  checkedInAt: string | null;
  calledAt: string | null;
  consultationStartedAt: string | null;
  patient: { id: string; patientNumber: string; fullName: string | null } | null;
  doctor: { id: string; doctorCode: string; specialty: string | null; fullName: string | null } | null;
  department: { id: string; name: string } | null;
};

type ListResponse = { items: Appointment[]; pagination: { page: number; limit: number; total: number; pages: number } };
type DoctorOption = { _id: string; doctorCode: string; user: { fullName: string } | null };
type Department = { _id: string; name: string };
type Slot = { _id: string; startsAt: string; endsAt: string };
type PatientOption = { id: string; patientNumber: string; fullName: string | null; phone: string | null };
type PaymentAttempt = {
  id: string;
  merchantTransactionId: string;
  status: string;
  amountMinor: number;
  currency: string;
  paidAt: string | null;
  createdAt: string;
};

const STATUS_OPTIONS = ['BOOKED', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLED'];

function timeLabel(iso: string | null) {
  if (!iso) return '—';
  return toHospitalWallTime(iso).slice(11, 16);
}

function statusPill(status: string) {
  if (status === 'BOOKED' || status === 'CONFIRMED') return 'status-pill';
  if (status === 'CANCELLED' || status === 'NO_SHOW') return 'status-pill inactive';
  return 'status-pill warning';
}

function paymentStatusPill(status: string) {
  if (status === 'paid') return 'status-pill';
  if (['failed', 'cancelled', 'expired'].includes(status)) return 'status-pill inactive';
  return 'status-pill warning';
}

function hospitalToday(): string {
  return toHospitalWallTime(new Date()).slice(0, 10);
}

function slotLabel(slot: Slot) {
  return `${toHospitalWallTime(slot.startsAt).slice(11)} – ${toHospitalWallTime(slot.endsAt).slice(11)}`;
}

/**
 * Receptionist booking modal: pick an existing patient, then department →
 * doctor → date → real available slots, and create the appointment through
 * POST /api/v1/appointments. A confirmation with serial number and booking
 * reference only ever appears after a successful 201 response.
 */
function BookingModal({ initialPatientId, onClose, onBooked }: {
  initialPatientId?: string;
  onClose: () => void;
  onBooked: () => void;
}) {
  const [patientQuery, setPatientQuery] = useState('');
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [patient, setPatient] = useState<PatientOption | null>(null);
  const [patientLoading, setPatientLoading] = useState(false);

  const [departments, setDepartments] = useState<Department[]>([]);
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [departmentId, setDepartmentId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [date, setDate] = useState(hospitalToday());
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [selectedSlotId, setSelectedSlotId] = useState('');
  const [reason, setReason] = useState('');

  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingError, setBookingError] = useState('');
  const [result, setResult] = useState<any>(null);
  const bookingRef = useRef(false);
  const slotsTicket = useRef(0);

  // Pre-selected patient (from the patient directory) — resolve its display data.
  useEffect(() => {
    if (!initialPatientId) return;
    let cancelled = false;
    void (async () => {
      try {
        const found = await apiRequest<{ items: PatientOption[] }>(`/patients?limit=100`);
        if (!cancelled) setPatient(found.items.find((item) => item.id === initialPatientId) ?? null);
      } catch { /* the receptionist can still search manually */ }
    })();
    return () => { cancelled = true; };
  }, [initialPatientId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await apiRequest<{ items: Department[] }>('/departments?limit=100');
        if (!cancelled) setDepartments(result.items);
      } catch { /* handled by the doctor/slot loaders below */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // Debounced patient search.
  useEffect(() => {
    if (!patientQuery.trim()) { setPatients([]); return; }
    const timer = setTimeout(() => {
      let cancelled = false;
      setPatientLoading(true);
      void (async () => {
        try {
          const found = await apiRequest<{ items: PatientOption[] }>(`/patients?search=${encodeURIComponent(patientQuery.trim())}&limit=10`);
          if (!cancelled) setPatients(found.items);
        } catch {
          if (!cancelled) setPatients([]);
        } finally {
          if (!cancelled) setPatientLoading(false);
        }
      })();
      return () => { cancelled = true; };
    }, 250);
    return () => clearTimeout(timer);
  }, [patientQuery]);

  // Department → doctors.
  useEffect(() => {
    slotsTicket.current += 1;
    setDoctorId('');
    setSlots([]);
    setSelectedSlotId('');
    if (!departmentId) { setDoctors([]); return; }
    let cancelled = false;
    void (async () => {
      try {
        const found = await apiRequest<{ items: DoctorOption[] }>(`/doctors?departmentId=${encodeURIComponent(departmentId)}&limit=100`);
        if (!cancelled) setDoctors(found.items);
      } catch {
        if (!cancelled) setDoctors([]);
      }
    })();
    return () => { cancelled = true; };
  }, [departmentId]);

  const loadSlots = useCallback(async () => {
    const ticket = (slotsTicket.current += 1);
    const stale = () => slotsTicket.current !== ticket;
    setSelectedSlotId('');
    if (!doctorId || !date) { setSlots([]); setSlotsLoading(false); return; }
    setSlotsLoading(true);
    try {
      const found = await apiRequest<{ items: Slot[] }>(`/slots?doctorId=${encodeURIComponent(doctorId)}&date=${encodeURIComponent(date)}`);
      if (!stale()) setSlots(found.items);
    } catch (error) {
      if (!stale()) {
        setSlots([]);
        setBookingError(error instanceof Error ? error.message : 'Unable to load available slots.');
      }
    } finally {
      if (!stale()) setSlotsLoading(false);
    }
  }, [doctorId, date]);

  useEffect(() => { void loadSlots(); }, [loadSlots]);

  async function submitBooking() {
    if (!patient || !selectedSlotId || bookingBusy || bookingRef.current) return;
    bookingRef.current = true; // duplicate-submit guard
    setBookingBusy(true);
    setBookingError('');
    try {
      const created = await apiRequest<any>('/appointments', {
        method: 'POST',
        body: JSON.stringify({ slotId: selectedSlotId, patientId: patient.id, reason: reason.trim() || undefined }),
      });
      setResult(created.appointment);
      setSelectedSlotId('');
      onBooked();
    } catch (error) {
      const message = error instanceof ApiError ? error.message : 'Booking failed. Please try again.';
      setBookingError(message);
      if (error instanceof ApiError && (error.status === 409 || error.code === 'SLOT_ALREADY_BOOKED' || error.code === 'SLOT_NOT_AVAILABLE')) {
        await loadSlots(); // refresh availability after a conflict
      }
    } finally {
      bookingRef.current = false;
      setBookingBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !bookingBusy) onClose(); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="booking-modal-title" style={{ maxWidth: 640 }}>
        <div className="modal-title">
          <button onClick={() => { if (!bookingBusy) onClose(); }} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}>×</button>
          <h2 id="booking-modal-title">Book an appointment</h2>
          <p>Book your appointment for free. Payable consultation fees are handled separately through the hospital's configured payment process.</p>
        </div>
        <div className="modal-content">
          {result ? (
            <div className="form-success" role="status" style={{ marginBottom: 12 }}>
              <strong>Appointment booked.</strong> Serial #{result.serialNumber} for {result.patient?.fullName ?? 'the patient'} on {result.appointmentDate} at {toHospitalWallTime(result.startsAt).slice(11)}. Booking reference: {result.id}
            </div>
          ) : (
            <>
              <div className="field">
                <label htmlFor="booking-patient">Patient</label>
                {patient ? (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span className="cell-title">{patient.fullName ?? 'Patient'} · {patient.patientNumber}</span>
                    <button type="button" className="text-link" onClick={() => { setPatient(null); setPatientQuery(''); }}>Change</button>
                  </div>
                ) : (
                  <>
                    <input id="booking-patient" value={patientQuery} onChange={(e) => setPatientQuery(e.target.value)} placeholder="Search by name, email, phone or patient number…" />
                    {patientLoading && <span className="field-hint">Searching…</span>}
                    {patients.length > 0 && !patient && (
                      <div style={{ border: '1px solid var(--border)', borderRadius: 8, marginTop: 6, maxHeight: 160, overflowY: 'auto' }}>
                        {patients.map((option) => (
                          <button key={option.id} type="button" className="text-link" style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 0, background: 'transparent' }} onClick={() => setPatient(option)}>
                            {option.fullName ?? 'Patient'} · {option.patientNumber}{option.phone ? ` · ${option.phone}` : ''}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="form-grid" style={{ marginTop: 8 }}>
                <div className="field">
                  <label htmlFor="booking-dept">Department</label>
                  <select id="booking-dept" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} disabled={!patient}>
                    <option value="">Select a department</option>
                    {departments.map((d) => <option key={d._id} value={d._id}>{d.name}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="booking-doc">Doctor</label>
                  <select id="booking-doc" value={doctorId} onChange={(e) => setDoctorId(e.target.value)} disabled={!departmentId}>
                    <option value="">{departmentId ? 'Select a doctor' : 'Select a department first'}</option>
                    {doctors.map((d) => <option key={d._id} value={d._id}>{d.user?.fullName ?? d.doctorCode}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="booking-date">Date</label>
                  <input id="booking-date" type="date" value={date} min={hospitalToday()} onChange={(e) => setDate(e.target.value)} disabled={!doctorId} />
                </div>
                <div className="field">
                  <label htmlFor="booking-reason">Reason (optional)</label>
                  <input id="booking-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. Follow-up consultation" />
                </div>
              </div>

              {doctorId && date && slotsLoading && <div className="empty-state">Loading available slots…</div>}
              {doctorId && date && !slotsLoading && slots.length === 0 && <div className="empty-state">No available slots on {date} for this doctor.</div>}
              {doctorId && date && !slotsLoading && slots.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 8, marginTop: 6 }}>
                  {slots.map((slot) => {
                    const active = slot._id === selectedSlotId;
                    return (
                      <button key={slot._id} type="button" className="secondary-button" aria-pressed={active}
                        style={{ padding: '9px 10px', ...(active ? { borderColor: 'var(--teal)', background: '#eaf6f4', color: '#087e75' } : {}) }}
                        onClick={() => setSelectedSlotId(slot._id)}>
                        {slotLabel(slot)}
                      </button>
                    );
                  })}
                </div>
              )}

              {bookingError && <div className="form-error" role="alert" style={{ marginTop: 10 }}>{bookingError}</div>}
            </>
          )}
        </div>
        <div className="modal-footer">
          {result ? (
            <>
              <button type="button" className="secondary-button" onClick={() => { setResult(null); setReason(''); }}>Book another</button>
              <button type="button" className="primary-button" onClick={onClose}>Done</button>
            </>
          ) : (
            <>
              <button type="button" className="secondary-button" onClick={onClose} disabled={bookingBusy}>Cancel</button>
              <button type="button" className="primary-button" onClick={() => void submitBooking()} disabled={bookingBusy || !patient || !selectedSlotId}>
                <CalendarPlus size={16} /> {bookingBusy ? 'Booking…' : 'Book appointment'}
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

function AppointmentsBoard() {
  const searchParams = useSearchParams();
  const [items, setItems] = useState<Appointment[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, pages: 1 });
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [status, setStatus] = useState('all');
  const [doctorId, setDoctorId] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<Appointment | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [paymentAttempts, setPaymentAttempts] = useState<PaymentAttempt[]>([]);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [booking, setBooking] = useState<{ patientId?: string } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const detailRequestRef = useRef(0);

  useEffect(() => {
    if (searchParams.get('book')) setBooking({ patientId: searchParams.get('patientId') ?? undefined });
  }, [searchParams]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ page: String(page), limit: '20' });
      if (status !== 'all') query.set('status', status);
      if (doctorId !== 'all') query.set('doctorId', doctorId);
      if (fromDate) query.set('fromDate', fromDate);
      if (toDate) query.set('toDate', toDate);
      const result = await apiRequest<ListResponse>(`/appointments?${query.toString()}`);
      setItems(result.items);
      setPagination(result.pagination);
    } catch (err) {
      setItems([]);
      setError(err instanceof Error ? err.message : 'Unable to load appointments.');
    } finally {
      setLoading(false);
    }
  }, [page, status, doctorId, fromDate, toDate]);

  useEffect(() => { const timer = setTimeout(() => { void load(); }, 250); return () => clearTimeout(timer); }, [load]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await apiRequest<{ items: DoctorOption[] }>('/doctors?includeInactive=true&limit=100');
        if (!cancelled) setDoctors(result.items);
      } catch { /* filter stays empty; the list still works */ }
    })();
    return () => { cancelled = true; };
  }, []);

  async function openDetail(id: string) {
    const requestId = ++detailRequestRef.current;
    setDetailLoading(true);
    setPaymentLoading(true);
    setSelected(null);
    setPaymentAttempts([]);
    setPaymentError('');
    setError('');
    try {
      const result = await apiRequest<{ appointment: Appointment }>(`/appointments/${id}`);
      if (requestId !== detailRequestRef.current) return;
      setSelected(result.appointment);
      try {
        const payments = await apiRequest<{ payments: PaymentAttempt[] }>(`/payments/appointment/${id}`);
        if (requestId === detailRequestRef.current) setPaymentAttempts(payments.payments);
      } catch (err) {
        if (requestId === detailRequestRef.current) {
          setPaymentError(err instanceof Error ? err.message : 'Unable to load payment attempts.');
        }
      }
    } catch (err) {
      if (requestId === detailRequestRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load the appointment.');
      }
    } finally {
      if (requestId === detailRequestRef.current) {
        setDetailLoading(false);
        setPaymentLoading(false);
      }
    }
  }

  async function cancelAppointment() {
    if (!selected) return;
    if (!window.confirm(`Cancel serial ${selected.serialNumber} on ${selected.appointmentDate}?`)) return;
    setActionBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/appointments/${selected.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'CANCELLED' }) });
      setNotice(`Appointment ${selected.id} cancelled.`);
      setSelected(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to cancel the appointment.');
    } finally {
      setActionBusy(false);
    }
  }

  async function checkInFromDetail() {
    if (!selected) return;
    setActionBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/queue/${selected.id}/check-in`, { method: 'POST' });
      setNotice('Patient checked in — they now appear in the live queue.');
      setSelected(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to check the patient in.');
    } finally {
      setActionBusy(false);
    }
  }

  const cancellable = selected && ['BOOKED', 'CONFIRMED'].includes(selected.status);
  const checkinable = selected && selected.status !== 'CANCELLED' && selected.queueStatus === 'NOT_CHECKED_IN';

  return (
    <>
      <div className="section-heading" style={{ marginTop: 0 }}>
        <div><h2>Appointments</h2><p>Search bookings, check patients in and create appointments for existing patients.</p></div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
          <button className="primary-button" onClick={() => setBooking({})}><CalendarPlus size={16} /> Book appointment</button>
        </div>
      </div>
      {notice && <div className="form-success" role="status">{notice}</div>}
      <section className="panel">
        <div className="panel-header"><div><h2>All appointments</h2><p>{pagination.total} records match</p></div></div>
        <div className="toolbar"><div className="toolbar-left">
          <select className="search-input" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Status filter">
            <option value="all">All statuses</option>
            {STATUS_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
          <select className="search-input" value={doctorId} onChange={(e) => { setDoctorId(e.target.value); setPage(1); }} aria-label="Doctor filter">
            <option value="all">All doctors</option>
            {doctors.map((doctor) => <option key={doctor._id} value={doctor._id}>{doctor.user?.fullName ?? doctor.doctorCode}</option>)}
          </select>
          <input className="search-input" type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(1); }} aria-label="From date" />
          <input className="search-input" type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(1); }} aria-label="To date" />
        </div></div>
        {error && <div className="form-error" style={{ margin: '0 20px 14px' }} role="alert">{error}</div>}
        {loading ? <div className="empty-state">Loading appointments…</div> : items.length === 0 ? (
          <div className="empty-state"><Search size={25} style={{ marginBottom: 8 }} /><strong>No appointments found</strong>Try adjusting the filters, or create a booking.</div>
        ) : (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>Date &amp; time</th><th>Serial</th><th>Patient</th><th>Doctor</th><th>Status</th><th>Queue</th><th>Actions</th></tr></thead>
              <tbody>{items.map((a) => (
                <tr key={a.id}>
                  <td><span className="cell-title">{a.appointmentDate}</span><span className="cell-sub">{timeLabel(a.startsAt)}–{timeLabel(a.endsAt)}</span></td>
                  <td><span className="cell-title">#{a.serialNumber}</span></td>
                  <td><span className="cell-title">{a.patient?.fullName ?? 'Patient'}</span><span className="cell-sub">{a.patient?.patientNumber ?? '—'}</span></td>
                  <td><span className="cell-title">{a.doctor?.fullName ?? 'Doctor'}</span><span className="cell-sub">{a.department?.name ?? '—'}</span></td>
                  <td><span className={statusPill(a.status)}>{a.status}</span></td>
                  <td><span className="cell-sub">{a.queueStatus}</span></td>
                  <td><button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => void openDetail(a.id)} disabled={detailLoading}>View</button></td>
                </tr>
              ))}</tbody>
            </table></div>
            <div className="toolbar" style={{ margin: 0 }}><div className="toolbar-left">
              <button className="secondary-button" disabled={pagination.page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</button>
              <span className="cell-sub">Page {pagination.page} of {pagination.pages || 1}</span>
              <button className="secondary-button" disabled={pagination.page >= pagination.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
            </div></div>
          </>
        )}
      </section>

      {selected && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="rec-appt-title">
            <div className="modal-title">
              <button onClick={() => setSelected(null)} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}>×</button>
              <h2 id="rec-appt-title">Appointment details</h2>
              <p>Reference {selected.id}</p>
            </div>
            <div className="modal-content">
              <div className="form-grid">
                <div className="field"><label>Patient</label><span>{selected.patient?.fullName ?? '—'} ({selected.patient?.patientNumber ?? '—'})</span></div>
                <div className="field"><label>Doctor</label><span>{selected.doctor?.fullName ?? '—'} ({selected.doctor?.doctorCode ?? '—'})</span></div>
                <div className="field"><label>Department</label><span>{selected.department?.name ?? '—'}</span></div>
                <div className="field"><label>Date</label><span>{selected.appointmentDate}</span></div>
                <div className="field"><label>Time</label><span>{timeLabel(selected.startsAt)}–{timeLabel(selected.endsAt)} (Asia/Dhaka)</span></div>
                <div className="field"><label>Serial</label><span>#{selected.serialNumber}</span></div>
                <div className="field"><label>Status</label><span className={statusPill(selected.status)}>{selected.status}</span></div>
                <div className="field"><label>Queue status</label><span>{selected.queueStatus}</span></div>
                <div className="field"><label>Reason</label><span>{selected.reason || '—'}</span></div>
                <div className="field"><label>Created</label><span>{new Date(selected.createdAt).toLocaleString()}</span></div>
                {selected.checkedInAt && <div className="field"><label>Checked in</label><span>{new Date(selected.checkedInAt).toLocaleString()}</span></div>}
                {selected.calledAt && <div className="field"><label>Called</label><span>{new Date(selected.calledAt).toLocaleString()}</span></div>}
                {selected.consultationStartedAt && <div className="field"><label>Consultation started</label><span>{new Date(selected.consultationStartedAt).toLocaleString()}</span></div>}
              </div>
              <section className="panel" style={{ marginTop: 16 }}>
                <div className="panel-header"><div><h3>Payment attempts</h3><p>Read-only status from the payment service</p></div></div>
                <div className="panel-body">
                  {paymentLoading ? <div className="empty-state">Loading payment attempts…</div>
                    : paymentError ? <div className="form-error" role="alert">{paymentError}</div>
                      : paymentAttempts.length === 0 ? <div className="empty-state">No payment attempts recorded.</div>
                        : (
                          <div className="table-wrap">
                            <table>
                              <thead><tr><th>Reference</th><th>Status</th><th>Amount</th><th>Started</th><th>Paid</th></tr></thead>
                              <tbody>{paymentAttempts.map((payment) => (
                                <tr key={payment.id}>
                                  <td><code>{payment.merchantTransactionId}</code></td>
                                  <td><span className={paymentStatusPill(payment.status)}>{payment.status}</span></td>
                                  <td>{(payment.amountMinor / 100).toFixed(2)} {payment.currency}</td>
                                  <td>{new Date(payment.createdAt).toLocaleString()}</td>
                                  <td>{payment.paidAt ? new Date(payment.paidAt).toLocaleString() : '—'}</td>
                                </tr>
                              ))}</tbody>
                            </table>
                          </div>
                        )}
                </div>
              </section>
            </div>
            <div className="modal-footer">
              <button type="button" className="secondary-button" onClick={() => setSelected(null)}>Close</button>
              {checkinable && (
                <button type="button" className="secondary-button" onClick={() => void checkInFromDetail()} disabled={actionBusy}>
                  {actionBusy ? 'Working…' : 'Check in patient'}
                </button>
              )}
              {cancellable && (
                <button type="button" className="danger-button" onClick={() => void cancelAppointment()} disabled={actionBusy}>
                  {actionBusy ? 'Working…' : 'Cancel appointment'}
                </button>
              )}
            </div>
          </section>
        </div>
      )}

      {booking && (
        <BookingModal
          initialPatientId={booking.patientId}
          onClose={() => setBooking(null)}
          onBooked={() => { void load(); }}
        />
      )}
    </>
  );
}

export default function ReceptionistAppointmentsPage() {
  return (
    <Suspense fallback={<div className="empty-state">Loading appointments…</div>}>
      <RequireRole roles={['receptionist']}>
        <PortalShell role="receptionist" title="Appointments">
          <AppointmentsBoard />
        </PortalShell>
      </RequireRole>
    </Suspense>
  );
}
