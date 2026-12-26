"use client";

import { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';

type AdminAnalytics = {
  totalAppointments: number;
  appointmentsByStatus: Record<string, number>;
  appointmentsByDoctor: Record<string, number>;
  appointmentsByDate: Record<string, number>;
  appointmentsByDepartment: Array<{
    departmentId: string | null;
    name: string;
    slug: string | null;
    count: number;
  }>;
  appointmentsByMonth: Record<string, number>;
  revenueMinor: number;
  unpaidBills: number;
  partiallyPaidBills: number;
};

export default function AdminDashboardPage() {
  const [data, setData] = useState<AdminAnalytics | null>(null);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const url = '/analytics/admin' + (date ? '?date=' + date : '');
      const result = await apiRequest<AdminAnalytics>(url);
      setData(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => { void load(); }, [load]);

  const statusCounts = data?.appointmentsByStatus ?? {};
  const totalAppointments = data?.totalAppointments ?? 0;
  const revenue = data?.revenueMinor ?? 0;

  return (
    <RequireRole roles={['admin']}>
      <PortalShell role="admin" title="Admin Dashboard">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Admin Dashboard</h2>
              <p>Hospital-wide overview.</p>
            </div>
          </div>
          <div className="panel-body">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Total Appointments</div>
                <div className="cell-title">{totalAppointments}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Booked</div>
                <div className="cell-title">{statusCounts.BOOKED ?? 0}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Completed</div>
                <div className="cell-title">{statusCounts.COMPLETED ?? 0}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Cancelled</div>
                <div className="cell-title">{statusCounts.CANCELLED ?? 0}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">No Show</div>
                <div className="cell-title">{statusCounts.NO_SHOW ?? 0}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Revenue (minor units)</div>
                <div className="cell-title">{revenue}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Unpaid Bills</div>
                <div className="cell-title">{data?.unpaidBills ?? 0}</div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="cell-sub">Partially Paid</div>
                <div className="cell-title">{data?.partiallyPaidBills ?? 0}</div>
              </div>
            </div>
            {loading && <div className="empty-state">Loading…</div>}
            {error && <div className="form-error" role="alert">{error}</div>}
            {!loading && Object.keys(statusCounts).length === 0 && <div className="empty-state">No appointments yet.</div>}
            {!loading && Object.keys(statusCounts).length > 0 && (
              <>
                <div style={{ marginTop: 16 }}>
                <h3>Appointments by Date</h3>
                <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
                  <thead>
                    <tr>
                      <th align="left">Date</th>
                      <th align="right">Count</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(data?.appointmentsByDate ?? {})
                      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
                      .map(([d, c]) => (
                        <tr key={d}>
                          <td>{d}</td>
                          <td align="right">{c}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              <div style={{ marginTop: 16 }}>
                <h3>Appointments by Department</h3>
                <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
                  <thead>
                    <tr>
                      <th align="left">Department</th>
                      <th align="right">Count</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.appointmentsByDepartment ?? [])
                      .slice()
                      .sort((a, b) => (a.name < b.name ? -1 : 1))
                      .map((d) => (
                        <tr key={d.departmentId ?? d.name}>
                          <td>{d.name}</td>
                          <td align="right">{d.count}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              <div style={{ marginTop: 16 }}>
                <h3>Monthly Trends</h3>
                <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
                  <thead>
                    <tr>
                      <th align="left">Month</th>
                      <th align="right">Count</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(data?.appointmentsByMonth ?? {})
                      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
                      .map(([m, c]) => (
                        <tr key={m}>
                          <td>{m}</td>
                          <td align="right">{c}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>
        </section>
      </PortalShell>
    </RequireRole>
  );
}
