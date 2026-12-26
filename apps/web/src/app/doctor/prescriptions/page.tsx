"use client";

import { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';

type Item = { medicineName: string; dosage: string; frequency: string; duration: string; instructions?: string };
type Prescription = { _id: string; appointmentId: string; notes?: string; items: Item[]; status: string; createdAt: string };

export default function DoctorPrescriptionsPage() {
  const [appointmentId, setAppointmentId] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<Item[]>([{ medicineName: '', dosage: '', frequency: '', duration: '', instructions: '' }]);
  const [list, setList] = useState<Prescription[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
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

  const addItem = () => setItems((prev) => [...prev, { medicineName: '', dosage: '', frequency: '', duration: '', instructions: '' }]);
  const removeItem = (i: number) => setItems((prev) => prev.filter((_, idx) => idx !== i));
  const updateItem = (i: number, field: keyof Item, value: string) => setItems((prev) => prev.map((it, idx) => idx === i ? { ...it, [field]: value } : it));

  const submit = async () => {
    setError(''); setSuccess('');
    try {
      await apiRequest('/appointments/' + appointmentId + '/prescription', {
        method: 'POST',
        body: JSON.stringify({ appointmentId, notes, items }),
      });
      setSuccess('Prescription created.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create.');
    }
  };

  return (
    <RequireRole roles={['doctor']}>
      <PortalShell role="doctor" title="Prescriptions">
        <section className="panel">
          <div className="panel-header"><div><h2>New prescription</h2></div></div>
          <div className="panel-body">
            <div className="field">
              <label>Appointment ID</label>
              <input value={appointmentId} onChange={(e) => setAppointmentId(e.target.value)} />
            </div>
            <div className="field">
              <label>Notes</label>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            {items.map((it, i) => (
              <div key={i} style={{ display: 'grid', gap: 6, marginBottom: 8, padding: 8, border: '1px solid var(--border)' }}>
                <input placeholder="Medicine" value={it.medicineName} onChange={(e) => updateItem(i, 'medicineName', e.target.value)} />
                <input placeholder="Dosage" value={it.dosage} onChange={(e) => updateItem(i, 'dosage', e.target.value)} />
                <input placeholder="Frequency" value={it.frequency} onChange={(e) => updateItem(i, 'frequency', e.target.value)} />
                <input placeholder="Duration" value={it.duration} onChange={(e) => updateItem(i, 'duration', e.target.value)} />
                <input placeholder="Instructions" value={it.instructions ?? ''} onChange={(e) => updateItem(i, 'instructions', e.target.value)} />
                <button type="button" className="secondary-button" onClick={() => removeItem(i)}>Remove</button>
              </div>
            ))}
            <button type="button" className="secondary-button" onClick={addItem}>Add medicine</button>
            <div style={{ marginTop: 8 }}>
              <button type="button" className="primary-button" onClick={() => void submit()}>Save prescription</button>
            </div>
            {error && <div className="form-error" role="alert" style={{ marginTop: 8 }}>{error}</div>}
            {success && <div style={{ marginTop: 8, color: 'var(--success)' }}>{success}</div>}
          </div>
        </section>
        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-header"><div><h2>History</h2></div></div>
          <div className="panel-body">
            {loading && <div className="empty-state">Loading…</div>}
            {!loading && list.length === 0 && <div className="empty-state">No prescriptions.</div>}
            {list.map((p) => (
              <div key={p._id} className="panel" style={{ padding: 12, marginBottom: 8 }}>
                <strong>{p.status}</strong> — {p.items.length} medicines
                <div className="cell-sub">{p.notes}</div>
              </div>
            ))}
          </div>
        </section>
      </PortalShell>
    </RequireRole>
  );
}
