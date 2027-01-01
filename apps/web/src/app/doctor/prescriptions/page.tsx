"use client";

import { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';

type Item = { medicineName: string; dosage: string; frequency: string; duration: string; instructions?: string };
type Prescription = { _id: string; appointmentId: string; notes?: string; items: Item[]; status: string; createdAt: string };

type AppointmentOption = {
  id: string;
  serialNumber: number;
  status: string;
  appointmentDate: string;
  patient: { id: string; patientNumber: string; fullName: string | null } | null;
};

const EMPTY_ITEM: Item = { medicineName: '', dosage: '', frequency: '', duration: '', instructions: '' };

export default function DoctorPrescriptionsPage() {
  const [appointmentId, setAppointmentId] = useState('');
  const [appointments, setAppointments] = useState<AppointmentOption[]>([]);
  const [appointmentsLoaded, setAppointmentsLoaded] = useState(false);
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<Item[]>([{ ...EMPTY_ITEM }]);
  const [list, setList] = useState<Prescription[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);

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

  // The doctor's own appointments, used as the prescription target picker.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const r = await apiRequest<{ items: AppointmentOption[] }>('/appointments?limit=100');
        if (!cancelled) setAppointments(r.items.filter((a) => a.status !== 'CANCELLED'));
      } catch { /* picker stays empty; free-text id still available */ }
      finally { if (!cancelled) setAppointmentsLoaded(true); }
    })();
    return () => { cancelled = true; };
  }, []);

  // Pre-fill from /doctor/appointments?appointmentId=… deep link.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const preset = params.get('appointmentId');
    if (preset) setAppointmentId(preset);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const addItem = () => setItems((prev) => [...prev, { ...EMPTY_ITEM }]);
  const removeItem = (i: number) => setItems((prev) => prev.filter((_, idx) => idx !== i));
  const updateItem = (i: number, field: keyof Item, value: string) => setItems((prev) => prev.map((it, idx) => idx === i ? { ...it, [field]: value } : it));

  const submit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(''); setSuccess('');
    try {
      await apiRequest('/appointments/' + appointmentId + '/prescription', {
        method: 'POST',
        body: JSON.stringify({ appointmentId, notes, items }),
      });
      setSuccess('Prescription created.');
      setNotes('');
      setItems([{ ...EMPTY_ITEM }]);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create.');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedAppointment = appointments.find((a) => a.id === appointmentId);
  const canSubmit = Boolean(appointmentId) && items.some((it) => it.medicineName.trim());

  return (
    <RequireRole roles={['doctor']}>
      <PortalShell role="doctor" title="Prescriptions">
        <section className="panel">
          <div className="panel-header"><div><h2>New prescription</h2><p>Select one of your appointments and add the medicines.</p></div></div>
          <div className="panel-body">
            <div className="field">
              <label htmlFor="rx-appointment">Appointment</label>
              <select id="rx-appointment" value={appointmentId} onChange={(e) => setAppointmentId(e.target.value)}>
                <option value="">{appointments.length ? 'Select an appointment…' : appointmentsLoaded ? 'No appointments yet' : 'Loading your appointments…'}</option>
                {appointments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.appointmentDate} · #{a.serialNumber} · {a.patient?.fullName ?? 'Patient'} ({a.status})
                  </option>
                ))}
              </select>
              {selectedAppointment && (
                <span className="field-hint">
                  {selectedAppointment.patient?.fullName ?? 'Patient'} · {selectedAppointment.patient?.patientNumber ?? ''} · reference {selectedAppointment.id}
                </span>
              )}
            </div>
            <div className="field">
              <label htmlFor="rx-notes">Notes</label>
              <textarea id="rx-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            {items.map((it, i) => (
              <div key={i} style={{ display: 'grid', gap: 6, marginBottom: 8, padding: 8, border: '1px solid var(--border)' }}>
                <input placeholder="Medicine" value={it.medicineName} onChange={(e) => updateItem(i, 'medicineName', e.target.value)} />
                <input placeholder="Dosage" value={it.dosage} onChange={(e) => updateItem(i, 'dosage', e.target.value)} />
                <input placeholder="Frequency" value={it.frequency} onChange={(e) => updateItem(i, 'frequency', e.target.value)} />
                <input placeholder="Duration" value={it.duration} onChange={(e) => updateItem(i, 'duration', e.target.value)} />
                <input placeholder="Instructions" value={it.instructions ?? ''} onChange={(e) => updateItem(i, 'instructions', e.target.value)} />
                <button type="button" className="secondary-button" onClick={() => removeItem(i)} disabled={items.length === 1}>Remove</button>
              </div>
            ))}
            <button type="button" className="secondary-button" onClick={addItem}>Add medicine</button>
            <div style={{ marginTop: 8 }}>
              <button type="button" className="primary-button" onClick={() => void submit()} disabled={!canSubmit || submitting}>
                {submitting ? 'Saving…' : 'Save prescription'}
              </button>
            </div>
            {error && <div className="form-error" role="alert" style={{ marginTop: 8 }}>{error}</div>}
            {success && <div className="form-success" role="status" style={{ marginTop: 8 }}>{success}</div>}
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
