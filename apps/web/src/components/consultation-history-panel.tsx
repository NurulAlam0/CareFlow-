"use client";

import { useCallback, useEffect, useState } from 'react';
import { ClipboardList, Loader2, RefreshCw, Check } from 'lucide-react';
import { apiRequest } from '@/lib/api';

type ChRole = 'patient' | 'doctor' | 'admin' | 'receptionist';

type ConsultationRecord = {
  id: string;
  appointmentId: string;
  consultationAt: string;
  notes?: string | null;
  clinicalObservations?: string | null;
  assessment?: string | null;
  treatmentPlan?: string | null;
  patientSummary?: string | null;
  patientInstructions?: string | null;
  status: 'DRAFT' | 'FINALIZED';
  completedAt: string | null;
  createdAt: string;
  appointment: { id: string; appointmentDate: string; status: string; serialNumber: number } | null;
};

type ConsultationComposite = {
  record: ConsultationRecord | null;
  history: ConsultationRecord[];
  permissions: {
    canCreate: boolean;
    canEdit: boolean;
    canFinalize: boolean;
    canMarkCompleted: boolean;
    canViewPrivate: boolean;
  };
};

type RecordForm = {
  date: string;
  time: string;
  notes: string;
  clinicalObservations: string;
  assessment: string;
  treatmentPlan: string;
  patientSummary: string;
  patientInstructions: string;
};

const SPIN_STYLE = { animation: 'hf-spin 0.8s linear infinite' } as const;

/** Hospital-local `YYYY-MM-DD` of an instant (Asia/Dhaka). */
function hospitalDateOf(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(iso));
}

/** Hospital-local `HH:mm` of an instant (Asia/Dhaka). */
function hospitalTimeOf(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso));
}

