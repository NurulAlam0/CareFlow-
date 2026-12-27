"use client";

import { useCallback, useEffect, useState } from 'react';
import { FileText, RefreshCw } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';

type Item = { medicineName: string; dosage: string; frequency: string; duration: string; instructions?: string };

type Prescription = {
  _id: string;
  appointmentId: string;
  notes?: string;
  items: Item[];
  status: string;
  createdAt: string;
  patient: { id: string; patientNumber: string; fullName: string | null } | null;
  doctor: { id: string; doctorCode: string; fullName: string | null } | null;
};

type ListResponse = { items: Prescription[]; pagination: { page: number; limit: number; total: number; pages: number } };

export default function AdminPrescriptionsPage() {
  const [items, setItems] = useState<Prescription[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, pages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest<ListResponse>(`/prescriptions?page=${page}&limit=20`);
      setItems(result.items);
      setPagination(result.pagination);
    } catch (err) {
      setItems([]);
      setError(err instanceof Error ? err.message : 'Unable to load prescriptions.');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => { void load(); }, [load]);

  return (
    <RequireRole roles={['admin']}>
      <PortalShell role="admin" title="Prescriptions">
        <div className="section-heading" style={{ marginTop: 0 }}>
          <div><h2>Prescriptions</h2><p>Read-only overview of every prescription issued across the hospital.</p></div>
          <button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
        </div>
        <section className="panel">
          <div className="panel-header"><div><h2>All prescriptions</h2><p>{pagination.total} records</p></div></div>
          {error && <div className="form-error" style={{ margin: '0 20px 14px' }} role="alert">{error}</div>}
          {loading ? <div className="empty-state">Loading prescriptions…</div> : items.length === 0 ? (
            <div className="empty-state"><FileText size={25} style={{ marginBottom: 8 }} /><strong>No prescriptions yet</strong>Prescriptions appear here after doctors create them.</div>
          ) : (
            <>
              <div className="table-wrap"><table>
                <thead><tr><th>Created</th><th>Patient</th><th>Doctor</th><th>Medicines</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>{items.map((p) => (
                  <tr key={p._id}>
                    <td><span className="cell-title">{new Date(p.createdAt).toLocaleDateString()}</span><span className="cell-sub">{p._id}</span></td>
                    <td><span className="cell-title">{p.patient?.fullName ?? 'Patient'}</span><span className="cell-sub">{p.patient?.patientNumber ?? '—'}</span></td>
                    <td><span className="cell-title">{p.doctor?.fullName ?? 'Doctor'}</span><span className="cell-sub">{p.doctor?.doctorCode ?? '—'}</span></td>
                    <td><span className="cell-title">{p.items.length}</span></td>
                    <td><span className={p.status === 'FINALIZED' ? 'status-pill' : 'status-pill warning'}>{p.status}</span></td>
                    <td><button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => setExpanded((current) => current === p._id ? '' : p._id)}>{expanded === p._id ? 'Hide' : 'View'}</button></td>
                  </tr>
                ))}</tbody>
              </table></div>
              {expanded && (() => {
                const p = items.find((row) => row._id === expanded);
                if (!p) return null;
                return (
                  <div className="panel-body" style={{ borderTop: '1px solid var(--border)' }}>
                    <h3 style={{ marginBottom: 6 }}>Prescription {p._id}</h3>
                    {p.notes && <p className="cell-sub" style={{ marginBottom: 8 }}>{p.notes}</p>}
                    <div className="table-wrap"><table>
                      <thead><tr><th>Medicine</th><th>Dosage</th><th>Frequency</th><th>Duration</th><th>Instructions</th></tr></thead>
                      <tbody>{p.items.map((it, i) => (
                        <tr key={i}><td>{it.medicineName}</td><td>{it.dosage}</td><td>{it.frequency}</td><td>{it.duration}</td><td>{it.instructions ?? '—'}</td></tr>
                      ))}</tbody>
                    </table></div>
                  </div>
                );
              })()}
              <div className="toolbar" style={{ margin: 0 }}><div className="toolbar-left">
                <button className="secondary-button" disabled={pagination.page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</button>
                <span className="cell-sub">Page {pagination.page} of {pagination.pages || 1}</span>
                <button className="secondary-button" disabled={pagination.page >= pagination.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
              </div></div>
            </>
          )}
        </section>
      </PortalShell>
    </RequireRole>
  );
}
