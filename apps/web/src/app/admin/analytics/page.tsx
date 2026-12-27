"use client";

import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';

type AdminAnalytics = {
  totalAppointments: number;
  appointmentsByStatus: Record<string, number>;
  appointmentsByDoctor: Record<string, number>;
  appointmentsByDate: Record<string, number>;
  appointmentsByDepartment: Array<{ departmentId: string | null; name: string; slug: string | null; count: number }>;
  appointmentsByMonth: Record<string, number>;
  revenueMinor: number;
  unpaidBills: number;
  partiallyPaidBills: number;
};

type DoctorOption = { _id: string; doctorCode: string; user: { fullName: string } | null };

function formatMoney(minor: number) {
  return `${(minor / 100).toFixed(2)} BDT`;
}

function maxOf(record: Record<string, number>) {
  const values = Object.values(record);
  return values.length ? Math.max(...values) : 0;
}

export default function AdminAnalyticsPage() {
  const [data, setData] = useState<AdminAnalytics | null>(null);
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [date, setDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const url = '/analytics/admin' + (date ? `?date=${date}` : '');
      const result = await apiRequest<AdminAnalytics>(url);
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await apiRequest<{ items: DoctorOption[] }>('/doctors?includeInactive=true&limit=100');
        if (!cancelled) setDoctors(result.items);
      } catch { /* doctor labels fall back to ids */ }
    })();
    return () => { cancelled = true; };
  }, []);

  const doctorName = (id: string) => doctors.find((d) => d._id === id)?.user?.fullName ?? id.slice(-6);
  const statusMax = maxOf(data?.appointmentsByStatus ?? {});
  const departmentMax = Math.max(1, ...(data?.appointmentsByDepartment ?? []).map((row) => row.count));
  const monthEntries = Object.entries(data?.appointmentsByMonth ?? {}).sort(([a], [b]) => a.localeCompare(b)).slice(-12);
  const monthMax = maxOf(Object.fromEntries(monthEntries));

  return (
    <RequireRole roles={['admin']}>
      <PortalShell role="admin" title="Analytics">
        <div className="section-heading" style={{ marginTop: 0 }}>
          <div><h2>Hospital analytics</h2><p>Appointment volumes, department mix and collected revenue from MongoDB.</p></div>
          <button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
        </div>
        <section className="panel">
          <div className="panel-header">
            <div><h2>Overview</h2><p>{date ? `Appointments on ${date}` : 'All appointments recorded so far'}</p></div>
            <input className="search-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Filter by date" />
          </div>
          <div className="panel-body">
            {error && <div className="form-error" role="alert">{error}</div>}
            {loading && !data ? <div className="empty-state">Loading analytics…</div> : data && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
                  <div className="panel" style={{ padding: 14 }}><div className="cell-sub">Appointments</div><div className="cell-title" style={{ fontSize: 24 }}>{data.totalAppointments}</div></div>
                  <div className="panel" style={{ padding: 14 }}><div className="cell-sub">Collected revenue</div><div className="cell-title" style={{ fontSize: 24 }}>{formatMoney(data.revenueMinor)}</div></div>
                  <div className="panel" style={{ padding: 14 }}><div className="cell-sub">Unpaid bills</div><div className="cell-title" style={{ fontSize: 24 }}>{data.unpaidBills}</div></div>
                  <div className="panel" style={{ padding: 14 }}><div className="cell-sub">Partially paid</div><div className="cell-title" style={{ fontSize: 24 }}>{data.partiallyPaidBills}</div></div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16, marginTop: 20 }}>
                  <div>
                    <h3 style={{ marginBottom: 8 }}>By status</h3>
                    {Object.entries(data.appointmentsByStatus).map(([status, count]) => (
                      <div key={status} style={{ marginBottom: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                          <span>{status}</span><strong>{count}</strong>
                        </div>
                        <div style={{ background: '#eef2f4', borderRadius: 4, height: 8, marginTop: 4 }}>
                          <div style={{ width: `${statusMax ? (count / statusMax) * 100 : 0}%`, background: 'var(--navy, #17324d)', height: 8, borderRadius: 4 }} />
                        </div>
                      </div>
                    ))}
                    {Object.keys(data.appointmentsByStatus).length === 0 && <div className="empty-state">No appointments yet.</div>}
                  </div>

                  <div>
                    <h3 style={{ marginBottom: 8 }}>By department</h3>
                    {data.appointmentsByDepartment.map((row) => (
                      <div key={row.departmentId ?? row.name} style={{ marginBottom: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                          <span>{row.name}</span><strong>{row.count}</strong>
                        </div>
                        <div style={{ background: '#eef2f4', borderRadius: 4, height: 8, marginTop: 4 }}>
                          <div style={{ width: `${(row.count / departmentMax) * 100}%`, background: '#159A91', height: 8, borderRadius: 4 }} />
                        </div>
                      </div>
                    ))}
                    {data.appointmentsByDepartment.length === 0 && <div className="empty-state">No department data yet.</div>}
                  </div>

                  <div>
                    <h3 style={{ marginBottom: 8 }}>By doctor</h3>
                    <div style={{ display: 'grid', gap: 6 }}>
                      {Object.entries(data.appointmentsByDoctor).slice(0, 8).map(([id, count]) => (
                        <div key={id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, borderBottom: '1px dashed var(--border)', paddingBottom: 4 }}>
                          <span>{doctorName(id)}</span><strong>{count}</strong>
                        </div>
                      ))}
                      {Object.keys(data.appointmentsByDoctor).length === 0 && <div className="empty-state">No doctor data yet.</div>}
                    </div>
                  </div>
                </div>

                <div style={{ marginTop: 20 }}>
                  <h3 style={{ marginBottom: 8 }}>Monthly trend</h3>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', minHeight: 120, flexWrap: 'wrap' }}>
                    {monthEntries.map(([month, count]) => (
                      <div key={month} style={{ textAlign: 'center', minWidth: 46 }}>
                        <div style={{ fontSize: 12, fontWeight: 600 }}>{count}</div>
                        <div style={{
                          width: 30,
                          height: monthMax ? Math.max(6, (count / monthMax) * 90) : 6,
                          background: '#159A91',
                          borderRadius: '4px 4px 0 0',
                          margin: '0 auto',
                        }} />
                        <div style={{ fontSize: 11, color: '#758391', marginTop: 4 }}>{month.slice(5)}</div>
                      </div>
                    ))}
                    {monthEntries.length === 0 && <div className="empty-state">No monthly data yet.</div>}
                  </div>
                </div>

                <div className="cell-sub" style={{ marginTop: 16 }}>
                  <Activity size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  Daily volume: {Object.keys(data.appointmentsByDate).length} day(s) with appointments.
                </div>
              </>
            )}
          </div>
        </section>
      </PortalShell>
    </RequireRole>
  );
}
