"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, CalendarPlus, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';
import { toHospitalWallTime } from '@/lib/hospital-timezone';

type QueueItem = {
  id: string;
  serialNumber: number;
  status: string;
  queueStatus: string;
  appointmentDate: string;
  startsAt: string | null;
  endsAt: string | null;
  checkedInAt: string | null;
  calledAt: string | null;
  consultationStartedAt: string | null;
  waitingAhead: number;
  nowServing: number | null;
  doctor: { id: string; fullName: string | null; doctorCode: string; specialty: string | null } | null;
};

const QUEUE_LABEL: Record<string, string> = {
  NOT_CHECKED_IN: 'Not checked in yet',
  WAITING: 'Waiting',
  CALLED: 'Called',
  IN_CONSULTATION: 'In consultation',
  COMPLETED: 'Completed',
  NO_SHOW: 'No show',
};

function queuePill(queueStatus: string) {
  if (queueStatus === 'NOT_CHECKED_IN') return 'status-pill inactive';
  if (queueStatus === 'COMPLETED' || queueStatus === 'NO_SHOW') return 'status-pill warning';
  return 'status-pill';
}

function timeLabel(iso: string | null) {
  if (!iso) return '—';
  return toHospitalWallTime(iso).slice(11, 16);
}

export default function PatientQueuePage() {
  const [date, setDate] = useState('');
  const [items, setItems] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const loadingRef = useRef(false);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest<{ date: string; items: QueueItem[] }>('/queue/me');
      setDate(result.date);
      setItems(result.items);
    } catch (err) {
      setItems([]);
      setError(err instanceof Error ? err.message : 'Unable to load your queue status.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const id = setInterval(() => { void load(); }, 5000);
    return () => clearInterval(id);
  }, [load]);

  return (
    <RequireRole roles={['patient']}>
      <PortalShell role="patient" title="Queue Status">
        <div className="section-heading" style={{ marginTop: 0 }}>
          <div><h2>My queue status</h2><p>Live serial position for {date || 'today'} (Asia/Dhaka). Updates automatically.</p></div>
          <button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
        {loading && items.length === 0 ? <div className="empty-state">Loading your queue status…</div> : items.length === 0 ? (
          <section className="panel">
            <div className="panel-body">
              <div className="empty-state">
                <CalendarPlus size={25} style={{ marginBottom: 8 }} />
                <strong>No appointment today</strong>
                You have no active appointment on {date || 'today'}. Book one to receive a serial number.
                <div style={{ marginTop: 12 }}>
                  <Link className="primary-button" href="/patient/book-appointment">Book an appointment</Link>
                </div>
              </div>
            </div>
          </section>
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            {items.map((item) => (
              <section key={item.id} className="panel">
                <div className="panel-header">
                  <div>
                    <h2>Serial #{item.serialNumber} · {item.doctor?.fullName ?? 'Doctor'}</h2>
                    <p>{item.doctor?.specialty || 'Consultation'} · {item.appointmentDate} {timeLabel(item.startsAt)}–{timeLabel(item.endsAt)}</p>
                  </div>
                  <span className={queuePill(item.queueStatus)}>{QUEUE_LABEL[item.queueStatus] ?? item.queueStatus}</span>
                </div>
                <div className="panel-body">
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
                    <div className="panel" style={{ padding: 12 }}>
                      <div className="cell-sub">Your serial</div>
                      <div className="cell-title" style={{ fontSize: 22 }}>#{item.serialNumber}</div>
                    </div>
                    <div className="panel" style={{ padding: 12 }}>
                      <div className="cell-sub">Now serving</div>
                      <div className="cell-title" style={{ fontSize: 22 }}>{item.nowServing ? `#${item.nowServing}` : '—'}</div>
                    </div>
                    <div className="panel" style={{ padding: 12 }}>
                      <div className="cell-sub">Ahead of you</div>
                      <div className="cell-title" style={{ fontSize: 22 }}>{item.waitingAhead}</div>
                    </div>
                    <div className="panel" style={{ padding: 12 }}>
                      <div className="cell-sub">Booking status</div>
                      <div className="cell-title" style={{ fontSize: 22 }}>{item.status}</div>
                    </div>
                  </div>
                  <div className="cell-sub" style={{ marginTop: 12 }}>
                    <Activity size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                    {item.queueStatus === 'NOT_CHECKED_IN' && 'Please check in at the front desk when you arrive.'}
                    {item.queueStatus === 'WAITING' && 'You are in the waiting line — listen for your serial.'}
                    {item.queueStatus === 'CALLED' && 'Your serial has been called — please go to the doctor now.'}
                    {item.queueStatus === 'IN_CONSULTATION' && 'Consultation in progress.'}
                    {item.queueStatus === 'COMPLETED' && 'Consultation completed. Thank you for visiting CareFlow.'}
                    {item.queueStatus === 'NO_SHOW' && 'Marked as no-show. Please contact the front desk to rebook.'}
                  </div>
                  {item.checkedInAt && <div className="cell-sub">Checked in at {new Date(item.checkedInAt).toLocaleTimeString()}</div>}
                </div>
              </section>
            ))}
          </div>
        )}
      </PortalShell>
    </RequireRole>
  );
}
