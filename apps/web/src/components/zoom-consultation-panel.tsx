"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Play,
  RefreshCw,
  Video,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';

type ZoomRole = 'patient' | 'doctor' | 'admin' | 'receptionist';

type ConsultationMeeting = {
  zoomMeetingId: string;
  topic: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  timezone: string;
  /** Participant link; null once the meeting is retired (never joinable). */
  joinUrl: string | null;
  zoomStatus: 'waiting' | 'started' | 'finished' | null;
  createdAt: string;
};

type Consultation = {
  appointment: {
    id: string;
    status: string;
    appointmentDate: string;
    startsAt: string | null;
    endsAt: string | null;
    timezone: string;
  };
  meeting: ConsultationMeeting | null;
  state: 'none' | 'creating' | 'upcoming' | 'waiting' | 'in_progress' | 'ended' | 'stale' | 'cancelled';
  permissions: { canCreate: boolean; canStart: boolean; canJoin: boolean };
  eligibility: { eligible: boolean; confirmed: boolean; paymentVerified: boolean; reason: string | null };
  setup: { configured: boolean; hostReady: boolean };
  notice: string | null;
};

const STATE_LABELS: Record<Consultation['state'], string> = {
  none: 'Not created',
  creating: 'Preparing',
  upcoming: 'Upcoming',
  waiting: 'Waiting to start',
  in_progress: 'In progress',
  ended: 'Ended',
  stale: 'Needs new meeting',
  cancelled: 'Cancelled',
};

const SPIN_STYLE = { animation: 'hf-spin 0.8s linear infinite' } as const;
const ACTIVE_POLL_STATES = new Set(['creating', 'waiting', 'in_progress']);
const POLL_INTERVAL_MS = 15_000;

function statePillClass(state: Consultation['state']): string {
  if (state === 'in_progress' || state === 'waiting') return 'status-pill';
  if (state === 'upcoming' || state === 'creating') return 'status-pill warning';
  return 'status-pill inactive';
}

