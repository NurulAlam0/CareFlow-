"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest, ApiError, getAccessToken, restoreSession, type ApiErrorShape } from '@/lib/api';

const API_BASE = '/api/v1';

type IntakeRole = 'patient' | 'doctor' | 'admin' | 'receptionist';

type MedicalDocument = {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  category: string;
  createdAt: string;
};

type MedicalIntake = {
  id: string;
  appointmentId: string;
  patientId: string;
  chiefComplaint: string;
  symptoms: string;
  symptomDuration: string;
  symptomSeverity: string | null;
  currentMedications: string;
  allergies: string;
  medicalHistory: string;
  previousTreatment: string;
  additionalInformation: string;
  status: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewNotes: string | null;
  createdAt: string;
  updatedAt: string;
};

type IntakeResponse = { intake: MedicalIntake | null; documents: MedicalDocument[] };

type IntakeForm = {
  chiefComplaint: string;
  symptoms: string;
  symptomDuration: string;
  symptomSeverity: string;
  currentMedications: string;
  allergies: string;
  medicalHistory: string;
  previousTreatment: string;
  additionalInformation: string;
};

const SEVERITY_OPTIONS = [
  { value: '', label: 'Not specified' },
  { value: 'mild', label: 'Mild' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'severe', label: 'Severe' },
];

const CATEGORY_OPTIONS = [
  { value: 'medical-image', label: 'Medical image' },
  { value: 'blood-test', label: 'Blood test report' },
  { value: 'x-ray', label: 'X-ray' },
  { value: 'prescription', label: 'Prescription' },
  { value: 'other-report', label: 'Other report' },
];

const ACCEPTED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.pdf'];
const ACCEPTED_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'application/pdf']);
// Pre-check only. The server owns the real limits and its validation wins.
const CLIENT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const COMPLETED_STATUSES = new Set(['COMPLETED', 'CANCELLED', 'NO_SHOW']);
const SPIN_STYLE = { animation: 'hf-spin 0.8s linear infinite' } as const;

function emptyForm(): IntakeForm {
  return {
    chiefComplaint: '',
    symptoms: '',
    symptomDuration: '',
    symptomSeverity: '',
    currentMedications: '',
    allergies: '',
    medicalHistory: '',
    previousTreatment: '',
    additionalInformation: '',
  };
}

function formFromIntake(intake: MedicalIntake | null): IntakeForm {
  if (!intake) return emptyForm();
  return {
    chiefComplaint: intake.chiefComplaint ?? '',
    symptoms: intake.symptoms ?? '',
    symptomDuration: intake.symptomDuration ?? '',
    symptomSeverity: intake.symptomSeverity ?? '',
    currentMedications: intake.currentMedications ?? '',
    allergies: intake.allergies ?? '',
    medicalHistory: intake.medicalHistory ?? '',
    previousTreatment: intake.previousTreatment ?? '',
    additionalInformation: intake.additionalInformation ?? '',
  };
}

function validateForm(form: IntakeForm): Record<string, string> {
  const errors: Record<string, string> = {};
  const check = (
    field: keyof IntakeForm,
    value: string,
    requiredMessage: string | null,
    max: number,
    maxMessage: string,
  ) => {
    const trimmed = value.trim();
    if (!trimmed) {
      if (requiredMessage) errors[field] = requiredMessage;
      return;
    }
    if (trimmed.length > max) errors[field] = maxMessage;
  };

  check('chiefComplaint', form.chiefComplaint, 'Please describe your main health problem.', 1000, 'Keep this under 1,000 characters.');
  check('symptoms', form.symptoms, 'Please describe your symptoms.', 3000, 'Keep this under 3,000 characters.');
  check('symptomDuration', form.symptomDuration, 'Please specify how long symptoms have been present.', 200, 'Keep this under 200 characters.');
  check('currentMedications', form.currentMedications, null, 2000, 'Keep this under 2,000 characters.');
  check('allergies', form.allergies, null, 1000, 'Keep this under 1,000 characters.');
  check('medicalHistory', form.medicalHistory, null, 3000, 'Keep this under 3,000 characters.');
  check('previousTreatment', form.previousTreatment, null, 2000, 'Keep this under 2,000 characters.');
  check('additionalInformation', form.additionalInformation, null, 2000, 'Keep this under 2,000 characters.');
  return errors;
}

function buildSavePayload(appointmentId: string, form: IntakeForm): Record<string, unknown> {
  return {
    appointmentId,
    ...buildMedicalIntakeData(form),
  };
}

function buildMedicalIntakeData(form: IntakeForm): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    chiefComplaint: form.chiefComplaint.trim(),
    symptoms: form.symptoms.trim(),
    symptomDuration: form.symptomDuration.trim(),
    currentMedications: form.currentMedications.trim(),
    allergies: form.allergies.trim(),
    medicalHistory: form.medicalHistory.trim(),
    previousTreatment: form.previousTreatment.trim(),
    additionalInformation: form.additionalInformation.trim(),
  };
  if (form.symptomSeverity) payload.symptomSeverity = form.symptomSeverity;
  return payload;
}