function formatStamp(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString([], {
    timeZone: 'Asia/Dhaka',
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function emptyForm(): RecordForm {
  const now = new Date();
  return {
    date: hospitalDateOf(now.toISOString()),
    time: hospitalTimeOf(now.toISOString()),
    notes: '',
    clinicalObservations: '',
    assessment: '',
    treatmentPlan: '',
    patientSummary: '',
    patientInstructions: '',
  };
}

function formFrom(record: ConsultationRecord): RecordForm {
  return {
    date: hospitalDateOf(record.consultationAt),
    time: hospitalTimeOf(record.consultationAt),
    notes: record.notes ?? '',
    clinicalObservations: record.clinicalObservations ?? '',
    assessment: record.assessment ?? '',
    treatmentPlan: record.treatmentPlan ?? '',
    patientSummary: record.patientSummary ?? '',
    patientInstructions: record.patientInstructions ?? '',
  };
}

/** Doctor-only section renderer — never used in the patient's view. */
function PrivateSection({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div style={{ marginTop: 14 }}>
      <div className="cell-sub">{label}</div>
      <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{value}</p>
    </div>
  );
}

export function ConsultationHistoryPanel({
  appointmentId,
  role,
}: {
  appointmentId: string;
  role: ChRole;
}) {
  const [data, setData] = useState<ConsultationComposite | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<RecordForm>(emptyForm());
  const [openHistoryId, setOpenHistoryId] = useState<string | null>(null);

  const isDoctor = role === 'doctor';
  const isPatient = role === 'patient';
  const canUseForm = isDoctor && Boolean(data && (data.permissions.canCreate || data.permissions.canEdit));

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError('');
    try {
      const result = await apiRequest<ConsultationComposite>(`/appointments/${appointmentId}/consultation`);
      setData(result);
      if (result.record && (result.permissions.canEdit || result.permissions.canCreate)) {
        setForm(formFrom(result.record));
      }
      if (!result.record) setForm(emptyForm());
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load the consultation record.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [appointmentId]);

  useEffect(() => { void load(); }, [load]);

  /** Hospital-local wall time pinned to Asia/Dhaka → unambiguous instant. */
  function toInstant(): Date | null {
    if (!form.date || !form.time) return null;
    const value = new Date(`${form.date}T${form.time}:00+06:00`);
    return Number.isNaN(value.getTime()) ? null : value;
  }

  function payload(): Record<string, unknown> | null {
    const consultationAt = toInstant();
    if (!consultationAt) {
      setActionError('Please record the consultation date and time.');
      return null;
    }
    if (consultationAt.getTime() > Date.now() + 60_000) {
      setActionError('The consultation time cannot be in the future.');
      return null;
    }
    return {
      consultationAt: consultationAt.toISOString(),
      notes: form.notes.trim(),
      clinicalObservations: form.clinicalObservations.trim(),
      assessment: form.assessment.trim(),
      treatmentPlan: form.treatmentPlan.trim(),
      patientSummary: form.patientSummary.trim(),
      patientInstructions: form.patientInstructions.trim(),
    };
  }

  async function saveDraft() {
    if (saving) return;
    const body = payload();
    if (!body) return;
    setSaving(true);
    setActionError('');
    try {
      if (data?.record) {
        await apiRequest(`/appointments/${appointmentId}/consultation`, { method: 'PATCH', body: JSON.stringify(body) });
      } else {
        await apiRequest(`/appointments/${appointmentId}/consultation`, { method: 'POST', body: JSON.stringify(body) });
      }
      await load(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save the consultation record.');
    } finally {
      setSaving(false);
    }
  }

  async function finalize() {
    if (saving) return;
    const body = payload();
    if (!body) return;
    setSaving(true);
    setActionError('');
    try {
      // Saving pending edits and issuing the patient-visible summary in one call.
      await apiRequest(`/appointments/${appointmentId}/consultation`, {
        method: 'PATCH',
        body: JSON.stringify({ ...body, status: 'FINALIZED' }),
      });
      await load(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to finalize the consultation record.');
    } finally {
      setSaving(false);
    }
  }

  async function markCompleted() {
    if (saving) return;
    const confirmed = window.confirm(
      'Mark this consultation as completed? The appointment will be recorded as COMPLETED.',
    );
    if (!confirmed) return;
    setSaving(true);
    setActionError('');
    try {
      // Explicit doctor action — content stays untouched, only completion is set.
      await apiRequest(`/appointments/${appointmentId}/consultation`, {
        method: 'PATCH',
        body: JSON.stringify({ markCompleted: true }),
      });
      await load(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to mark the consultation completed.');
    } finally {
      setSaving(false);
    }
  }

  function update(field: keyof RecordForm, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  const record = data?.record ?? null;
  const history = data?.history ?? [];
  const showStaffReadView = Boolean(record) && isDoctor && !canUseForm;
  const showPatientView = Boolean(record) && isPatient;

  return (
    <section className="panel" style={{ marginBottom: 18 }}>
      <div className="panel-header">
        <div>
          <h2>Consultation History</h2>
          <p>
            {isDoctor
              ? 'Record the consultation, issue the patient summary and review previous records.'
              : 'Your consultation summaries and instructions from the doctor.'}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {record && record.completedAt && <span className="status-pill">Completed</span>}
          {record && !record.completedAt && (
            <span className={record.status === 'FINALIZED' ? 'status-pill' : 'status-pill warning'}>
              {record.status === 'FINALIZED' ? 'Issued' : 'Draft'}
            </span>
          )}
          <ClipboardList size={20} style={{ color: 'var(--teal)' }} />
        </div>
      </div>
      <div className="panel-body">
        {loadError && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{loadError}</div>}
        {actionError && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{actionError}</div>}

        {loading && !data && (
          <div className="empty-state"><Loader2 size={20} style={SPIN_STYLE} /> Loading consultation record…</div>
        )}

        {data && !isDoctor && !isPatient && (
          <div className="notice-card">
            <div className="notice-icon">i</div>
            <div>
              <strong>Private consultation record</strong>
              <p>Consultation records are only available to the patient and the assigned doctor.</p>
            </div>
          </div>
        )}

        {data && isPatient && !record && (
          <div className="notice-card">
            <div className="notice-icon">…</div>
            <div>
              <strong>No consultation summary yet</strong>
              <p>Your doctor has not issued a consultation summary for this appointment yet.</p>
            </div>
          </div>
        )}

        {/* Doctor: create / edit draft --------------------------------------- */}
        {data && canUseForm && (
          <div>
            <div className="cell-sub" style={{ marginBottom: 8 }}>
              {data.permissions.canCreate ? 'Record the consultation for this appointment.' : 'Editing the draft consultation record.'}
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Consultation date</label>
                <input type="date" value={form.date} onChange={(e) => update('date', e.target.value)} />
              </div>
              <div className="field">
                <label>Consultation time (Asia/Dhaka)</label>
                <input type="time" value={form.time} onChange={(e) => update('time', e.target.value)} />
              </div>
              <div className="field">
                <label>Assessment</label>
                <textarea value={form.assessment} maxLength={5000} onChange={(e) => update('assessment', e.target.value)} placeholder="Working assessment after the consultation" />
              </div>
              <div className="field">
                <label>Treatment plan</label>
                <textarea value={form.treatmentPlan} maxLength={5000} onChange={(e) => update('treatmentPlan', e.target.value)} placeholder="Plan agreed with the patient" />
              </div>
              <div className="field">
                <label>Clinical observations</label>
                <textarea value={form.clinicalObservations} maxLength={5000} onChange={(e) => update('clinicalObservations', e.target.value)} placeholder="Findings from the consultation" />
              </div>
              <div className="field">
                <label>Internal notes</label>
                <textarea value={form.notes} maxLength={5000} onChange={(e) => update('notes', e.target.value)} placeholder="Private doctor notes — never shown to the patient" />
              </div>
              <div className="field">
                <label>Patient summary (visible to the patient)</label>
                <textarea value={form.patientSummary} maxLength={2000} onChange={(e) => update('patientSummary', e.target.value)} placeholder="Doctor-approved summary of the visit" />
              </div>
              <div className="field">
                <label>Patient instructions (visible to the patient)</label>
                <textarea value={form.patientInstructions} maxLength={2000} onChange={(e) => update('patientInstructions', e.target.value)} placeholder="Instructions to follow after the visit" />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
              <button type="button" className="primary-button" onClick={() => void saveDraft()} disabled={saving}>
                {saving ? <Loader2 size={15} style={SPIN_STYLE} /> : <Check size={15} />}
                {saving ? 'Saving…' : data.record ? 'Save changes' : 'Save draft'}
              </button>
              {data.record && data.permissions.canFinalize && (
                <button type="button" className="secondary-button" onClick={() => void finalize()} disabled={saving}>
                  Finalize &amp; issue summary
                </button>
              )}
              <button type="button" className="secondary-button" onClick={() => { void load(); }} disabled={loading}>
                <RefreshCw size={15} /> Refresh
              </button>
            </div>
            <div className="cell-sub" style={{ marginTop: 8 }}>
              Private notes, observations, assessment and treatment plan are never shown to the patient.
              Only the patient summary and instructions are issued when you finalize.
            </div>
          </div>
        )}

        {/* Doctor: read-only finalized view + explicit completion ------------ */}
        {data && showStaffReadView && record && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <div>
                <div className="cell-sub">Consultation</div>
                <div style={{ fontWeight: 700 }}>{formatStamp(record.consultationAt)} (Asia/Dhaka)</div>
              </div>
              <span className={record.completedAt ? 'status-pill' : 'status-pill warning'}>
                {record.completedAt ? `Completed ${formatStamp(record.completedAt)}` : 'Not marked completed'}
              </span>
            </div>

            <PrivateSection label="Assessment" value={record.assessment ?? null} />
            <PrivateSection label="Treatment plan" value={record.treatmentPlan ?? null} />
            <PrivateSection label="Clinical observations" value={record.clinicalObservations ?? null} />
            <PrivateSection label="Internal notes" value={record.notes ?? null} />
            <PrivateSection label="Patient summary" value={record.patientSummary ?? null} />
            <PrivateSection label="Patient instructions" value={record.patientInstructions ?? null} />

            {data.permissions.canMarkCompleted && (
              <div style={{ marginTop: 16 }}>
                <button type="button" className="secondary-button" onClick={() => void markCompleted()} disabled={saving}>
                  {saving ? <Loader2 size={15} style={SPIN_STYLE} /> : <Check size={15} />} Mark consultation completed
                </button>
                <div className="cell-sub" style={{ marginTop: 8 }}>
                  An explicit action by you — the appointment is only recorded as COMPLETED when you confirm this.
                </div>
              </div>
            )}
          </div>
        )}

        {/* Patient: approved summary only ------------------------------------ */}
        {data && showPatientView && record && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <div>
                <div className="cell-sub">Consultation</div>
                <div style={{ fontWeight: 700 }}>{formatStamp(record.consultationAt)} (Asia/Dhaka)</div>
              </div>
              <span className={record.completedAt ? 'status-pill' : 'status-pill'}>
                {record.completedAt ? 'Completed' : 'Issued'}
              </span>
            </div>
            <PrivateSection label="Summary from your doctor" value={record.patientSummary ?? null} />
            <PrivateSection label="Instructions" value={record.patientInstructions ?? null} />
            {!record.patientSummary && !record.patientInstructions && (
              <div className="empty-state" style={{ padding: '18px 12px', marginTop: 14 }}>
                Your doctor issued this record without a written summary.
              </div>
            )}
          </div>
        )}

        {/* Consultation history ---------------------------------------------- */}
        <div style={{ marginTop: 24 }}>
          <div className="cell-sub" style={{ marginBottom: 8 }}>
            Previous consultation records{isDoctor ? ' you issued to this patient' : ''}
          </div>
          {history.length === 0 && (
            <div className="empty-state" style={{ padding: '18px 12px' }}>
              No previous consultation records for this patient yet.
            </div>
          )}
          {history.map((entry) => (
            <div key={entry.id} style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 12, marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                <div>
                  <strong>
                    {entry.appointment
                      ? `${entry.appointment.appointmentDate} · visit #${entry.appointment.serialNumber}`
                      : formatStamp(entry.consultationAt)}
                  </strong>
                  <div className="cell-sub">
                    Consulted {formatStamp(entry.consultationAt)} · {entry.completedAt ? 'completed' : 'issued'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span className={entry.status === 'FINALIZED' ? 'status-pill' : 'status-pill warning'}>{entry.status}</span>
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => setOpenHistoryId((prev) => (prev === entry.id ? null : entry.id))}
                  >
                    {openHistoryId === entry.id ? 'Hide' : 'View'}
                  </button>
                </div>
              </div>
              {openHistoryId === entry.id && (
                <div style={{ marginTop: 12 }}>
                  {data?.permissions.canViewPrivate ? (
                    <div>
                      <PrivateSection label="Assessment" value={entry.assessment ?? null} />
                      <PrivateSection label="Treatment plan" value={entry.treatmentPlan ?? null} />
                      <PrivateSection label="Clinical observations" value={entry.clinicalObservations ?? null} />
                      <PrivateSection label="Internal notes" value={entry.notes ?? null} />
                      <PrivateSection label="Patient summary" value={entry.patientSummary ?? null} />
                      <PrivateSection label="Patient instructions" value={entry.patientInstructions ?? null} />
                    </div>
                  ) : (
                    <div>
                      <PrivateSection label="Summary from your doctor" value={entry.patientSummary ?? null} />
                      <PrivateSection label="Instructions" value={entry.patientInstructions ?? null} />
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        <div style={{ marginTop: 16 }}>
          <button type="button" className="secondary-button" onClick={() => { void load(); }} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>
    </section>
  );
}
