"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest, ApiError } from '@/lib/api';

type QueueItem = {
  id: string;
  serialNumber: number;
  status: string;
  queueStatus: string;
  appointmentDate: string;
  checkedInAt: string | null;
  calledAt: string | null;
  patient: { id: string; patientNumber: string; fullName: string | null } | null;
};

type DoctorOption = { _id: string; doctorCode: string; user: { fullName: string } | null };

function queuePill(queueStatus: string) {
  if (queueStatus === 'NOT_CHECKED_IN') return 'status-pill inactive';
  if (queueStatus === 'COMPLETED' || queueStatus === 'NO_SHOW') return 'status-pill warning';
  return 'status-pill';
}

export default function AdminQueuePage() {
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [doctorId, setDoctorId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [items, setItems] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [actionBusy, setActionBusy] = useState('');
  const loadingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await apiRequest<{ items: DoctorOption[] }>('/doctors?limit=100');
        if (!cancelled) {
          setDoctors(result.items);
          setDoctorId((current) => current || result.items[0]?._id || '');
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load doctors.');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const load = useCallback(async () => {
    if (!doctorId || !date) return;
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest<{ items: QueueItem[] }>(`/queue?doctorId=${doctorId}&date=${date}`);
      // Cancelled bookings are no longer part of the live line.
      setItems(result.items.filter((item) => item.status !== 'CANCELLED'));
    } catch (err) {
      setItems([]);
      setError(err instanceof Error ? err.message : 'Unable to load the queue.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [doctorId, date]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const id = setInterval(() => { void load(); }, 5000);
    return () => clearInterval(id);
  }, [load]);

  async function run(action: () => Promise<unknown>, busyKey: string, success?: string) {
    setActionBusy(busyKey);
    setError('');
    setNotice('');
    try {
      await action();
      if (success) setNotice(success);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The action failed.');
    } finally {
      setActionBusy('');
    }
  }

  const checkIn = (id: string) => run(() => apiRequest(`/queue/${id}/check-in`, { method: 'POST' }), id, 'Patient checked in.');
  const callPatient = (id: string) => run(() => apiRequest(`/queue/${id}/call`, { method: 'POST' }), id, 'Patient called.');
  const callNext = () => run(
    () => apiRequest(`/queue/call-next?doctorId=${doctorId}&date=${date}`, { method: 'POST' }),
    'call-next',
    'Next waiting patient called.',
  );
  const setStatus = (id: string, status: string) => run(
    () => apiRequest(`/queue/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    id,
    `Queue status set to ${status}.`,
  );

  const waitingCount = items.filter((item) => item.queueStatus === 'WAITING').length;

  return (
    <RequireRole roles={['admin']}>
      <PortalShell role="admin" title="Live Queue">
        <div className="section-heading" style={{ marginTop: 0 }}>
          <div><h2>Live queue monitor</h2><p>Check patients in, call the next serial and advance consultation status.</p></div>
          <button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
        </div>
        {notice && <div className="form-success" role="status">{notice}</div>}
        <section className="panel">
          <div className="panel-header">
            <div><h2>Queue for a doctor</h2><p>{items.length} appointments · {waitingCount} waiting</p></div>
            <button className="primary-button" onClick={callNext} disabled={!doctorId || actionBusy === 'call-next'}><Activity size={15} /> Call next</button>
          </div>
          <div className="toolbar"><div className="toolbar-left">
            <select className="search-input" value={doctorId} onChange={(e) => setDoctorId(e.target.value)} aria-label="Doctor">
              <option value="">Select a doctor…</option>
              {doctors.map((doctor) => <option key={doctor._id} value={doctor._id}>{doctor.user?.fullName ?? doctor.doctorCode}</option>)}
            </select>
            <input className="search-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
          </div></div>
          {error && <div className="form-error" style={{ margin: '0 20px 14px' }} role="alert">{error}</div>}
          {!doctorId ? <div className="empty-state">Choose a doctor to view the queue.</div>
            : loading && items.length === 0 ? <div className="empty-state">Loading queue…</div>
            : items.length === 0 ? <div className="empty-state">No appointments for this doctor on {date}.</div>
            : (
              <div className="table-wrap"><table>
                <thead><tr><th>Serial</th><th>Patient</th><th>Queue status</th><th>Checked in</th><th>Actions</th></tr></thead>
                <tbody>{items.map((q) => (
                  <tr key={q.id}>
                    <td><span className="cell-title">#{q.serialNumber}</span></td>
                    <td><span className="cell-title">{q.patient?.fullName ?? 'Patient'}</span><span className="cell-sub">{q.patient?.patientNumber ?? '—'}</span></td>
                    <td><span className={queuePill(q.queueStatus)}>{q.queueStatus}</span></td>
                    <td><span className="cell-sub">{q.checkedInAt ? new Date(q.checkedInAt).toLocaleTimeString() : '—'}</span></td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {q.queueStatus === 'NOT_CHECKED_IN' && (
                          <button className="secondary-button" style={{ padding: '7px 9px' }} disabled={actionBusy === q.id} onClick={() => checkIn(q.id)}>Check in</button>
                        )}
                        {q.queueStatus === 'WAITING' && (
                          <button className="secondary-button" style={{ padding: '7px 9px' }} disabled={actionBusy === q.id} onClick={() => callPatient(q.id)}>Call</button>
                        )}
                        {q.queueStatus === 'CALLED' && (
                          <button className="secondary-button" style={{ padding: '7px 9px' }} disabled={actionBusy === q.id} onClick={() => setStatus(q.id, 'IN_CONSULTATION')}>Start consult</button>
                        )}
                        {q.queueStatus === 'IN_CONSULTATION' && (
                          <button className="secondary-button" style={{ padding: '7px 9px' }} disabled={actionBusy === q.id} onClick={() => setStatus(q.id, 'COMPLETED')}>Complete</button>
                        )}
                        {['NOT_CHECKED_IN', 'WAITING', 'CALLED', 'IN_CONSULTATION'].includes(q.queueStatus) && (
                          <button className="secondary-button" style={{ padding: '7px 9px' }} disabled={actionBusy === q.id} onClick={() => setStatus(q.id, 'NO_SHOW')}>No show</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
        </section>
      </PortalShell>
    </RequireRole>
  );
}
