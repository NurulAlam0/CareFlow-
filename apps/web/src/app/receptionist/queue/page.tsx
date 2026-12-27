"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';

type QueueItem = {
  id: string;
  serialNumber: number;
  status: string;
  queueStatus: string;
  appointmentDate: string;
  patient: { id: string; patientNumber: string; fullName: string | null } | null;
};

type DoctorOption = { _id: string; doctorCode: string; user: { fullName: string } | null };

export default function ReceptionistQueuePage() {
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [doctorId, setDoctorId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [items, setItems] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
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
      setItems(result.items.filter((item) => item.status !== 'CANCELLED'));
    } catch (e) {
      setItems([]);
      setError(e instanceof Error ? e.message : 'Failed to load queue.');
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

  const act = async (id: string, action: string, body?: any) => {
    try {
      if (action === 'check-in') await apiRequest(`/queue/${id}/check-in`, { method: 'POST' });
      else if (action === 'call') await apiRequest(`/queue/${id}/call`, { method: 'POST' });
      else await apiRequest(`/queue/${id}/status`, { method: 'PATCH', body: JSON.stringify(body) });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed.');
    }
  };

  return (
    <RequireRole roles={['receptionist']}>
      <PortalShell role="receptionist" title="Queue">
        <section className="panel">
          <div className="panel-header"><div><h2>Today's queue</h2><p>Pick a doctor and a date — the list refreshes every 5 seconds.</p></div></div>
          <div className="panel-body">
            <div className="form-grid">
              <div className="field">
                <label htmlFor="queue-doctor">Doctor</label>
                <select id="queue-doctor" value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
                  <option value="">{doctors.length ? 'Select a doctor…' : 'Loading doctors…'}</option>
                  {doctors.map((doctor) => (
                    <option key={doctor._id} value={doctor._id}>{doctor.user?.fullName ?? doctor.doctorCode}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="queue-date">Date</label>
                <input id="queue-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            </div>
            <button type="button" className="secondary-button" onClick={() => void load()} style={{ marginTop: 8 }}>Refresh</button>
            {error && <div className="form-error" role="alert" style={{ marginTop: 8 }}>{error}</div>}
            {loading && items.length === 0 && <div className="empty-state">Loading…</div>}
            {!loading && items.length === 0 && <div className="empty-state">No appointments for this doctor on {date}.</div>}
            {!loading && items.length > 0 && (
              <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
                {items.map((q) => (
                  <div key={q.id} className="panel" style={{ padding: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <strong>Serial {q.serialNumber} — {q.patient?.fullName ?? 'Patient'}</strong>
                      <span className="cell-sub">{q.queueStatus}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                      {q.queueStatus === 'NOT_CHECKED_IN' && <button className="secondary-button" onClick={() => act(q.id, 'check-in')}>Check in</button>}
                      {q.queueStatus === 'WAITING' && <button className="primary-button" onClick={() => act(q.id, 'call')}>Call</button>}
                      {q.queueStatus === 'CALLED' && <button className="secondary-button" onClick={() => act(q.id, 'status', { status: 'IN_CONSULTATION' })}>Start consult</button>}
                      {q.queueStatus === 'IN_CONSULTATION' && <button className="secondary-button" onClick={() => act(q.id, 'status', { status: 'COMPLETED' })}>Complete</button>}
                      <button className="secondary-button" onClick={() => act(q.id, 'status', { status: 'NO_SHOW' })}>No show</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </PortalShell>
    </RequireRole>
  );
}
