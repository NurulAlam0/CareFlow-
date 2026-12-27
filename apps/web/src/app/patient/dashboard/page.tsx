"use client";

import { useCallback, useEffect, useState } from 'react';
import { CalendarPlus, CheckCircle2, ClipboardList, CreditCard, FileText } from 'lucide-react';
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
  startsAt: string | null;
  endsAt: string | null;
  doctor: { fullName: string | null; specialty: string | null } | null;
  department: { name: string } | null;
};

type QueueItem = {
  id: string;
  serialNumber: number;
  queueStatus: string;
  waitingAhead: number;
  nowServing: number | null;
  doctor: { fullName: string | null } | null;
};

type Bill = { _id: string; status: string; totalMinor: number; paidAmountMinor: number; currency: string };

const ACTIVE_STATUSES = ['BOOKED', 'CONFIRMED'];

function money(minor: number, currency = 'BDT') {
  return `${(minor / 100).toFixed(2)} ${currency}`;
}

function timeLabel(iso: string | null) {
  if (!iso) return '—';
  return toHospitalWallTime(iso).slice(11, 16);
}

/**
 * Patient dashboard: real data from the appointments, queue and billing APIs
 * — never hardcoded statistics.
 */
export default function PatientDashboardPage() {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [queueDate, setQueueDate] = useState('');
  const [bills, setBills] = useState<Bill[]>([]);
  const [prescriptionCount, setPrescriptionCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [appointmentResult, queueResult, billResult, prescriptionResult] = await Promise.all([
        apiRequest<{ items: Appointment[] }>('/appointments?limit=100'),
        apiRequest<{ date: string; items: QueueItem[] }>('/queue/me'),
        apiRequest<{ items: Bill[] }>('/bills'),
        apiRequest<{ pagination: { total: number } }>('/prescriptions?limit=1'),
      ]);
      setAppointments(appointmentResult.items);
      setQueueItems(queueResult.items);
      setQueueDate(queueResult.date);
      setBills(billResult.items);
      setPrescriptionCount(prescriptionResult.pagination.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const today = toHospitalWallTime(new Date()).slice(0, 10);
  const upcoming = appointments
    .filter((a) => a.appointmentDate >= today && ACTIVE_STATUSES.includes(a.status))
    .sort((a, b) => a.appointmentDate.localeCompare(b.appointmentDate));
  const next = upcoming[0] ?? null;
  const activeQueue = queueItems.find((item) => !['COMPLETED', 'NO_SHOW'].includes(item.queueStatus)) ?? null;
  const outstanding = bills
    .filter((bill) => bill.status !== 'PAID' && bill.status !== 'VOID')
    .reduce((sum, bill) => sum + Math.max(0, bill.totalMinor - bill.paidAmountMinor), 0);

  return (
    <RequireRole roles={['patient']}>
      <PortalShell role="patient" title="Dashboard">
        <section className="welcome-panel">
          <div>
            <span className="eyebrow">CAREFLOW PATIENT PORTAL</span>
            <h2>Welcome back</h2>
            <p>Book free appointments, follow your queue in real time, and keep track of prescriptions and invoices.</p>
          </div>
          <div className="welcome-icon"><CheckCircle2 size={34} /></div>
        </section>

        {error && <div className="form-error" role="alert" style={{ marginTop: 16 }}>{error}</div>}
        {loading ? <div className="empty-state">Loading your dashboard…</div> : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginTop: 20 }}>
              <div className="panel" style={{ padding: 14 }}>
                <div className="cell-sub">Upcoming appointments</div>
                <div className="cell-title" style={{ fontSize: 24 }}>{upcoming.length}</div>
                <Link className="text-link" href="/patient/appointments">View all</Link>
              </div>
              <div className="panel" style={{ padding: 14 }}>
                <div className="cell-sub">Queue today ({queueDate || today})</div>
                <div className="cell-title" style={{ fontSize: 24 }}>
                  {activeQueue ? `#${activeQueue.serialNumber}` : '—'}
                </div>
                <span className="cell-sub">{activeQueue ? activeQueue.queueStatus.replace(/_/g, ' ').toLowerCase() : 'No appointment today'}</span>
              </div>
              <div className="panel" style={{ padding: 14 }}>
                <div className="cell-sub">Outstanding balance</div>
                <div className="cell-title" style={{ fontSize: 24 }}>{money(outstanding)}</div>
                <Link className="text-link" href="/patient/invoices">View invoices</Link>
              </div>
              <div className="panel" style={{ padding: 14 }}>
                <div className="cell-sub">Prescriptions</div>
                <div className="cell-title" style={{ fontSize: 24 }}>{prescriptionCount}</div>
                <Link className="text-link" href="/patient/prescriptions">View prescriptions</Link>
              </div>
            </div>

            <section className="panel" style={{ marginTop: 20 }}>
              <div className="panel-header">
                <div><h2>Next appointment</h2><p>{next ? `${next.appointmentDate} · ${timeLabel(next.startsAt)}–${timeLabel(next.endsAt)} (Asia/Dhaka)` : 'Nothing scheduled yet'}</p></div>
                <Link className="primary-button" href="/patient/book-appointment"><CalendarPlus size={16} /> Book</Link>
              </div>
              <div className="panel-body">
                {!next ? (
                  <div className="empty-state">You have no upcoming appointments. Booking is free — reserve a slot in a few clicks.</div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16 }}>
                    <div className="field" style={{ margin: 0 }}><label>Doctor</label><span className="cell-title">{next.doctor?.fullName ?? 'Doctor'}</span><span className="cell-sub">{next.doctor?.specialty || ''}</span></div>
                    <div className="field" style={{ margin: 0 }}><label>Department</label><span className="cell-title">{next.department?.name ?? '—'}</span></div>
                    <div className="field" style={{ margin: 0 }}><label>Date &amp; time</label><span className="cell-title">{next.appointmentDate} {timeLabel(next.startsAt)}</span></div>
                    <div className="field" style={{ margin: 0 }}><label>Serial number</label><span className="cell-title">#{next.serialNumber}</span></div>
                    <div className="field" style={{ margin: 0 }}><label>Booking reference</label><span className="cell-title" style={{ fontSize: 12 }}>{next.id}</span></div>
                  </div>
                )}
              </div>
            </section>

            <section className="panel" style={{ marginTop: 20 }}>
              <div className="panel-header">
                <div><h2>Quick actions</h2><p>Everything in one place.</p></div>
              </div>
              <div className="panel-body">
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <Link className="secondary-button" href="/patient/book-appointment"><CalendarPlus size={16} /> Book appointment</Link>
                  <Link className="secondary-button" href="/patient/appointments"><ClipboardList size={16} /> My appointments</Link>
                  <Link className="secondary-button" href="/patient/queue">Queue status</Link>
                  <Link className="secondary-button" href="/patient/prescriptions"><FileText size={16} /> Prescriptions</Link>
                  <Link className="secondary-button" href="/patient/invoices"><CreditCard size={16} /> Bills &amp; payments</Link>
                </div>
              </div>
            </section>
          </>
        )}
      </PortalShell>
    </RequireRole>
  );
}