function fieldErrorsFrom(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || !error.fieldErrors) return {};
  const mapped: Record<string, string> = {};
  for (const [field, messages] of Object.entries(error.fieldErrors)) {
    const first = Array.isArray(messages) ? messages[0] : undefined;
    if (first) mapped[field] = first;
  }
  return mapped;
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function httpStatusMessage(status: number): string {
  switch (status) {
    case 400:
      return 'The request was invalid. Please review your entries and try again.';
    case 401:
      return 'Your session has expired. Please sign in again.';
    case 403:
      return 'You do not have permission to access this medical information.';
    case 404:
      return 'This medical information could not be found.';
    case 409:
      return 'This medical information can no longer be changed. Refresh to see the current status.';
    case 413:
      return 'This file is too large to upload.';
    case 415:
      return 'This file type is not supported. Use JPG, JPEG, PNG or PDF.';
    case 422:
      return 'The server rejected this information. Correct it and try again.';
    case 429:
      return 'Too many requests. Please wait a moment and try again.';
    default:
      return status >= 500
        ? 'The server is unavailable right now. Please try again.'
        : 'The request failed. Please try again.';
  }
}

async function describeResponseError(response: Response): Promise<string> {
  const payload = await response.json().catch(() => null) as ApiErrorShape | null;
  return payload?.error?.message || httpStatusMessage(response.status);
}

async function authenticatedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const send = () => {
    const headers = new Headers(init.headers);
    const token = getAccessToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return fetch(`${API_BASE}${path}`, { ...init, headers, credentials: 'include' });
  };

  let response = await send();
  if (response.status === 401) {
    const refreshed = await restoreSession();
    if (!refreshed) {
      throw new ApiError(httpStatusMessage(401), 'UNAUTHORIZED', 401);
    }
    response = await send();
  }
  return response;
}

async function fetchDocumentBlob(documentId: string): Promise<Blob> {
  const response = await authenticatedFetch(`/medical-intake/documents/${documentId}`);
  if (!response.ok) {
    throw new ApiError(await describeResponseError(response), 'DOCUMENT_READ_FAILED', response.status);
  }
  return response.blob();
}

function saveBlobAsDownload(url: string, fileName: string): void {
  const anchor = globalThis.document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  globalThis.document.body.appendChild(anchor);
  anchor.click();
  globalThis.document.body.removeChild(anchor);
}

