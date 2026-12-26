"use client";

import { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';

type ReceptionAnalytics = {
  todayBookings: number;
  checkedIn: number;
  waitingQueue: number;
  unpaidBills: number;
  date: string;
};

export default function ReceptionistDashboardPage() {
  const [data, setData] = useState<ReceptionAnalytics | null>(null);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const url = '/analytics/reception' + (date ? '?date=' + date : '');
      const result = await apiRequest<ReceptionAnalytics>(url);
      setData(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => { void load(); }, [load]);

  return (
    <RequireRole roles={['receptionist']}>
      <PortalShell role="receptionist" title="Receptionist Dashboard">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Receptionist Dashboard</h2>
              <p>Operational overview for {data?.date ?? date}.</p>
            </div>
          </div>
          <div className="panel-body">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Today\'s Bookings</div>
                <div className="cell-title">{data?.todayBookings ?? 0}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Checked In</div>
                <div className="cell-title">{data?.checkedIn ?? 0}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Waiting Queue</div>
                <div className="cell-title">{data?.waitingQueue ?? 0}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Unpaid Bills</div>
                <div className="cell-title">{data?.unpaidBills ?? 0}</div>
              </div>
            </div>
            {loading && <div className="empty-state">Loading…</div>}
            {error && <div className="form-error" role="alert">{error}</div>}
            {!loading && data?.todayBookings === 0 && <div className="empty-state">No bookings for the selected date.</div>}
          </div>
        </section>
      </PortalShell>
    </RequireRole>
  );
}
