"use client";

import { useCallback, useEffect, useState } from 'react';
import { ClipboardList, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';
import { toHospitalWallTime } from '@/lib/hospital-timezone';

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

export default function DoctorAppointmentsPage() {
  const [items, setItems] = useState<Appointment[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, pages: 1 });
  const [status, setStatus] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Appointment | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ page: String(page), limit: '20' });
      if (status !== 'all') query.set('status', status);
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
  }, [page, status, fromDate, toDate]);

  useEffect(() => { const timer = setTimeout(() => { void load(); }, 250); return () => clearTimeout(timer); }, [load]);

  async function openDetail(id: string) {
    setError('');
    try {
      const result = await apiRequest<{ appointment: Appointment }>(`/appointments/${id}`);
      setSelected(result.appointment);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the appointment.');
    }
  }

  return (
    <RequireRole roles={['doctor']}>
      <PortalShell role="doctor" title="My Appointments">
        <div className="section-heading" style={{ marginTop: 0 }}>
          <div><h2>Assigned appointments</h2><p>Every booking assigned to you, with patient and queue details.</p></div>
          <button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
        </div>
        <section className="panel">
          <div className="panel-header"><div><h2>Appointments</h2><p>{pagination.total} records match</p></div></div>
          <div className="toolbar"><div className="toolbar-left">
            <select className="search-input" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Status filter">
              <option value="all">All statuses</option>
              {STATUS_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
            <input className="search-input" type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(1); }} aria-label="From date" />
            <input className="search-input" type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(1); }} aria-label="To date" />
          </div></div>
          {error && <div className="form-error" style={{ margin: '0 20px 14px' }} role="alert">{error}</div>}
          {loading ? <div className="empty-state">Loading appointments…</div> : items.length === 0 ? (
            <div className="empty-state"><ClipboardList size={25} style={{ marginBottom: 8 }} /><strong>No appointments found</strong>Try adjusting the filters.</div>
          ) : (
            <>
              <div className="table-wrap"><table>
                <thead><tr><th>Date &amp; time</th><th>Serial</th><th>Patient</th><th>Status</th><th>Queue</th><th>Actions</th></tr></thead>
                <tbody>{items.map((a) => (
                  <tr key={a.id}>
                    <td><span className="cell-title">{a.appointmentDate}</span><span className="cell-sub">{timeLabel(a.startsAt)}–{timeLabel(a.endsAt)}</span></td>
                    <td><span className="cell-title">#{a.serialNumber}</span></td>
                    <td><span className="cell-title">{a.patient?.fullName ?? 'Patient'}</span><span className="cell-sub">{a.patient?.patientNumber ?? '—'}</span></td>
                    <td><span className={statusPill(a.status)}>{a.status}</span></td>
                    <td><span className="cell-sub">{a.queueStatus}</span></td>
                    <td><button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => void openDetail(a.id)}>View</button></td>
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
            <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="doctor-appt-title">
              <div className="modal-title">
                <button onClick={() => setSelected(null)} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}>×</button>
                <h2 id="doctor-appt-title">Appointment details</h2>
                <p>Reference {selected.id}</p>
              </div>
              <div className="modal-content">
                <div className="form-grid">
                  <div className="field"><label>Patient</label><span>{selected.patient?.fullName ?? '—'} ({selected.patient?.patientNumber ?? '—'})</span></div>
                  <div className="field"><label>Department</label><span>{selected.department?.name ?? '—'}</span></div>
                  <div className="field"><label>Date</label><span>{selected.appointmentDate}</span></div>
                  <div className="field"><label>Time</label><span>{timeLabel(selected.startsAt)}–{timeLabel(selected.endsAt)} (Asia/Dhaka)</span></div>
                  <div className="field"><label>Serial</label><span>#{selected.serialNumber}</span></div>
                  <div className="field"><label>Status</label><span className={statusPill(selected.status)}>{selected.status}</span></div>
                  <div className="field"><label>Queue status</label><span>{selected.queueStatus}</span></div>
                  <div className="field"><label>Reason</label><span>{selected.reason || '—'}</span></div>
                  {selected.checkedInAt && <div className="field"><label>Checked in</label><span>{new Date(selected.checkedInAt).toLocaleString()}</span></div>}
                  {selected.calledAt && <div className="field"><label>Called</label><span>{new Date(selected.calledAt).toLocaleString()}</span></div>}
                  {selected.consultationStartedAt && <div className="field"><label>Consultation started</label><span>{new Date(selected.consultationStartedAt).toLocaleString()}</span></div>}
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="secondary-button" onClick={() => setSelected(null)}>Close</button>
                {selected.status !== 'CANCELLED' && (
                  <Link className="primary-button" href={`/doctor/prescriptions?appointmentId=${selected.id}`}>Create prescription</Link>
                )}
              </div>
            </section>
          </div>
        )}
      </PortalShell>
    </RequireRole>
  );
}
