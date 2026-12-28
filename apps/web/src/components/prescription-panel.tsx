"use client";

import { useCallback, useEffect, useState } from 'react';
import { Check, FileText, Loader2, Plus, Printer, RefreshCw, Trash2 } from 'lucide-react';
import { apiRequest } from '@/lib/api';

type RxRole = 'patient' | 'doctor' | 'admin' | 'receptionist';

type MedicineItem = {
  medicineName: string;
  strength?: string;
  dosage: string;
  frequency: string;
  duration: string;
  instructions?: string;
};

type Prescription = {
  _id: string;
  appointmentId: string;
  notes?: string | null;
  items: MedicineItem[];
  tests?: string | null;
  lifestyleAdvice?: string | null;
  additionalInstructions?: string | null;
  status: 'DRAFT' | 'FINALIZED';
  createdAt: string;
};

type HistoryEntry = Prescription & {
  appointment: { id: string; appointmentDate: string; status: string; serialNumber: number } | null;
};

type PrescriptionComposite = {
  prescription: Prescription | null;
  history: HistoryEntry[];
  permissions: { canCreate: boolean; canEdit: boolean; canFinalize: boolean; canPrint: boolean };
};

type MedicineForm = {
  medicineName: string;
  strength: string;
  dosage: string;
  frequency: string;
  duration: string;
  instructions: string;
};

type TreatmentForm = {
  notes: string;
  tests: string;
  lifestyleAdvice: string;
  additionalInstructions: string;
};

const SPIN_STYLE = { animation: 'hf-spin 0.8s linear infinite' } as const;

function emptyMedicine(): MedicineForm {
  return { medicineName: '', strength: '', dosage: '', frequency: '', duration: '', instructions: '' };
}

function emptyTreatment(): TreatmentForm {
  return { notes: '', tests: '', lifestyleAdvice: '', additionalInstructions: '' };
}

function treatmentFrom(prescription: Prescription | null): TreatmentForm {
  if (!prescription) return emptyTreatment();
  return {
    notes: prescription.notes ?? '',
    tests: prescription.tests ?? '',
    lifestyleAdvice: prescription.lifestyleAdvice ?? '',
    additionalInstructions: prescription.additionalInstructions ?? '',
  };
}

function medicinesFrom(prescription: Prescription | null): MedicineForm[] {
  if (!prescription || prescription.items.length === 0) return [emptyMedicine()];
  return prescription.items.map((item) => ({
    medicineName: item.medicineName,
    strength: item.strength ?? '',
    dosage: item.dosage,
    frequency: item.frequency,
    duration: item.duration,
    instructions: item.instructions ?? '',
  }));
}

/** Only fully entered rows are sent; the server owns the final validation. */
function toPayloadItems(medicines: MedicineForm[]): MedicineItem[] {
  return medicines
    .filter((item) => item.medicineName.trim() && item.dosage.trim() && item.frequency.trim() && item.duration.trim())
    .map((item) => ({
      medicineName: item.medicineName.trim(),
      ...(item.strength.trim() ? { strength: item.strength.trim() } : {}),
      dosage: item.dosage.trim(),
      frequency: item.frequency.trim(),
      duration: item.duration.trim(),
      ...(item.instructions.trim() ? { instructions: item.instructions.trim() } : {}),
    }));
}

