"use client";

import { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';

type DoctorAnalytics = {
  todayAppointments: number;
  completedToday: number;
  waitingToday: number;
  upcomingToday: number;
  date: string;
};

export default function DoctorDashboardPage() {
  const [data, setData] = useState<DoctorAnalytics | null>(null);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const url = '/analytics/doctor' + (date ? '?date=' + date : '');
      const result = await apiRequest<DoctorAnalytics>(url);
      setData(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => { void load(); }, [load]);

  return (
    <RequireRole roles={['doctor']}>
      <PortalShell role="doctor" title="Doctor Dashboard">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Doctor Dashboard</h2>
              <p>Your appointments for {data?.date ?? date}.</p>
            </div>
          </div>
          <div className="panel-body">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Today\'s Appointments</div>
                <div className="cell-title">{data?.todayAppointments ?? 0}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Completed</div>
                <div className="cell-title">{data?.completedToday ?? 0}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Waiting / In Consultation</div>
                <div className="cell-title">{data?.waitingToday ?? 0}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Upcoming</div>
                <div className="cell-title">{data?.upcomingToday ?? 0}</div>
              </div>
            </div>
            {loading && <div className="empty-state">Loading…</div>}
            {error && <div className="form-error" role="alert">{error}</div>}
            {!loading && data?.todayAppointments === 0 && <div className="empty-state">No appointments for the selected date.</div>}
          </div>
        </section>
      </PortalShell>
    </RequireRole>
  );
}