/** Meeting times are UTC instants; display them in the hospital timezone. */
function formatInstant(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString([], {
    timeZone: 'Asia/Dhaka',
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function joinWindowText(meeting: ConsultationMeeting): string {
  const start = new Date(meeting.startsAt);
  return `Joining is available from ${start.toLocaleTimeString([], { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit' })} (Asia/Dhaka) until one hour after the consultation ends.`;
}

export function ZoomConsultationPanel({
  appointmentId,
  role,
}: {
  appointmentId: string;
  role: ZoomRole;
}) {
  const [consultation, setConsultation] = useState<Consultation | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [creating, setCreating] = useState(false);
  const [starting, setStarting] = useState(false);
  const [copied, setCopied] = useState(false);
  const requestIdRef = useRef(0);

  const load = useCallback(async (silent = false) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setLoading(true);
    setLoadError('');
    try {
      const data = await apiRequest<Consultation>(`/zoom-consultation/${appointmentId}`);
      if (requestId !== requestIdRef.current) return;
      setConsultation(data);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setLoadError(err instanceof Error ? err.message : 'Unable to load the video consultation.');
    } finally {
      if (requestId === requestIdRef.current && !silent) setLoading(false);
    }
  }, [appointmentId, requestIdRef]);

  useEffect(() => { void load(); }, [load]);

  // Keep the panel live while a meeting is being prepared or can be joined.
  useEffect(() => {
    if (!consultation || !ACTIVE_POLL_STATES.has(consultation.state)) return;
    const timer = setInterval(() => { void load(true); }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [consultation?.state, load]);

  async function handleCreate() {
    setCreating(true);
    setActionError('');
    try {
      const data = await apiRequest<Consultation>(`/zoom-consultation/${appointmentId}`, { method: 'POST' });
      setConsultation(data);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to create the Zoom meeting.');
    } finally {
      setCreating(false);
    }
  }

  async function handleStart() {
    setStarting(true);
    setActionError('');
    try {
      // Doctor-only: the server returns the rotating host start link here and
      // nowhere else. It is opened immediately and never kept in page state.
      const data = await apiRequest<{ startUrl: string; consultation: Consultation }>(
        `/zoom-consultation/${appointmentId}/start`,
        { method: 'POST' },
      );
      setConsultation(data.consultation);
      window.open(data.startUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to start the consultation.');
    } finally {
      setStarting(false);
    }
  }

  async function handleJoin() {
    if (!consultation?.meeting?.joinUrl || !consultation.permissions.canJoin) return;
    setActionError('');
    window.open(consultation.meeting.joinUrl, '_blank', 'noopener,noreferrer');
  }

  async function handleCopyDetails() {
    const meeting = consultation?.meeting;
    if (!meeting) return;
    setActionError('');
    const lines = [
      `CareFlow video consultation`,
      `Date/time: ${formatInstant(meeting.startsAt)} (${meeting.timezone})`,
      `Duration: ${meeting.durationMinutes} minutes`,
      `Meeting ID: ${meeting.zoomMeetingId}`,
      meeting.joinUrl ? `Join link: ${meeting.joinUrl}` : 'Join link: unavailable',
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setActionError('Copying is not available in this browser. Select the details manually.');
    }
  }

  const isDoctor = role === 'doctor';
  const isPatient = role === 'patient';
  const notAvailableForRole = !isDoctor && !isPatient;
  const meeting = consultation?.meeting ?? null;
  const state = consultation?.state ?? 'none';

  return (
    <section className="panel" style={{ marginBottom: 18 }}>
      <div className="panel-header">
        <div>
          <h2>Zoom Consultation</h2>
          <p>Video consultation for this appointment, created and joined in place.</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {consultation && !notAvailableForRole && (
            <span className={statePillClass(state)}>{STATE_LABELS[state]}</span>
          )}
          <Video size={20} style={{ color: 'var(--teal)' }} />
        </div>
      </div>
      <div className="panel-body">
        {loadError && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{loadError}</div>}
        {actionError && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{actionError}</div>}

        {loading && !consultation && (
          <div className="empty-state">
            <Loader2 size={20} style={SPIN_STYLE} /> Loading consultation…
          </div>
        )}

        {notAvailableForRole && (
          <div className="notice-card">
            <div className="notice-icon">i</div>
            <div>
              <strong>Private consultation</strong>
              <p>The video consultation is only available to the patient and the assigned doctor.</p>
            </div>
          </div>
        )}

        {consultation && !notAvailableForRole && (
          <div>
            {!consultation.eligibility.eligible && (
              <div className="notice-card" style={{ marginBottom: 16, background: '#fff8ec', borderColor: '#f0d9ae' }}>
                <div className="notice-icon" style={{ background: '#fff0d6', color: '#99611b' }}>!</div>
                <div>
                  <strong>Consultation not available yet</strong>
                  <p>{consultation.eligibility.reason ?? 'This appointment is not eligible for a video consultation.'}</p>
                </div>
              </div>
            )}

            {consultation.notice && (
              <div className="notice-card" style={{ marginBottom: 16 }}>
                <div className="notice-icon">…</div>
                <div>
                  <strong>Please note</strong>
                  <p>{consultation.notice}</p>
                </div>
              </div>
            )}

            {!consultation.setup.configured && consultation.eligibility.eligible && (
              <div className="notice-card" style={{ marginBottom: 16, background: '#fff8ec', borderColor: '#f0d9ae' }}>
                <div className="notice-icon" style={{ background: '#fff0d6', color: '#99611b' }}>!</div>
                <div>
                  <strong>Zoom setup required</strong>
                  <p>The server is missing its Zoom credentials. An administrator must configure them before consultations can be created.</p>
                </div>
              </div>
            )}

            {consultation.setup.configured && !consultation.setup.hostReady && consultation.eligibility.eligible && (
              <div className="notice-card" style={{ marginBottom: 16, background: '#fff8ec', borderColor: '#f0d9ae' }}>
                <div className="notice-icon" style={{ background: '#fff0d6', color: '#99611b' }}>!</div>
                <div>
                  <strong>Zoom host not configured</strong>
                  <p>No Zoom host account is mapped for the assigned doctor yet. An administrator must add the mapping before a meeting can be created.</p>
                </div>
              </div>
            )}

            <div className="form-grid">
              <div className="field">
                <label>Consultation date</label>
                <span>{formatInstant(meeting?.startsAt ?? consultation.appointment.startsAt)}</span>
              </div>
              <div className="field">
                <label>Consultation time</label>
                <span>
                  {meeting
                    ? `${meeting.durationMinutes} minutes · ${meeting.timezone}`
                    : `${consultation.appointment.timezone}`}
                </span>
              </div>
              {meeting && (
                <>
                  <div className="field">
                    <label>Meeting ID</label>
                    <code>{meeting.zoomMeetingId}</code>
                  </div>
                  <div className="field">
                    <label>Zoom status</label>
                    <span>{meeting.zoomStatus ?? '—'}</span>
                  </div>
                </>
              )}
            </div>

            {/* Patient view ------------------------------------------------ */}
            {isPatient && (
              <div style={{ marginTop: 18 }}>
                {state === 'none' && (
                  <p className="cell-sub" style={{ margin: 0 }}>
                    {consultation.eligibility.eligible
                      ? 'No video consultation has been created for this appointment yet. Your doctor will create it before the visit.'
                      : 'A video consultation will become available once your appointment is confirmed and the fee is paid.'}
                  </p>
                )}

                {state === 'creating' && (
                  <p className="cell-sub" style={{ margin: 0 }}>
                    Your doctor is preparing the video consultation. This page refreshes automatically.
                  </p>
                )}

                {state === 'upcoming' && meeting && (
                  <div className="notice-card" style={{ background: '#ffffff' }}>
                    <div className="notice-icon">🕐</div>
                    <div>
                      <strong>Upcoming consultation</strong>
                      <p>{formatInstant(meeting.startsAt)} ({meeting.timezone}). {joinWindowText(meeting)}</p>
                    </div>
                  </div>
                )}

                {(state === 'waiting' || state === 'in_progress') && meeting && (
                  <div>
                    <div className="notice-card" style={{ marginBottom: 14 }}>
                      <div className="notice-icon" style={{ background: '#e3f4ec', color: '#17664a' }}>✓</div>
                      <div>
                        <strong>{state === 'in_progress' ? 'The consultation is in progress' : 'The consultation room is open'}</strong>
                        <p>{formatInstant(meeting.startsAt)} ({meeting.timezone})</p>
                      </div>
                    </div>
                    {consultation.permissions.canJoin && meeting.joinUrl ? (
                      <button className="primary-button" onClick={() => void handleJoin()}>
                        <ExternalLink size={15} /> Join Zoom Meeting
                      </button>
                    ) : (
                      <p className="cell-sub" style={{ margin: 0 }}>
                        Joining is not permitted for this meeting right now. Please wait for the doctor to open the room.
                      </p>
                    )}
                  </div>
                )}

                {state === 'ended' && (
                  <div className="notice-card">
                    <div className="notice-icon" style={{ background: '#eef1f5', color: '#5b6472' }}>✓</div>
                    <div>
                      <strong>Consultation ended</strong>
                      <p>This video consultation has ended and can no longer be joined.</p>
                    </div>
                  </div>
                )}

                {state === 'cancelled' && (
                  <div className="notice-card">
                    <div className="notice-icon" style={{ background: '#fdecec', color: '#a13a3a' }}>×</div>
                    <div>
                      <strong>Consultation cancelled</strong>
                      <p>This appointment is closed, so the video consultation can no longer be joined.</p>
                    </div>
                  </div>
                )}

                {state === 'stale' && (
                  <div className="notice-card" style={{ background: '#fff8ec', borderColor: '#f0d9ae' }}>
                    <div className="notice-icon" style={{ background: '#fff0d6', color: '#99611b' }}>!</div>
                    <div>
                      <strong>Meeting unavailable</strong>
                      <p>
                        {consultation.notice
                          ?? 'The appointment time changed and the previous meeting was retired. Your doctor will create a new meeting.'}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Doctor view ------------------------------------------------- */}
            {isDoctor && (
              <div style={{ marginTop: 18 }}>
                {consultation.permissions.canCreate && (
                  <div>
                    <button className="primary-button" onClick={() => void handleCreate()} disabled={creating}>
                      {creating ? <Loader2 size={15} style={SPIN_STYLE} /> : <Video size={15} />}
                      {creating ? 'Creating meeting…' : meeting ? 'Create New Zoom Meeting' : 'Create Zoom Meeting'}
                    </button>
                    <div className="cell-sub" style={{ marginTop: 8 }}>
                      Creates one Zoom meeting for this appointment under your mapped Zoom host account. The patient receives the join link only.
                    </div>
                  </div>
                )}

                {meeting && (
                  <div style={{ marginTop: consultation.permissions.canCreate ? 18 : 0 }}>
                    {state === 'creating' && (
                      <p className="cell-sub" style={{ margin: 0 }}>The meeting is being prepared. This page refreshes automatically.</p>
                    )}

                    {(state === 'waiting' || state === 'in_progress' || state === 'upcoming') && (
                      <div>
                        {consultation.permissions.canStart ? (
                          <button className="primary-button" onClick={() => void handleStart()} disabled={starting}>
                            {starting ? <Loader2 size={15} style={SPIN_STYLE} /> : <Play size={15} />}
                            {starting ? 'Opening host room…' : 'Start Consultation'}
                          </button>
                        ) : (
                          <p className="cell-sub" style={{ margin: 0 }}>
                            The consultation window has not opened yet. Starting becomes available two hours before the scheduled time.
                          </p>
                        )}
                        <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
                          <button className="secondary-button" onClick={() => void handleCopyDetails()} disabled={!meeting.joinUrl}>
                            {copied ? <Check size={15} /> : <Copy size={15} />}
                            {copied ? 'Copied' : 'Copy meeting details'}
                          </button>
                          <button className="secondary-button" onClick={() => { void load(); }} disabled={loading}>
                            <RefreshCw size={15} /> Refresh status
                          </button>
                        </div>
                        <p className="cell-sub" style={{ marginTop: 10 }}>
                          The host start link is fetched from Zoom only when you press Start, opens in a new tab, and is never shared with the patient.
                        </p>
                      </div>
                    )}

                    {state === 'ended' && (
                      <div className="notice-card">
                        <div className="notice-icon" style={{ background: '#eef1f5', color: '#5b6472' }}>✓</div>
                        <div>
                          <strong>Consultation ended</strong>
                          <p>This video consultation has ended. A new meeting can no longer be created for a closed appointment.</p>
                        </div>
                      </div>
                    )}

                    {state === 'cancelled' && (
                      <div className="notice-card">
                        <div className="notice-icon" style={{ background: '#fdecec', color: '#a13a3a' }}>×</div>
                        <div>
                          <strong>Consultation cancelled</strong>
                          <p>This appointment is closed; the meeting was retired and can no longer be joined.</p>
                        </div>
                      </div>
                    )}

                    {state === 'stale' && (
                      <div className="notice-card" style={{ background: '#fff8ec', borderColor: '#f0d9ae' }}>
                        <div className="notice-icon" style={{ background: '#fff0d6', color: '#99611b' }}>!</div>
                        <div>
                          <strong>Meeting retired</strong>
                          <p>
                            {consultation.notice
                              ?? 'The appointment time changed and the old meeting could not be updated. Create a new meeting below.'}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {!meeting && state !== 'creating' && consultation.eligibility.eligible && consultation.setup.hostReady && !consultation.permissions.canCreate && (
                  <p className="cell-sub" style={{ margin: 0 }}>No meeting exists for this appointment.</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