function uploadDocument(path: string, formData: FormData, onProgress: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const send = (attempt: number) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}${path}`);
      xhr.withCredentials = true;
      const token = getAccessToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        }
      });

      xhr.addEventListener('load', () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(100);
          resolve();
          return;
        }

        let payload: ApiErrorShape | null = null;
        try {
          payload = JSON.parse(xhr.responseText) as ApiErrorShape;
        } catch {
          payload = null;
        }

        if (xhr.status === 401 && attempt === 0) {
          void restoreSession().then((refreshed) => {
            if (refreshed) {
              onProgress(0);
              send(attempt + 1);
              return;
            }
            reject(new ApiError(payload?.error?.message || httpStatusMessage(401), 'UNAUTHORIZED', 401));
          });
          return;
        }

        reject(new ApiError(
          payload?.error?.message || httpStatusMessage(xhr.status),
          payload?.error?.code || 'UPLOAD_FAILED',
          xhr.status,
          payload?.error?.fieldErrors ?? null,
        ));
      });

      xhr.addEventListener('error', () => {
        reject(new ApiError('The upload failed. Check your connection and try again.', 'NETWORK_ERROR', 0));
      });
      xhr.addEventListener('abort', () => {
        reject(new ApiError('The upload was cancelled.', 'UPLOAD_ABORTED', 0));
      });

      xhr.send(formData);
    };

    send(0);
  });
}

function statusLabelFor(intake: MedicalIntake | null): string {
  if (!intake) return 'Not started';
  if (intake.status === 'draft') return 'Draft';
  if (intake.status === 'submitted') return 'Submitted';
  if (intake.status === 'reviewed') return 'Reviewed';
  return intake.status;
}

function statusClassFor(intake: MedicalIntake | null): string {
  if (!intake || intake.status === 'draft') return 'status-pill warning';
  return 'status-pill';
}

function severityLabel(value: string | null): string {
  if (!value) return 'Not specified';
  const match = SEVERITY_OPTIONS.find((option) => option.value === value);
  return match ? match.label : value;
}

function categoryLabel(value: string): string {
  const match = CATEGORY_OPTIONS.find((option) => option.value === value);
  return match ? match.label : value;
}

function dateLabel(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}

function dateTimeLabel(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ReadValue({ value }: { value: string | null | undefined }) {
  const text = (value ?? '').trim();
  return (
    <span style={{ whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.6, color: '#425665' }}>
      {text ? value : '—'}
    </span>
  );
}

type TextFieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  error?: string;
  disabled?: boolean;
};

function EditableTextArea({ id, label, value, onChange, placeholder, rows = 3, maxLength, error, disabled }: TextFieldProps) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        rows={rows}
        maxLength={maxLength}
        className="text-input"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? <span className="field-error" role="alert">{error}</span> : null}
    </div>
  );
}

function EditableInput({ id, label, value, onChange, placeholder, maxLength, error, disabled }: TextFieldProps) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        className="text-input"
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? <span className="field-error" role="alert">{error}</span> : null}
    </div>
  );
}

/**
 * Medical intake workspace for Patient and Doctor roles: symptoms, medical
 * history, medicines and allergies, secure document upload/download and the
 * doctor review action. Draft saves require an explicit local preview
 * confirmation; documents are only read through the private download route.
 */
export function MedicalIntakePanel({
  appointmentId,
  role,
  appointmentStatus,
  onIntakeStatusChange,
}: {
  appointmentId: string;
  role: IntakeRole;
  appointmentStatus: string;
  /** Reports intake status changes upward so the workspace banner can react. */
  onIntakeStatusChange?: (status: 'draft' | 'submitted' | 'reviewed' | null) => void;
}) {
  const [intake, setIntake] = useState<MedicalIntake | null>(null);
  const [documents, setDocuments] = useState<MedicalDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ message: string; status: number } | null>(null);

  const [form, setForm] = useState<IntakeForm>(emptyForm);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [draftPreviewOpen, setDraftPreviewOpen] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [uploadCategory, setUploadCategory] = useState('other-report');
  const [uploadStatus, setUploadStatus] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [documentError, setDocumentError] = useState('');
  const [documentNotice, setDocumentNotice] = useState('');
  const [removingId, setRemovingId] = useState('');

  const [preview, setPreview] = useState<{ document: MedicalDocument; url: string } | null>(null);

  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewSaving, setReviewSaving] = useState(false);

  const requestIdRef = useRef(0);
  const dirtyRef = useRef(false);
  const previewUrlRef = useRef<string | null>(null);

  const load = useCallback(async (silent = false) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const result = await apiRequest<IntakeResponse>(`/medical-intake/${appointmentId}`);
      if (requestId !== requestIdRef.current) return;
      const nextIntake = result.intake ?? null;
      setIntake(nextIntake);
      setDocuments(result.documents ?? []);
      onIntakeStatusChange?.(
        nextIntake?.status === 'draft' || nextIntake?.status === 'submitted' || nextIntake?.status === 'reviewed'
          ? nextIntake.status
          : null,
      );
      // A silent refresh must never wipe edits the user is still typing.
      if (!silent || !dirtyRef.current) {
        setForm(formFromIntake(nextIntake));
        setFieldErrors({});
      }
      setReviewNotes(nextIntake?.reviewNotes ?? '');
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setLoadError({
        message: messageOf(err, 'Unable to load medical information for this appointment.'),
        status: err instanceof ApiError ? err.status : 0,
      });
    } finally {
      if (requestId === requestIdRef.current && !silent) setLoading(false);
    }
  }, [appointmentId, onIntakeStatusChange]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }, []);

  const isPatient = role === 'patient';
  const isDoctor = role === 'doctor';
  const consultationClosed = COMPLETED_STATUSES.has(appointmentStatus.toUpperCase());
  const canEdit = isPatient && !consultationClosed && (!intake || intake.status === 'draft');
  const canUpload = isPatient && !consultationClosed && !!intake;
  const canReview = isDoctor && intake?.status === 'submitted';

  function updateField<K extends keyof IntakeForm>(key: K, value: string) {
    dirtyRef.current = true;
    setActionNotice('');
    setForm((previous) => ({ ...previous, [key]: value }));
    setFieldErrors((previous) => (previous[key] ? { ...previous, [key]: '' } : previous));
  }

  async function persistDraft(): Promise<boolean> {
    const errors = validateForm(form);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setActionError('Please correct the highlighted fields before saving.');
      return false;
    }

    setActionError('');
    setSaving(true);
    try {
      await apiRequest<{ intake: MedicalIntake; created: boolean }>('/medical-intake', {
        method: 'POST',
        body: JSON.stringify(buildSavePayload(appointmentId, form)),
      });
      dirtyRef.current = false;
      await load(true);
      return true;
    } catch (err) {
      setFieldErrors((previous) => ({ ...previous, ...fieldErrorsFrom(err) }));
      setActionError(messageOf(err, 'Unable to save your medical information.'));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveDraft() {
    setActionNotice('');
    const errors = validateForm(form);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setActionError('Please correct the highlighted fields before saving.');
      return;
    }
    setActionError('');
    setDraftPreviewOpen(true);
  }

  async function handleConfirmSaveDraft() {
    setSaving(true);
    setActionError('');
    try {
      const result = await apiRequest<{ toolData?: { medicalIntakeSave?: { error?: string } } }>('/agents/patient-ai', {
        method: 'POST',
        body: JSON.stringify({
          message: 'Save the confirmed medical information draft in CareFlow.',
          page: 'appointment-detail',
          appointmentId,
          confirmMedicalIntake: true,
          medicalIntakeData: buildMedicalIntakeData(form),
        }),
      });
      const saveResult = result.toolData?.medicalIntakeSave;
      if (saveResult?.error || !saveResult) {
        throw new Error(saveResult?.error ?? 'The draft was not saved. Please try again.');
      }
      dirtyRef.current = false;
      setDraftPreviewOpen(false);
      await load(true);
      setActionNotice('Draft saved securely in CareFlow.');
    } catch (err) {
      setActionError(messageOf(err, 'Unable to save your medical information.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmitIntake() {
    setActionNotice('');
    const saved = await persistDraft();
    if (!saved) return;

    setSaving(true);
    setActionError('');
    try {
      await apiRequest<{ intake: MedicalIntake }>(`/medical-intake/${appointmentId}/submit`, { method: 'POST' });
      dirtyRef.current = false;
      await load(true);
      setActionNotice('Your medical information was submitted to the doctor.');
    } catch (err) {
      setActionError(messageOf(err, 'Unable to submit your medical information.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleReviewIntake() {
    setActionError('');
    setReviewSaving(true);
    try {
      await apiRequest<{ intake: MedicalIntake }>(`/medical-intake/${appointmentId}/review`, {
        method: 'POST',
        body: JSON.stringify({ status: 'reviewed', reviewNotes: reviewNotes.trim() }),
      });
      await load(true);
      setActionNotice('Marked as reviewed.');
    } catch (err) {
      setActionError(messageOf(err, 'Unable to record the review.'));
    } finally {
      setReviewSaving(false);
    }
  }

  async function handleFilesSelected(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const selected = Array.from(input.files ?? []);
    input.value = '';
    if (selected.length === 0) return;

    const accepted: File[] = [];
    const problems: string[] = [];
    for (const file of selected) {
      const extension = `.${(file.name.split('.').pop() ?? '').toLowerCase()}`;
      if (!ACCEPTED_EXTENSIONS.includes(extension) || !ACCEPTED_MIME_TYPES.has(file.type.toLowerCase())) {
        problems.push(`${file.name}: only JPG, JPEG, PNG and PDF files are accepted.`);
        continue;
      }
      if (file.size > CLIENT_MAX_UPLOAD_BYTES) {
        problems.push(`${file.name}: larger than the 10 MB limit.`);
        continue;
      }
      accepted.push(file);
    }

    setDocumentError('');
    setDocumentNotice('');
    if (accepted.length === 0) {
      setDocumentError(problems.join(' '));
      return;
    }

    setUploading(true);
    setUploadProgress(0);
    let failure = '';
    try {
      for (let index = 0; index < accepted.length; index += 1) {
        const file = accepted[index];
        setUploadStatus(`Uploading ${index + 1} of ${accepted.length} · ${file.name}`);
        setUploadProgress(0);

        const formData = new FormData();
        formData.append('file', file);
        formData.append('category', uploadCategory);
        await uploadDocument(`/medical-intake/${appointmentId}/documents`, formData, setUploadProgress);
      }
      setDocumentNotice(`${accepted.length} document${accepted.length > 1 ? 's' : ''} uploaded.`);
    } catch (err) {
      failure = messageOf(err, 'The upload failed. Please try again.');
    } finally {
      setUploading(false);
      setUploadStatus('');
      setUploadProgress(0);
    }

    const problemsMessage = problems.length > 0 ? `${problems.join(' ')}${failure ? ' ' : ''}` : '';
    setDocumentError(problemsMessage + failure);
    await load(true);
  }

  async function handleDownload(document: MedicalDocument) {
    setDocumentError('');
    setDocumentNotice('');
    try {
      const blob = await fetchDocumentBlob(document.id);
      const url = URL.createObjectURL(blob);
      try {
        saveBlobAsDownload(url, document.originalName);
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      setDocumentError(messageOf(err, 'Unable to download this document.'));
    }
  }

  function closePreview() {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreview(null);
  }

  async function handlePreview(document: MedicalDocument) {
    setDocumentError('');
    setDocumentNotice('');
    setPreview({ document, url: '' });
    try {
      const blob = await fetchDocumentBlob(document.id);
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      setPreview({ document, url });
    } catch (err) {
      setPreview(null);
      setDocumentError(messageOf(err, 'Unable to open a preview for this document.'));
    }
  }

  async function handleRemove(document: MedicalDocument) {
    const confirmed = globalThis.confirm(`Remove "${document.originalName}"? This cannot be undone.`);
    if (!confirmed) return;

    setDocumentError('');
    setDocumentNotice('');
    setRemovingId(document.id);
    try {
      const response = await authenticatedFetch(`/medical-intake/documents/${document.id}`, { method: 'DELETE' });
      if (!response.ok) {
        throw new ApiError(await describeResponseError(response), 'DOCUMENT_REMOVE_FAILED', response.status);
      }
      await load(true);
    } catch (err) {
      setDocumentError(messageOf(err, 'Unable to remove this document.'));
    } finally {
      setRemovingId('');
    }
  }

  const heading = (
    <div className="section-heading" style={{ marginTop: 0 }}>
      <div>
        <h2>Medical information</h2>
        <p>
          {isPatient
            ? 'Your symptoms, history, medicines and documents — shared only with the assigned doctor.'
            : 'Submitted symptoms, history, medicines and reports for this appointment.'}
        </p>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className={statusClassFor(intake)}>{statusLabelFor(intake)}</span>
        <button className="secondary-button" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} /> Refresh
        </button>
      </div>
    </div>
  );

  if (loadError) {
    const restricted = loadError.status === 401 || loadError.status === 403 || loadError.status === 404;
    return (
      <>
        {heading}
        <section className="panel" style={{ marginBottom: 18 }}>
          <div className="panel-body">
            {restricted ? (
              <div className="notice-card">
                <div className="notice-icon"><AlertCircle size={18} /></div>
                <div>
                  <strong>Medical information is not available</strong>
                  <p>{loadError.message}</p>
                </div>
              </div>
            ) : (
              <div className="form-error" role="alert">{loadError.message}</div>
            )}
            <div style={{ marginTop: 14 }}>
              <button className="secondary-button" onClick={() => void load()} disabled={loading}>
                <RefreshCw size={15} /> Try again
              </button>
            </div>
          </div>
        </section>
      </>
    );
  }

  if (loading && !intake && !loadError) {
    return (
      <>
        {heading}
        <section className="panel" style={{ marginBottom: 18 }}>
          <div className="panel-body">
            <div className="empty-state">
              <Loader2 size={20} style={SPIN_STYLE} />
              Loading medical information…
            </div>
          </div>
        </section>
      </>
    );
  }

  const showEmptyState = !intake && !canEdit;

  return (
    <>
      {heading}

      {showEmptyState && (
        <section className="panel" style={{ marginBottom: 18 }}>
          <div className="panel-body">
            <div className="empty-state">
              <FileText size={22} style={{ marginBottom: 8 }} />
              <strong>No medical information yet</strong>
              {isDoctor
                ? 'The patient has not saved any medical information for this appointment.'
                : 'Start filling in your symptoms below, then save a draft or submit it to the doctor.'}
            </div>
          </div>
        </section>
      )}

      {(canEdit || intake) && (
        <>
          <section className="panel" style={{ marginBottom: 18 }}>
            <div className="panel-header">
              <div>
                <h2>Symptoms</h2>
                <p>Main health problem, detailed symptoms, duration and severity.</p>
              </div>
              {canEdit ? <span className="status-pill warning">Editable</span> : <span className="status-pill inactive">Read only</span>}
            </div>
            <div className="panel-body">
              <div className="form-grid">
                {canEdit ? (
                  <>
                    <EditableTextArea
                      id="intake-chiefComplaint"
                      label="Main health problem"
                      value={form.chiefComplaint}
                      onChange={(value) => updateField('chiefComplaint', value)}
                      placeholder="e.g. Fever, headache, stomach pain"
                      rows={3}
                      maxLength={1000}
                      error={fieldErrors.chiefComplaint}
                      disabled={saving}
                    />
                    <EditableTextArea
                      id="intake-symptoms"
                      label="Detailed symptoms"
                      value={form.symptoms}
                      onChange={(value) => updateField('symptoms', value)}
                      placeholder="Describe all symptoms, when they started and what makes them better or worse"
                      rows={4}
                      maxLength={3000}
                      error={fieldErrors.symptoms}
                      disabled={saving}
                    />
                    <EditableInput
                      id="intake-symptomDuration"
                      label="How long have symptoms been present?"
                      value={form.symptomDuration}
                      onChange={(value) => updateField('symptomDuration', value)}
                      placeholder="e.g. 3 days, 2 weeks"
                      maxLength={200}
                      error={fieldErrors.symptomDuration}
                      disabled={saving}
                    />
                    <div className="field">
                      <label htmlFor="intake-symptomSeverity">Symptom severity</label>
                      <select
                        id="intake-symptomSeverity"
                        className="text-input"
                        value={form.symptomSeverity}
                        disabled={saving}
                        onChange={(event) => updateField('symptomSeverity', event.target.value)}
                      >
                        {SEVERITY_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </select>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="field"><label>Main health problem</label><ReadValue value={intake?.chiefComplaint} /></div>
                    <div className="field"><label>Symptoms</label><ReadValue value={intake?.symptoms} /></div>
                    <div className="field"><label>Duration</label><ReadValue value={intake?.symptomDuration} /></div>
                    <div className="field"><label>Severity</label><ReadValue value={severityLabel(intake?.symptomSeverity ?? null)} /></div>
                  </>
                )}
              </div>
            </div>
          </section>

          <section className="panel" style={{ marginBottom: 18 }}>
            <div className="panel-header">
              <div>
                <h2>Medical history</h2>
                <p>Past conditions, previous treatment and anything else the doctor should know.</p>
              </div>
              {canEdit ? <span className="status-pill warning">Editable</span> : <span className="status-pill inactive">Read only</span>}
            </div>
            <div className="panel-body">
              <div className="form-grid">
                {canEdit ? (
                  <>
                    <EditableTextArea
                      id="intake-medicalHistory"
                      label="Relevant medical history"
                      value={form.medicalHistory}
                      onChange={(value) => updateField('medicalHistory', value)}
                      placeholder="Past illnesses, surgeries, chronic conditions"
                      rows={4}
                      maxLength={3000}
                      error={fieldErrors.medicalHistory}
                      disabled={saving}
                    />
                    <EditableTextArea
                      id="intake-previousTreatment"
                      label="Previous treatment or diagnosis"
                      value={form.previousTreatment}
                      onChange={(value) => updateField('previousTreatment', value)}
                      placeholder="Any prior treatment or diagnosis for this issue"
                      rows={3}
                      maxLength={2000}
                      error={fieldErrors.previousTreatment}
                      disabled={saving}
                    />
                    <EditableTextArea
                      id="intake-additionalInformation"
                      label="Additional notes for the doctor"
                      value={form.additionalInformation}
                      onChange={(value) => updateField('additionalInformation', value)}
                      placeholder="Anything else the doctor should know"
                      rows={3}
                      maxLength={2000}
                      error={fieldErrors.additionalInformation}
                      disabled={saving}
                    />
                  </>
                ) : (
                  <>
                    <div className="field"><label>Medical history</label><ReadValue value={intake?.medicalHistory} /></div>
                    <div className="field"><label>Previous treatment</label><ReadValue value={intake?.previousTreatment} /></div>
                    <div className="field"><label>Additional notes</label><ReadValue value={intake?.additionalInformation} /></div>
                  </>
                )}
              </div>
            </div>
          </section>

          <section className="panel" style={{ marginBottom: 18 }}>
            <div className="panel-header">
              <div>
                <h2>Medicines &amp; allergies</h2>
                <p>Current medicines, supplements and known allergies.</p>
              </div>
              {canEdit ? <span className="status-pill warning">Editable</span> : <span className="status-pill inactive">Read only</span>}
            </div>
            <div className="panel-body">
              <div className="form-grid">
                {canEdit ? (
                  <>
                    <EditableTextArea
                      id="intake-currentMedications"
                      label="Current medicines"
                      value={form.currentMedications}
                      onChange={(value) => updateField('currentMedications', value)}
                      placeholder="List all medicines and supplements you currently take"
                      rows={3}
                      maxLength={2000}
                      error={fieldErrors.currentMedications}
                      disabled={saving}
                    />
                    <EditableTextArea
                      id="intake-allergies"
                      label="Known allergies"
                      value={form.allergies}
                      onChange={(value) => updateField('allergies', value)}
                      placeholder="Medicines, food or other allergies"
                      rows={3}
                      maxLength={1000}
                      error={fieldErrors.allergies}
                      disabled={saving}
                    />
                  </>
                ) : (
                  <>
                    <div className="field"><label>Current medicines</label><ReadValue value={intake?.currentMedications} /></div>
                    <div className="field"><label>Allergies</label><ReadValue value={intake?.allergies} /></div>
                  </>
                )}
              </div>
            </div>
          </section>

          {canEdit && (
            <div style={{ marginBottom: 18 }}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <button className="primary-button" onClick={() => void handleSaveDraft()} disabled={saving}>
                  {saving ? 'Saving…' : 'Save Draft'}
                </button>
                <button className="secondary-button" onClick={() => void handleSubmitIntake()} disabled={saving}>
                  {saving ? 'Working…' : 'Submit to Doctor'}
                </button>
                <span className="cell-sub" style={{ marginTop: 0 }}>
                  {consultationClosed
                    ? 'This consultation is closed, so medical information can no longer be changed.'
                    : 'Save a draft at any time. Submitting shares the information with the assigned doctor.'}
                </span>
              </div>
              {actionError && (
                <div className="form-error" role="alert" style={{ marginTop: 12, marginBottom: 0 }}>{actionError}</div>
              )}
              {actionNotice && (
                <div className="form-success" role="status" style={{ marginTop: 12, marginBottom: 0 }}>{actionNotice}</div>
              )}
            </div>
          )}

          {!canEdit && consultationClosed && (
            <div className="notice-card" style={{ marginBottom: 18 }}>
              <div className="notice-icon"><AlertCircle size={18} /></div>
              <div>
                <strong>Consultation closed</strong>
                <p>Medical information and documents can no longer be changed for this appointment.</p>
              </div>
            </div>
          )}
        </>
      )}

      <section className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-header">
          <div>
            <h2>Documents</h2>
            <p>Securely upload medical images, blood tests, X-rays and prescriptions.</p>
          </div>
          <span className="status-pill">{documents.length} uploaded</span>
        </div>
        <div className="panel-body">
          {documentError && (
            <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{documentError}</div>
          )}
          {documentNotice && (
            <div className="form-success" role="status" style={{ marginBottom: 14 }}>{documentNotice}</div>
          )}

          {canUpload && (
            <div style={{ border: '1px solid var(--border)', background: '#fbfcfd', borderRadius: 12, padding: 16, marginBottom: 16 }}>
              <div className="cell-sub" style={{ marginBottom: 10 }}>Upload documents</div>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="intake-document-category">Document type</label>
                  <select
                    id="intake-document-category"
                    className="text-input"
                    value={uploadCategory}
                    disabled={uploading}
                    onChange={(event) => setUploadCategory(event.target.value)}
                  >
                    {CATEGORY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="intake-document-files">Files</label>
                  <input
                    id="intake-document-files"
                    type="file"
                    multiple
                    accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                    disabled={uploading}
                    onChange={(event) => void handleFilesSelected(event)}
                  />
                  <span className="cell-sub">
                    JPG, JPEG, PNG or PDF. You can select several files at once — the server validates type, size and the number of documents allowed.
                  </span>
                </div>
              </div>

              {uploading && (
                <div style={{ marginTop: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginBottom: 6 }}>
                    <span className="cell-sub" style={{ marginTop: 0 }}>{uploadStatus || 'Uploading…'}</span>
                    <span className="cell-sub" style={{ marginTop: 0 }}>{uploadProgress}%</span>
                  </div>
                  <div style={{ background: '#e2e8f0', height: 8, borderRadius: 4, overflow: 'hidden' }}>
                    <div
                      style={{
                        background: 'var(--teal)',
                        height: '100%',
                        borderRadius: 4,
                        width: `${uploadProgress}%`,
                        transition: 'width .2s ease',
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {isPatient && !intake && !consultationClosed && (
            <div className="notice-card" style={{ marginBottom: 16 }}>
              <div className="notice-icon"><Upload size={18} /></div>
              <div>
                <strong>Save your medical information first</strong>
                <p>Documents can be uploaded once your symptoms and history are saved for this appointment.</p>
              </div>
            </div>
          )}

          {documents.length === 0 ? (
            <div className="empty-state">
              <FileText size={22} style={{ marginBottom: 8 }} />
              <strong>No documents uploaded</strong>
              {isPatient ? 'Upload JPG, JPEG, PNG or PDF files to share reports with your doctor.' : 'The patient has not uploaded any documents for this appointment.'}
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>File</th>
                    <th>Type</th>
                    <th>Category</th>
                    <th>Size</th>
                    <th>Uploaded</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.map((document) => (
                    <tr key={document.id}>
                      <td><span className="cell-title">{document.originalName}</span></td>
                      <td><span className="cell-sub" style={{ marginTop: 0 }}>{document.mimeType}</span></td>
                      <td><span className="cell-sub" style={{ marginTop: 0 }}>{categoryLabel(document.category)}</span></td>
                      <td><span className="cell-sub" style={{ marginTop: 0 }}>{sizeLabel(document.size)}</span></td>
                      <td><span className="cell-sub" style={{ marginTop: 0 }}>{dateLabel(document.createdAt)}</span></td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            className="secondary-button"
                            style={{ padding: '8px 10px' }}
                            onClick={() => void handlePreview(document)}
                            disabled={uploading}
                          >
                            <Eye size={14} /> Preview
                          </button>
                          <button
                            className="secondary-button"
                            style={{ padding: '8px 10px' }}
                            onClick={() => void handleDownload(document)}
                            disabled={uploading}
                          >
                            <Download size={14} /> Download
                          </button>
                          {isPatient && (
                            <button
                              className="danger-button"
                              style={{ padding: '8px 10px' }}
                              onClick={() => void handleRemove(document)}
                              disabled={removingId === document.id || uploading}
                            >
                              <Trash2 size={14} /> {removingId === document.id ? 'Removing…' : 'Remove'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <section className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-header">
          <div>
            <h2>Review status</h2>
            <p>Submission and review timeline for this appointment.</p>
          </div>
          <span className={statusClassFor(intake)}>{statusLabelFor(intake)}</span>
        </div>
        <div className="panel-body">
          {!intake ? (
            <div className="empty-state">
              <CheckCircle2 size={22} style={{ marginBottom: 8 }} />
              <strong>Nothing submitted yet</strong>
              {isPatient
                ? 'Save your medical information and submit it to start the review.'
                : 'The patient has not submitted medical information for this appointment yet.'}
            </div>
          ) : (
            <>
              <div className="form-grid">
                <div className="field"><label>Status</label><span>{statusLabelFor(intake)}</span></div>
                <div className="field"><label>Last saved</label><span>{dateTimeLabel(intake.updatedAt)}</span></div>
                <div className="field"><label>Submitted</label><span>{dateTimeLabel(intake.submittedAt)}</span></div>
                <div className="field"><label>Reviewed</label><span>{dateTimeLabel(intake.reviewedAt)}</span></div>
              </div>

              {isPatient && intake.status === 'draft' && (
                <div className="notice-card" style={{ marginTop: 6 }}>
                  <div className="notice-icon"><AlertCircle size={18} /></div>
                  <div>
                    <strong>Draft — not shared yet</strong>
                    <p>Submit your information when you are ready so the assigned doctor can review it.</p>
                  </div>
                </div>
              )}

              {isPatient && intake.status === 'submitted' && (
                <div className="notice-card" style={{ marginTop: 6 }}>
                  <div className="notice-icon"><CheckCircle2 size={18} /></div>
                  <div>
                    <strong>Submitted — waiting for doctor review</strong>
                    <p>Sent on {dateTimeLabel(intake.submittedAt)}. It is now shared with the doctor and can no longer be edited.</p>
                  </div>
                </div>
              )}

              {isPatient && intake.status === 'reviewed' && (
                <div className="notice-card" style={{ marginTop: 6 }}>
                  <div className="notice-icon"><CheckCircle2 size={18} /></div>
                  <div>
                    <strong>Reviewed by the care team</strong>
                    <p>Reviewed on {dateTimeLabel(intake.reviewedAt)}.</p>
                  </div>
                </div>
              )}

              {isDoctor && intake.status === 'draft' && (
                <div className="notice-card" style={{ marginTop: 6 }}>
                  <div className="notice-icon"><AlertCircle size={18} /></div>
                  <div>
                    <strong>Not submitted yet</strong>
                    <p>This information is still a draft. It can be reviewed once the patient submits it.</p>
                  </div>
                </div>
              )}

              {canReview && (
                <div style={{ marginTop: 16, border: '1px solid var(--border)', borderRadius: 12, padding: 16, background: '#fbfcfd' }}>
                  <div className="cell-sub" style={{ marginBottom: 8 }}>Doctor review notes</div>
                  <div className="field" style={{ marginBottom: 10 }}>
                    <label htmlFor="intake-reviewNotes">Notes for the patient record</label>
                    <textarea
                      id="intake-reviewNotes"
                      rows={3}
                      maxLength={2000}
                      className="text-input"
                      value={reviewNotes}
                      placeholder="Optional notes recorded with the review"
                      onChange={(event) => { setReviewNotes(event.target.value); setActionError(''); }}
                    />
                  </div>
                  {actionError && (
                    <div className="form-error" role="alert">{actionError}</div>
                  )}
                  <button className="primary-button" onClick={() => void handleReviewIntake()} disabled={reviewSaving}>
                    {reviewSaving ? 'Saving…' : 'Mark as Reviewed'}
                  </button>
                </div>
              )}

              {isDoctor && intake.status === 'reviewed' && (
                <div style={{ marginTop: 16, border: '1px solid var(--border)', borderRadius: 12, padding: 16, background: '#f4faf7' }}>
                  <div className="cell-sub" style={{ marginBottom: 6 }}>Review notes</div>
                  <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, color: '#425665' }}>
                    {intake.reviewNotes?.trim() ? intake.reviewNotes : 'No notes recorded.'}
                  </div>
                </div>
              )}

              {isDoctor && intake.status === 'reviewed' && actionNotice && (
                <div className="form-success" role="status" style={{ marginTop: 14 }}>{actionNotice}</div>
              )}
            </>
          )}
        </div>
      </section>

      {draftPreviewOpen && (
        <div className="modal-backdrop" role="presentation">
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="intake-draft-preview-title">
            <div className="modal-title">
              <button
                onClick={() => setDraftPreviewOpen(false)}
                aria-label="Close draft preview"
                style={{ float: 'right', border: 0, background: 'transparent', color: '#758391', cursor: 'pointer' }}
                disabled={saving}
              >
                ×
              </button>
              <h2 id="intake-draft-preview-title">Review medical information draft</h2>
              <p>Confirm to save this draft to your CareFlow medical record.</p>
            </div>
            <div className="modal-content">
              <div className="notice-card" style={{ marginBottom: 16 }}>
                <div className="notice-icon"><ShieldCheck size={18} /></div>
                <div>
                  <strong>Private CareFlow save</strong>
                  <p>This draft is sent only to CareFlow. It is not sent to an external AI provider.</p>
                </div>
              </div>
              <div className="field"><label>Main health problem</label><ReadValue value={form.chiefComplaint} /></div>
              <div className="field"><label>Symptoms</label><ReadValue value={form.symptoms} /></div>
              <div className="field"><label>Duration</label><ReadValue value={form.symptomDuration} /></div>
              <div className="field"><label>Current medicines</label><ReadValue value={form.currentMedications} /></div>
              <div className="field"><label>Allergies</label><ReadValue value={form.allergies} /></div>
              <div className="field"><label>Medical history</label><ReadValue value={form.medicalHistory} /></div>
              <div className="field"><label>Previous treatment</label><ReadValue value={form.previousTreatment} /></div>
              <div className="field"><label>Additional information</label><ReadValue value={form.additionalInformation} /></div>
            </div>
            <div className="modal-footer">
              <button className="secondary-button" onClick={() => setDraftPreviewOpen(false)} disabled={saving}>Keep Editing</button>
              <button className="primary-button" onClick={() => void handleConfirmSaveDraft()} disabled={saving}>
                {saving ? 'Saving…' : 'Confirm and Save Draft'}
              </button>
            </div>
          </section>
        </div>
      )}

      {preview && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => { if (event.target === event.currentTarget) closePreview(); }}
        >
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="intake-preview-title">
            <div className="modal-title">
              <button
                onClick={closePreview}
                aria-label="Close preview"
                style={{ float: 'right', border: 0, background: 'transparent', color: '#758391', cursor: 'pointer' }}
              >
                ×
              </button>
              <h2 id="intake-preview-title">{preview.document.originalName}</h2>
              <p>{preview.document.mimeType} · {sizeLabel(preview.document.size)} · uploaded {dateLabel(preview.document.createdAt)}</p>
            </div>
            <div className="modal-content">
              {!preview.url ? (
                <div className="empty-state">
                  <Loader2 size={20} style={SPIN_STYLE} />
                  Loading secure preview…
                </div>
              ) : preview.document.mimeType.startsWith('image/') ? (
                <img
                  src={preview.url}
                  alt={preview.document.originalName}
                  style={{ width: '100%', maxHeight: '60vh', objectFit: 'contain', border: '1px solid var(--border)', borderRadius: 10 }}
                />
              ) : preview.document.mimeType === 'application/pdf' ? (
                <iframe
                  src={preview.url}
                  title={preview.document.originalName}
                  style={{ width: '100%', height: '60vh', border: '1px solid var(--border)', borderRadius: 10 }}
                />
              ) : (
                <p className="cell-sub">Preview is not available for this file type. Download it instead.</p>
              )}
            </div>
            <div className="modal-footer">
              <button className="secondary-button" onClick={closePreview}>Close</button>
              <button
                className="primary-button"
                disabled={!preview.url}
                onClick={() => { if (preview.url) saveBlobAsDownload(preview.url, preview.document.originalName); }}
              >
                <Download size={15} /> Download
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
