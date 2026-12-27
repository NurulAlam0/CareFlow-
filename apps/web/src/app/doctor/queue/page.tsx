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

export default function DoctorQueuePage() {
  const [doctorId, setDoctorId] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [items, setItems] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const loadingRef = useRef(false);

  // Resolve the signed-in doctor's own profile — never a pasted identifier.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await apiRequest<{ doctor: { _id: string; user: { fullName: string } | null } }>('/doctors/me');
        if (!cancelled) {
          setDoctorId(result.doctor._id);
          setDoctorName(result.doctor.user?.fullName ?? '');
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load your doctor profile.');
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

  const act = async (id: string, body: any) => {
    try {
      await apiRequest(`/queue/${id}/status`, { method: 'PATCH', body: JSON.stringify(body) });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed.');
    }
  };

  const callNext = async () => {
    if (!doctorId || !date) return;
    try {
      await apiRequest(`/queue/call-next?doctorId=${doctorId}&date=${date}`, { method: 'POST' });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No waiting patients.');
    }
  };

  return (
    <RequireRole roles={['doctor']}>
      <PortalShell role="doctor" title="Queue">
        <section className="panel">
          <div className="panel-header"><div><h2>My queue</h2></div></div>
          <div className="panel-body">
            <div className="form-grid">
              <div className="field">
                <label>Doctor</label>
                <input value={doctorName || (doctorId ? doctorId : 'Loading your profile…')} readOnly />
              </div>
              <div className="field">
                <label>Date</label>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button type="button" className="secondary-button" onClick={() => void load()}>Refresh</button>
              <button type="button" className="primary-button" onClick={() => void callNext()}>Call next</button>
            </div>
            {error && <div className="form-error" role="alert" style={{ marginTop: 8 }}>{error}</div>}
            {loading && <div className="empty-state">Loading…</div>}
            {!loading && items.length === 0 && <div className="empty-state">No appointments.</div>}
            {!loading && items.length > 0 && (
              <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
                {items.map((q) => (
                  <div key={q.id} className="panel" style={{ padding: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <strong>Serial {q.serialNumber} — {q.patient?.fullName ?? 'Patient'}</strong>
                      <span className="cell-sub">{q.queueStatus}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                      {q.queueStatus === 'CALLED' && <button className="secondary-button" onClick={() => act(q.id, { status: 'IN_CONSULTATION' })}>Start consult</button>}
                      {q.queueStatus === 'IN_CONSULTATION' && <button className="secondary-button" onClick={() => act(q.id, { status: 'COMPLETED' })}>Complete</button>}
                      <button className="secondary-button" onClick={() => act(q.id, { status: 'NO_SHOW' })}>No show</button>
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
