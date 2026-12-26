"use client";

import { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';

type Item = { medicineName: string; dosage: string; frequency: string; duration: string; instructions?: string };
type Prescription = { _id: string; notes?: string; items: Item[]; status: string; createdAt: string };

export default function PatientPrescriptionsPage() {
  const [list, setList] = useState<Prescription[]>([]);
  const [selected, setSelected] = useState<Prescription | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await apiRequest<{ items: Prescription[] }>('/prescriptions');
      setList(r.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const open = async (id: string) => {
    try {
      const r = await apiRequest<{ prescription: Prescription }>('/prescriptions/' + id);
      setSelected(r.prescription);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load.');
    }
  };

  return (
    <RequireRole roles={['patient']}>
      <PortalShell role="patient" title="Prescriptions">
        <section className="panel">
          <div className="panel-header"><div><h2>My prescriptions</h2></div></div>
          <div className="panel-body">
            {loading && <div className="empty-state">Loading…</div>}
            {error && <div className="form-error" role="alert">{error}</div>}
            {!loading && list.length === 0 && <div className="empty-state">No prescriptions yet.</div>}
            {list.map((p) => (
              <div key={p._id} className="panel" style={{ padding: 12, marginBottom: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <strong>{p.status}</strong>
                  <button type="button" className="text-link" onClick={() => void open(p._id)}>View</button>
                </div>
                <div className="cell-sub">{new Date(p.createdAt).toLocaleDateString()}</div>
              </div>
            ))}
            {selected && (
              <div className="panel" style={{ padding: 16, marginTop: 12 }}>
                <h3>Prescription details</h3>
                {selected.notes && <p className="cell-sub">{selected.notes}</p>}
                <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
                  <thead><tr><th align="left">Medicine</th><th align="left">Dosage</th><th align="left">Frequency</th><th align="left">Duration</th><th align="left">Instructions</th></tr></thead>
                  <tbody>
                    {selected.items.map((it, i) => (
                      <tr key={i}>
                        <td>{it.medicineName}</td>
                        <td>{it.dosage}</td>
                        <td>{it.frequency}</td>
                        <td>{it.duration}</td>
                        <td>{it.instructions ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button type="button" className="secondary-button" style={{ marginTop: 8 }} onClick={() => window.print()}>Print</button>
              </div>
            )}
          </div>
        </section>
      </PortalShell>
    </RequireRole>
  );
}
