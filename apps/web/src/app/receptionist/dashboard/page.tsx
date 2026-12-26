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

type QueueBriefEvidence = { id: string; text: string };
type QueueBriefSuggestion = { text: string; evidenceIds: string[] };
type QueueBriefResult = {
  waitingCount: number;
  longestWaitMinutes: number;
  doctorWorkload: Array<{ doctorCode: string; waitingCount: number }>;
  departmentWorkload: Array<{ departmentName: string; waitingCount: number }>;
  evidence: QueueBriefEvidence[];
  output: { summary: string; suggestions: QueueBriefSuggestion[] };
  mode: 'live' | 'fallback';
  provider?: string;
  model?: string;
  generatedAt: string;
};

export default function ReceptionistDashboardPage() {
  const [data, setData] = useState<ReceptionAnalytics | null>(null);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Queue brief state.
  const [brief, setBrief] = useState<QueueBriefResult | null>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState('');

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

  const generateBrief = useCallback(async () => {
    setBriefLoading(true);
    setBriefError('');
    setBrief(null);
    try {
      const result = await apiRequest<QueueBriefResult>('/agents/reception-queue-brief', {
        method: 'POST',
        body: JSON.stringify({ date }),
      });
      setBrief(result);
    } catch (e) {
      setBriefError(e instanceof Error ? e.message : 'Unable to generate queue brief.');
    } finally {
      setBriefLoading(false);
    }
  }, [date]);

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

            {/* Queue Brief action row. */}
            <div style={{ marginTop: 16, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="secondary-button"
                disabled={briefLoading}
                onClick={() => void generateBrief()}
              >
                {briefLoading ? 'Generating queue brief…' : 'Generate Queue Brief'}
              </button>
              {briefError && (
                <span className="cell-sub" style={{ color: 'var(--destructive)' }}>
                  {briefError}
                </span>
              )}
            </div>

            {/* AI explanation card. */}
            {brief && (
              <section className="panel" style={{ marginTop: 16 }}>
                <div className="panel-header">
                  <div>
                    <h2>
                      {brief.mode === 'live' ? 'AI Queue Brief' : 'Queue Brief (verified records)'}
                    </h2>
                    <p className="cell-sub">
                      {brief.output.summary}
                      {brief.mode === 'live'
                        ? ` (via ${brief.provider}, generated ${new Date(brief.generatedAt).toLocaleString()})`
                        : ` — generated ${new Date(brief.generatedAt).toLocaleString()}`}
                    </p>
                  </div>
                </div>
                <div className="panel-body">
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 12 }}>
                    <div className="panel" style={{ padding: 12 }}>
                      <div className="cell-sub">Waiting Queue</div>
                      <div className="cell-title">{brief.waitingCount}</div>
                    </div>
                    <div className="panel" style={{ padding: 12 }}>
                      <div className="cell-sub">Longest Wait</div>
                      <div className="cell-title">{brief.longestWaitMinutes} min</div>
                    </div>
                  </div>

                  {brief.doctorWorkload.length > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      <strong style={{ display: 'block', marginBottom: 6 }}>Workload by doctor</strong>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 8 }}>
                        {brief.doctorWorkload.map((item) => (
                          <div key={item.doctorCode} className="panel" style={{ padding: 8 }}>
                            <div className="cell-sub">{item.doctorCode}</div>
                            <div className="cell-title">{item.waitingCount}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {brief.departmentWorkload.length > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      <strong style={{ display: 'block', marginBottom: 6 }}>Workload by department</strong>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 8 }}>
                        {brief.departmentWorkload.map((item) => (
                          <div key={item.departmentName} className="panel" style={{ padding: 8 }}>
                            <div className="cell-sub">{item.departmentName}</div>
                            <div className="cell-title">{item.waitingCount}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {brief.output.suggestions.length > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      <strong style={{ display: 'block', marginBottom: 6 }}>Suggestions</strong>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 8 }}>
                        {brief.output.suggestions.map((suggestion, index) => (
                          <div key={index} className="panel" style={{ padding: 10 }}>
                            <p style={{ margin: '0 0 6px', fontSize: 14 }}>{suggestion.text}</p>
                            {suggestion.evidenceIds.length > 0 && (
                              <div className="cell-sub" style={{ fontSize: 12, opacity: 0.8 }}>
                                Evidence: {suggestion.evidenceIds.join(', ')}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {brief.evidence.length > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      <strong style={{ display: 'block', marginBottom: 6 }}>Reference</strong>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 8 }}>
                        {brief.evidence.map((item) => (
                          <div key={item.id} className="panel" style={{ padding: 10, fontSize: 13 }}>
                            <div className="cell-sub" style={{ fontSize: 12, opacity: 0.7, marginBottom: 4 }}>{item.id}</div>
                            <div style={{ fontSize: 13 }}>{item.text}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            )}

            {loading && <div className="empty-state">Loading…</div>}
            {error && <div className="form-error" role="alert">{error}</div>}
            {!loading && data?.todayBookings === 0 && <div className="empty-state">No bookings for the selected date.</div>}
          </div>
        </section>
      </PortalShell>
    </RequireRole>
  );
}