function issuedLabel(prescription: Prescription): string {
  return new Date(prescription.createdAt).toLocaleDateString([], {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/** Read-only prescription body shared by the patient view and finalized doctor view. */
function PrescriptionView({ prescription }: { prescription: Prescription }) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div>
          <div className="cell-sub">Issued</div>
          <div style={{ fontWeight: 700 }}>{issuedLabel(prescription)}</div>
        </div>
        <span className={prescription.status === 'FINALIZED' ? 'status-pill' : 'status-pill warning'}>
          {prescription.status}
        </span>
      </div>

      <div className="table-wrap" style={{ marginTop: 14 }}>
        <table>
          <thead>
            <tr>
              <th align="left">Medicine</th>
              <th align="left">Strength</th>
              <th align="left">Dosage</th>
              <th align="left">Frequency</th>
              <th align="left">Duration</th>
              <th align="left">Instructions</th>
            </tr>
          </thead>
          <tbody>
            {prescription.items.map((item, index) => (
              <tr key={`${item.medicineName}-${index}`}>
                <td>{item.medicineName}</td>
                <td>{item.strength ?? '—'}</td>
                <td>{item.dosage}</td>
                <td>{item.frequency}</td>
                <td>{item.duration}</td>
                <td>{item.instructions ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {prescription.tests && (
        <div style={{ marginTop: 14 }}>
          <div className="cell-sub">Recommended tests</div>
          <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{prescription.tests}</p>
        </div>
      )}
      {prescription.lifestyleAdvice && (
        <div style={{ marginTop: 14 }}>
          <div className="cell-sub">Lifestyle advice</div>
          <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{prescription.lifestyleAdvice}</p>
        </div>
      )}
      {prescription.additionalInstructions && (
        <div style={{ marginTop: 14 }}>
          <div className="cell-sub">Additional treatment instructions</div>
          <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{prescription.additionalInstructions}</p>
        </div>
      )}
      {prescription.notes && (
        <div style={{ marginTop: 14 }}>
          <div className="cell-sub">Notes</div>
          <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{prescription.notes}</p>
        </div>
      )}
    </div>
  );
}

export function PrescriptionPanel({
  appointmentId,
  role,
}: {
  appointmentId: string;
  role: RxRole;
}) {
  const [data, setData] = useState<PrescriptionComposite | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [saving, setSaving] = useState(false);
  const [medicines, setMedicines] = useState<MedicineForm[]>([emptyMedicine()]);
  const [treatment, setTreatment] = useState<TreatmentForm>(emptyTreatment());
  const [openHistoryId, setOpenHistoryId] = useState<string | null>(null);

  const isDoctor = role === 'doctor';
  const isPatient = role === 'patient';
  const canUseForm = isDoctor && Boolean(data && (data.permissions.canCreate || data.permissions.canEdit));

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError('');
    try {
      const result = await apiRequest<PrescriptionComposite>(`/appointments/${appointmentId}/prescription`);
      setData(result);
      if (result.prescription && (result.permissions.canEdit || result.permissions.canCreate)) {
        setMedicines(medicinesFrom(result.prescription));
        setTreatment(treatmentFrom(result.prescription));
      }
      if (!result.prescription) {
        setMedicines([emptyMedicine()]);
        setTreatment(emptyTreatment());
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load the prescription.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [appointmentId]);

  useEffect(() => { void load(); }, [load]);

  async function saveDraft() {
    if (saving) return;
    setSaving(true);
    setActionError('');
    try {
      const items = toPayloadItems(medicines);
      if (items.length === 0) {
        setActionError('Add at least one complete medicine (name, dosage, frequency and duration).');
        return;
      }
      const body = {
        items,
        notes: treatment.notes.trim(),
        tests: treatment.tests.trim(),
        lifestyleAdvice: treatment.lifestyleAdvice.trim(),
        additionalInstructions: treatment.additionalInstructions.trim(),
      };
      if (data?.prescription) {
        // PATCH schema is strict and has no appointmentId — never send it.
        await apiRequest(`/prescriptions/${data.prescription._id}`, { method: 'PATCH', body: JSON.stringify(body) });
      } else {
        await apiRequest(`/appointments/${appointmentId}/prescription`, {
          method: 'POST',
          body: JSON.stringify({ appointmentId, ...body }),
        });
      }
      await load(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save the prescription.');
    } finally {
      setSaving(false);
    }
  }

  async function finalize() {
    if (saving || !data?.prescription) return;
    if (toPayloadItems(medicines).length === 0) {
      setActionError('Add at least one complete medicine before finalizing.');
      return;
    }
    const confirmed = window.confirm(
      'Finalize this prescription? It will be shared with the patient and can no longer be edited.',
    );
    if (!confirmed) return;
    setSaving(true);
    setActionError('');
    try {
      // Finalizing saves any pending edits and flips the status in one call.
      await apiRequest(`/prescriptions/${data.prescription._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          items: toPayloadItems(medicines),
          notes: treatment.notes.trim(),
          tests: treatment.tests.trim(),
          lifestyleAdvice: treatment.lifestyleAdvice.trim(),
          additionalInstructions: treatment.additionalInstructions.trim(),
          status: 'FINALIZED',
        }),
      });
      await load(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to finalize the prescription.');
    } finally {
      setSaving(false);
    }
  }

  function updateMedicine(index: number, field: keyof MedicineForm, value: string) {
    setMedicines((prev) => prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item)));
  }

  const prescription = data?.prescription ?? null;
  const showReadView = Boolean(prescription) && (isPatient ? prescription?.status === 'FINALIZED' : !canUseForm);
  const history = data?.history ?? [];

  return (
    <section className="panel" style={{ marginBottom: 18 }}>
      <div className="panel-header">
        <div>
          <h2>Prescription &amp; Treatment</h2>
          <p>
            {isDoctor
              ? 'Create, review and finalize the prescription for this appointment.'
              : 'The issued prescription for this visit, with medicine and treatment advice.'}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {prescription && (
            <span className={prescription.status === 'FINALIZED' ? 'status-pill' : 'status-pill warning'}>
              {prescription.status === 'FINALIZED' ? 'Issued' : 'Draft'}
            </span>
          )}
          <FileText size={20} style={{ color: 'var(--teal)' }} />
        </div>
      </div>
      <div className="panel-body">
        {loadError && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{loadError}</div>}
        {actionError && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{actionError}</div>}

        {loading && !data && (
          <div className="empty-state"><Loader2 size={20} style={SPIN_STYLE} /> Loading prescription…</div>
        )}

        {data && !isDoctor && !isPatient && (
          <div className="notice-card">
            <div className="notice-icon">i</div>
            <div>
              <strong>Private prescription</strong>
              <p>Prescriptions are only available to the patient and the assigned doctor.</p>
            </div>
          </div>
        )}

        {data && isPatient && !prescription && (
          <div className="notice-card">
            <div className="notice-icon">…</div>
            <div>
              <strong>No prescription issued yet</strong>
              <p>Your doctor has not issued a prescription for this appointment yet. It will appear here once finalized.</p>
            </div>
          </div>
        )}

        {/* Doctor: create / edit draft form -------------------------------- */}
        {data && canUseForm && (
          <div>
            <div className="cell-sub" style={{ marginBottom: 8 }}>
              {data.permissions.canCreate ? 'Draft a new prescription for this appointment.' : 'Editing the draft prescription.'}
            </div>

            {medicines.map((medicine, index) => (
              <div
                key={index}
                style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 12, marginBottom: 10 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <strong>Medicine {index + 1}</strong>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setMedicines((prev) => prev.filter((_, idx) => idx !== index))}
                    disabled={medicines.length === 1}
                  >
                    <Trash2 size={14} /> Remove
                  </button>
                </div>
                <div className="form-grid">
                  <div className="field">
                    <label>Medicine name *</label>
                    <input value={medicine.medicineName} maxLength={200} onChange={(e) => updateMedicine(index, 'medicineName', e.target.value)} placeholder="e.g. Amoxicillin" />
                  </div>
                  <div className="field">
                    <label>Strength</label>
                    <input value={medicine.strength} maxLength={100} onChange={(e) => updateMedicine(index, 'strength', e.target.value)} placeholder="e.g. 500 mg" />
                  </div>
                  <div className="field">
                    <label>Dosage *</label>
                    <input value={medicine.dosage} maxLength={100} onChange={(e) => updateMedicine(index, 'dosage', e.target.value)} placeholder="e.g. 1 capsule" />
                  </div>
                  <div className="field">
                    <label>Frequency *</label>
                    <input value={medicine.frequency} maxLength={100} onChange={(e) => updateMedicine(index, 'frequency', e.target.value)} placeholder="e.g. Three times daily" />
                  </div>
                  <div className="field">
                    <label>Duration *</label>
                    <input value={medicine.duration} maxLength={100} onChange={(e) => updateMedicine(index, 'duration', e.target.value)} placeholder="e.g. 5 days" />
                  </div>
                  <div className="field">
                    <label>Instructions</label>
                    <input value={medicine.instructions} maxLength={500} onChange={(e) => updateMedicine(index, 'instructions', e.target.value)} placeholder="e.g. After meals" />
                  </div>
                </div>
              </div>
            ))}

            <button type="button" className="secondary-button" onClick={() => setMedicines((prev) => [...prev, emptyMedicine()])}>
              <Plus size={15} /> Add medicine
            </button>

            <div className="form-grid" style={{ marginTop: 14 }}>
              <div className="field">
                <label>Recommended tests</label>
                <textarea value={treatment.tests} maxLength={2000} onChange={(e) => setTreatment((prev) => ({ ...prev, tests: e.target.value }))} placeholder="e.g. CBC, fasting blood sugar" />
              </div>
              <div className="field">
                <label>Lifestyle advice</label>
                <textarea value={treatment.lifestyleAdvice} maxLength={2000} onChange={(e) => setTreatment((prev) => ({ ...prev, lifestyleAdvice: e.target.value }))} placeholder="e.g. Rest, hydrate, light diet" />
              </div>
              <div className="field">
                <label>Additional treatment instructions</label>
                <textarea value={treatment.additionalInstructions} maxLength={2000} onChange={(e) => setTreatment((prev) => ({ ...prev, additionalInstructions: e.target.value }))} placeholder="e.g. Return if symptoms worsen after 48 hours" />
              </div>
              <div className="field">
                <label>Notes</label>
                <textarea value={treatment.notes} maxLength={2000} onChange={(e) => setTreatment((prev) => ({ ...prev, notes: e.target.value }))} placeholder="Internal notes for this prescription" />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
              <button type="button" className="primary-button" onClick={() => void saveDraft()} disabled={saving}>
                {saving ? <Loader2 size={15} style={SPIN_STYLE} /> : <Check size={15} />}
                {saving ? 'Saving…' : data.prescription ? 'Save changes' : 'Save draft'}
              </button>
              {data.prescription && data.permissions.canFinalize && (
                <button type="button" className="secondary-button" onClick={() => void finalize()} disabled={saving}>
                  Finalize &amp; issue
                </button>
              )}
              <button type="button" className="secondary-button" onClick={() => { void load(); }} disabled={loading}>
                <RefreshCw size={15} /> Refresh
              </button>
            </div>
            <div className="cell-sub" style={{ marginTop: 8 }}>
              Finalizing issues the prescription to the patient. Finalized prescriptions are preserved and can no longer be edited.
            </div>
          </div>
        )}

        {/* Read-only view (patient after finalize, doctor after finalize) --- */}
        {data && prescription && showReadView && (
          <div>
            <PrescriptionView prescription={prescription} />
            {isPatient && data.permissions.canPrint && (
              <div style={{ marginTop: 16 }}>
                <button type="button" className="secondary-button" onClick={() => window.print()}>
                  <Printer size={15} /> Print prescription
                </button>
              </div>
            )}
            {isDoctor && !canUseForm && prescription.status === 'FINALIZED' && (
              <div className="cell-sub" style={{ marginTop: 12 }}>
                This prescription has been issued and is preserved as part of the patient&apos;s record.
              </div>
            )}
          </div>
        )}

        {/* Prescription history -------------------------------------------- */}
        <div style={{ marginTop: 24 }}>
          <div className="cell-sub" style={{ marginBottom: 8 }}>
            Prescription history{isDoctor ? ' you issued to this patient' : ''}
          </div>
          {history.length === 0 && (
            <div className="empty-state" style={{ padding: '18px 12px' }}>
              No previous prescriptions for this patient yet.
            </div>
          )}
          {history.map((entry) => (
            <div key={entry._id} style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 12, marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                <div>
                  <strong>
                    {entry.appointment
                      ? `${entry.appointment.appointmentDate} · visit #${entry.appointment.serialNumber}`
                      : issuedLabel(entry)}
                  </strong>
                  <div className="cell-sub">
                    {entry.items.length} medicine{entry.items.length === 1 ? '' : 's'} · issued {issuedLabel(entry)}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span className={entry.status === 'FINALIZED' ? 'status-pill' : 'status-pill warning'}>{entry.status}</span>
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => setOpenHistoryId((prev) => (prev === entry._id ? null : entry._id))}
                  >
                    {openHistoryId === entry._id ? 'Hide' : 'View'}
                  </button>
                </div>
              </div>
              {openHistoryId === entry._id && (
                <div style={{ marginTop: 12 }}>
                  <PrescriptionView prescription={entry} />
                  {isPatient && (
                    <div style={{ marginTop: 10 }}>
                      <button type="button" className="secondary-button" onClick={() => window.print()}>
                        <Printer size={15} /> Print
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
