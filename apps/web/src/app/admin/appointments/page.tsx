"use client";

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest, ApiError } from '@/lib/api';
import { toHospitalWallTime } from '@/lib/hospital-timezone';

type Appointment = {
  id: string;
  serialNumber: number;
  status: string;
  isActiveBooking: boolean;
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
type PaymentAttempt = {
  id: string;
  merchantTransactionId: string;
  status: string;
  amountMinor: number;
  currency: string;
  paidAt: string | null;
  validatedAt: string | null;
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

export default function AdminAppointmentsPage() {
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
  const [actionBusy, setActionBusy] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);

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
      } catch { /* doctor filter stays empty on failure; the list still works */ }
    })();
    return () => { cancelled = true; };
  }, []);

  async function openDetail(id: string) {
    setDetailLoading(true);
    setPaymentLoading(true);
    setError('');
    setPaymentError('');
    setPaymentAttempts([]);
    setSelected(null);
    setConfirmingCancel(false);
    try {
      const result = await apiRequest<{ appointment: Appointment }>(`/appointments/${id}`);
      setSelected(result.appointment);
      try {
        const payments = await apiRequest<{ payments: PaymentAttempt[] }>(`/payments/appointment/${id}`);
        setPaymentAttempts(payments.payments);
      } catch (err) {
        setPaymentError(err instanceof Error ? err.message : 'Unable to load payment attempts.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the appointment.');
    } finally {
      setDetailLoading(false);
      setPaymentLoading(false);
    }
  }

  async function cancelAppointment() {
    if (!selected) return;
    setActionBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/appointments/${selected.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'CANCELLED' }) });
      setNotice(`Appointment ${selected.id} cancelled.`);
      setSelected(null);
      setConfirmingCancel(false);
      await load();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Unable to cancel the appointment.';
      setError(message);
    } finally {
      setActionBusy(false);
    }
  }

  const cancellable = selected && ['BOOKED', 'CONFIRMED'].includes(selected.status);

  return (
    <RequireRole roles={['admin']}>
      <PortalShell role="admin" title="Appointments">
        <div className="section-heading" style={{ marginTop: 0 }}>
          <div><h2>Hospital appointments</h2><p>View every booking, inspect details and cancel future appointments.</p></div>
          <button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
        </div>
        {notice && <div className="form-success" role="status">{notice}</div>}
        <section className="panel">
          <div className="panel-header"><div><h2>All appointments</h2><p>{pagination.total} records match these filters</p></div></div>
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
            <div className="empty-state"><Search size={25} style={{ marginBottom: 8 }} /><strong>No appointments found</strong>Try adjusting the filters.</div>
          ) : (
            <>
              <div className="table-wrap"><table>
                <thead><tr><th>Date &amp; time</th><th>Serial</th><th>Patient</th><th>Doctor</th><th>Status</th><th>Queue</th><th>Actions</th></tr></thead>
                <tbody>{items.map((a) => (
                  <tr key={a.id}>
                    <td><span className="cell-title">{a.appointmentDate}</span><span className="cell-sub">{timeLabel(a.startsAt)}–{timeLabel(a.endsAt)}</span></td>
                    <td><span className="cell-title">#{a.serialNumber}</span></td>
                    <td><span className="cell-title">{a.patient?.fullName ?? 'Patient'}</span><span className="cell-sub">{a.patient?.patientNumber ?? '—'}</span></td>
                    <td><span className="cell-title">{a.doctor?.fullName ?? 'Doctor'}</span><span className="cell-sub">{a.department?.name ?? a.doctor?.doctorCode ?? '—'}</span></td>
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
            <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="appt-detail-title">
              <div className="modal-title">
                <button onClick={() => setSelected(null)} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}>×</button>
                <h2 id="appt-detail-title">Appointment details</h2>
                <p>Booking reference {selected.id}</p>
              </div>
              <div className="modal-content">
                <div className="form-grid">
                  <div className="field"><label>Status</label><span className={statusPill(selected.status)}>{selected.status}</span></div>
                  <div className="field"><label>Queue status</label><span className="cell-sub">{selected.queueStatus}</span></div>
                  <div className="field"><label>Date</label><span>{selected.appointmentDate}</span></div>
                  <div className="field"><label>Time</label><span>{timeLabel(selected.startsAt)}–{timeLabel(selected.endsAt)} (Asia/Dhaka)</span></div>
                  <div className="field"><label>Serial number</label><span>#{selected.serialNumber}</span></div>
                  <div className="field"><label>Department</label><span>{selected.department?.name ?? '—'}</span></div>
                  <div className="field"><label>Doctor</label><span>{selected.doctor?.fullName ?? '—'} ({selected.doctor?.doctorCode ?? '—'})</span></div>
                  <div className="field"><label>Patient</label><span>{selected.patient?.fullName ?? '—'} ({selected.patient?.patientNumber ?? '—'})</span></div>
                  <div className="field"><label>Reason</label><span>{selected.reason || '—'}</span></div>
                  <div className="field"><label>Created</label><span>{new Date(selected.createdAt).toLocaleString()}</span></div>
                  {selected.checkedInAt && <div className="field"><label>Checked in</label><span>{new Date(selected.checkedInAt).toLocaleString()}</span></div>}
                  {selected.consultationStartedAt && <div className="field"><label>Consultation started</label><span>{new Date(selected.consultationStartedAt).toLocaleString()}</span></div>}
                </div>
                <section className="panel" style={{ marginTop: 16 }}>
                  <div className="panel-header"><div><h3>Payment attempts</h3><p>Verified status from the payment service</p></div></div>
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
                {cancellable && !confirmingCancel && (
                  <button type="button" className="danger-button" onClick={() => setConfirmingCancel(true)} disabled={actionBusy}>
                    Cancel appointment
                  </button>
                )}
                {cancellable && confirmingCancel && (
                  <>
                    <span>Cancel serial {selected.serialNumber} on {selected.appointmentDate}? The slot becomes available again.</span>
                    <button type="button" className="secondary-button" onClick={() => setConfirmingCancel(false)} disabled={actionBusy}>Keep appointment</button>
                    <button type="button" className="danger-button" onClick={() => void cancelAppointment()} disabled={actionBusy}>
                      {actionBusy ? 'Cancelling…' : 'Yes, cancel it'}
                    </button>
                  </>
                )}
              </div>
            </section>
          </div>
        )}
      </PortalShell>
    </RequireRole>
  );
}
