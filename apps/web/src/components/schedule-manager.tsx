"use client";

import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { formatHospitalRange, HOSPITAL_TIMEZONE, isHospitalFullDayRange, toHospitalWallTime } from '@/lib/hospital-timezone';
import { apiRequest, ApiError } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';

type ScheduleBreak = { startTime: string; endTime: string };

type ScheduleItem = {
  _id: string;
  doctorId: string;
  weekday: number;
  startTime: string;
  endTime: string;
  slotMinutes: number;
  breaks: ScheduleBreak[];
  isActive: boolean;
};

type DoctorOption = {
  _id: string;
  doctorCode: string;
  specialty: string;
  user: { id: string; fullName: string; email?: string } | null;
  isActive: boolean;
};

type ScheduleForm = {
  weekday: string;
  startTime: string;
  endTime: string;
  slotMinutes: string;
  breaks: ScheduleBreak[];
  isActive: boolean;
};

type ExceptionItem = {
  _id: string;
  doctorId: string;
  startsAt: string;
  endsAt: string;
  reason: string;
  type: 'leave' | 'unavailable';
};

type ExceptionForm = {
  type: string;
  mode: 'fullDay' | 'range';
  date: string;
  startsAt: string;
  endsAt: string;
  reason: string;
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const emptyForm: ScheduleForm = {
  weekday: '1',
  startTime: '09:00',
  endTime: '17:00',
  slotMinutes: '20',
  breaks: [],
  isActive: true,
};

const emptyExceptionForm: ExceptionForm = {
  type: 'leave',
  mode: 'fullDay',
  date: '',
  startsAt: '',
  endsAt: '',
  reason: '',
};

function formatBreaks(breaks: ScheduleBreak[]): string {
  return breaks.length === 0 ? '—' : breaks.map((item) => `${item.startTime}–${item.endTime}`).join(', ');
}

/**
 * Weekly schedule management shared by `/admin/schedules` (any doctor) and
 * `/doctor/schedule` (the signed-in doctor's own profile). Reads real API
 * data from `GET /api/v1/doctors/:id/schedules`; writes through
 * `POST /api/v1/doctors/:id/schedules` and `PATCH /api/v1/schedules/:id`.
 */
export function ScheduleManager({ mode }: { mode: 'admin' | 'own' }) {
  const { user } = useAuth();
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [doctorId, setDoctorId] = useState('');
  const [ownProfile, setOwnProfile] = useState<DoctorOption | null>(null);
  const [ownProfileResolved, setOwnProfileResolved] = useState(mode === 'admin');
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [form, setForm] = useState<ScheduleForm>(emptyForm);
  const [busy, setBusy] = useState(false);
  const [slotFromDate, setSlotFromDate] = useState('');
  const [slotToDate, setSlotToDate] = useState('');
  const [slotGenerationBusy, setSlotGenerationBusy] = useState(false);
  const [exceptions, setExceptions] = useState<ExceptionItem[]>([]);
  const [exceptionModalOpen, setExceptionModalOpen] = useState(false);
  const [exceptionEditingId, setExceptionEditingId] = useState('');
  const [exceptionForm, setExceptionForm] = useState<ExceptionForm>(emptyExceptionForm);
  const [exceptionBusy, setExceptionBusy] = useState(false);
  const [exceptionActionId, setExceptionActionId] = useState('');

  // Admin mode: the doctor picker. Doctor mode: resolve the signed-in
  // doctor's own profile through the doctor listing (policy-filtered), then
  // match on the linked user id so another doctor's profile is never picked.
  useEffect(() => {
    let cancelled = false;
    if (mode === 'admin') {
      apiRequest<{ items: DoctorOption[] }>('/doctors?includeInactive=true&limit=100')
        .then((result) => { if (!cancelled) setDoctors(result.items); })
        .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load doctors.'); })
        .finally(() => { if (!cancelled) setLoading(false); });
      return () => { cancelled = true; };
    }
    if (!user) return; // wait for the auth provider to resolve the session
    if (!user.email) {
      setOwnProfileResolved(true);
      setLoading(false);
      setError('Your account has no email address to locate a linked doctor profile.');
      return;
    }
    apiRequest<{ items: DoctorOption[] }>(`/doctors?search=${encodeURIComponent(user.email)}&limit=20`)
      .then((result) => {
        if (cancelled) return;
        const match = result.items.find((item) => item.user?.id === user.id) ?? null;
        setOwnProfile(match);
        if (match) setDoctorId(match._id);
      })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load your doctor profile.'); })
      .finally(() => { if (!cancelled) { setOwnProfileResolved(true); setLoading(false); } });
    return () => { cancelled = true; };
  }, [mode, user?.id, user?.email]);

  const loadSchedules = useCallback(async () => {
    if (!doctorId) { setSchedules([]); setExceptions([]); setLoading(false); return; }
    setLoading(true);
    setError('');
    try {
      const [scheduleResult, exceptionResult] = await Promise.all([
        apiRequest<{ items: ScheduleItem[] }>(`/doctors/${doctorId}/schedules`),
        apiRequest<{ items: ExceptionItem[] }>(`/doctors/${doctorId}/blocked-times`),
      ]);
      setSchedules(scheduleResult.items);
      setExceptions(exceptionResult.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load schedules.');
    } finally {
      setLoading(false);
    }
  }, [doctorId]);

  useEffect(() => { void loadSchedules(); }, [loadSchedules]);

  function openCreate() {
    setEditingId('');
    setForm(emptyForm);
    setNotice('');
    setError('');
    setExceptionModalOpen(false);
    setModalOpen(true);
  }

  function openEdit(schedule: ScheduleItem) {
    setEditingId(schedule._id);
    setForm({
      weekday: String(schedule.weekday),
      startTime: schedule.startTime,
      endTime: schedule.endTime,
      slotMinutes: String(schedule.slotMinutes),
      breaks: schedule.breaks.map((item) => ({ ...item })),
      isActive: schedule.isActive,
    });
    setNotice('');
    setError('');
    setExceptionModalOpen(false);
    setModalOpen(true);
  }

  function validateForm(): string {
    const slot = Number(form.slotMinutes);
    if (!Number.isInteger(slot) || slot < 5 || slot > 240) return 'Slot duration must be a whole number between 5 and 240 minutes.';
    if (form.startTime >= form.endTime) return 'End time must be after the start time.';
    const sorted = [...form.breaks].sort((a, b) => a.startTime.localeCompare(b.startTime));
    let previousEnd = '';
    for (const item of sorted) {
      if (item.startTime >= item.endTime) return 'Each break must end after it starts.';
      if (item.startTime < form.startTime || item.endTime > form.endTime) return 'Break periods must fall within the working hours.';
      if (previousEnd && item.startTime < previousEnd) return 'Break periods must not overlap.';
      previousEnd = item.endTime;
    }
    return '';
  }

  async function saveForm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateForm();
    if (validation) { setError(validation); return; }
    if (!doctorId) { setError('Select a doctor first.'); return; }

    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        weekday: Number(form.weekday),
        startTime: form.startTime,
        endTime: form.endTime,
        slotMinutes: Number(form.slotMinutes),
        breaks: form.breaks,
        isActive: form.isActive,
      };
      if (editingId) {
        await apiRequest(`/schedules/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        setNotice('Schedule updated.');
      } else {
        await apiRequest(`/doctors/${doctorId}/schedules`, { method: 'POST', body: JSON.stringify(payload) });
        setNotice('Schedule created.');
      }
      setModalOpen(false);
      await loadSchedules();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save the schedule.');
    } finally {
      setBusy(false);
    }
  }

  async function generateSlots(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!doctorId) { setError('Select a doctor first.'); return; }
    if (!slotFromDate || !slotToDate) { setError('Choose both dates for slot generation.'); return; }

    setSlotGenerationBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await apiRequest<{
        generation: { generated: number; existing: number; blocked: number; removed: number };
      }>(`/doctors/${doctorId}/slots/generate`, {
        method: 'POST',
        body: JSON.stringify({ fromDate: slotFromDate, toDate: slotToDate }),
      });
      const { generated, existing, blocked, removed } = result.generation;
      setNotice(`Saved ${generated} new slots to MongoDB. ${existing} already existed; ${blocked} blocked; ${removed} stale slots removed.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to generate appointment slots.');
    } finally {
      setSlotGenerationBusy(false);
    }
  }

  function addBreak() {
    if (form.breaks.length >= 10) return;
    setForm({ ...form, breaks: [...form.breaks, { startTime: '13:00', endTime: '13:30' }] });
  }

  function updateBreak(index: number, patch: Partial<ScheduleBreak>) {
    const breaks = form.breaks.map((item, position) => (position === index ? { ...item, ...patch } : item));
    setForm({ ...form, breaks });
  }

  function removeBreak(index: number) {
    setForm({ ...form, breaks: form.breaks.filter((_, position) => position !== index) });
  }

  function openCreateException() {
    setExceptionEditingId('');
    setExceptionForm(emptyExceptionForm);
    setNotice('');
    setError('');
    setModalOpen(false);
    setExceptionModalOpen(true);
  }

  function openEditException(item: ExceptionItem) {
    const fullDay = isHospitalFullDayRange(item.startsAt, item.endsAt);
    setExceptionEditingId(item._id);
    setExceptionForm({
      type: item.type,
      mode: fullDay ? 'fullDay' : 'range',
      date: fullDay ? toHospitalWallTime(item.startsAt).slice(0, 10) : '',
      startsAt: fullDay ? '' : toHospitalWallTime(item.startsAt),
      endsAt: fullDay ? '' : toHospitalWallTime(item.endsAt),
      reason: item.reason,
    });
    setNotice('');
    setError('');
    setModalOpen(false);
    setExceptionModalOpen(true);
  }

  function validateExceptionForm(): string {
    if (!exceptionForm.reason.trim()) return 'A reason is required.';
    if (exceptionForm.mode === 'fullDay') {
      if (!exceptionForm.date) return 'Pick the date to block.';
      return '';
    }
    if (!exceptionForm.startsAt || !exceptionForm.endsAt) return 'Pick both a start and an end date and time.';
    if (exceptionForm.startsAt >= exceptionForm.endsAt) return 'The end of the period must be after its start.';
    return '';
  }

  async function saveException(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateExceptionForm();
    if (validation) { setError(validation); return; }
    if (!doctorId) { setError('Select a doctor first.'); return; }

    setExceptionBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = exceptionForm.mode === 'fullDay'
        ? { type: exceptionForm.type, reason: exceptionForm.reason.trim(), fullDay: true, date: exceptionForm.date }
        : { type: exceptionForm.type, reason: exceptionForm.reason.trim(), startsAt: exceptionForm.startsAt, endsAt: exceptionForm.endsAt };
      if (exceptionEditingId) {
        await apiRequest(`/blocked-times/${exceptionEditingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        setNotice('Blocked period updated.');
      } else {
        await apiRequest(`/doctors/${doctorId}/blocked-times`, { method: 'POST', body: JSON.stringify(payload) });
        setNotice('Blocked period added.');
      }
      setExceptionModalOpen(false);
      await loadSchedules();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save the blocked period.');
    } finally {
      setExceptionBusy(false);
    }
  }

  async function removeException(item: ExceptionItem) {
    const label = formatHospitalRange(item.startsAt, item.endsAt);
    if (!window.confirm(`Remove this ${item.type} period (${label})?`)) return;
    setExceptionActionId(item._id);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/blocked-times/${item._id}`, { method: 'DELETE' });
      setNotice('Blocked period removed.');
      await loadSchedules();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to remove the blocked period.');
    } finally {
      setExceptionActionId('');
    }
  }

  const selectedDoctor = mode === 'admin' ? doctors.find((doctor) => doctor._id === doctorId) : ownProfile;
  const canManage = mode === 'admin' ? Boolean(doctorId) : Boolean(ownProfile);

  return (
    <>
      {notice && <div className="form-success" role="status">{notice}</div>}
      {error && !modalOpen && !exceptionModalOpen && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Weekly Schedule</h2>
            <p>
              {mode === 'admin'
                ? 'Pick a doctor to view or change their recurring weekly schedule.'
                : ownProfile
                  ? `Managing the schedule linked to ${ownProfile.user?.fullName ?? 'your profile'} (${ownProfile.doctorCode}).`
                  : 'Your linked doctor profile.'}
            </p>
          </div>
          <span style={{ display: 'inline-flex', gap: 8 }}>
            <button className="secondary-button" onClick={() => void loadSchedules()} disabled={!canManage || loading}><RefreshCw size={15} /> Refresh</button>
            <button className="primary-button" onClick={openCreate} disabled={!canManage}><Plus size={16} /> Add Schedule</button>
          </span>
        </div>

        {mode === 'admin' && (
          <div className="toolbar">
            <div className="toolbar-left">
              <div style={{ position: 'relative', width: '100%', maxWidth: 380 }}>
                <Search size={16} style={{ position: 'absolute', left: 12, top: 13, color: '#91a0a8' }} />
                <select
                  className="search-input"
                  style={{ paddingLeft: 38, width: '100%' }}
                  value={doctorId}
                  onChange={(event) => { setDoctorId(event.target.value); setNotice(''); }}
                  aria-label="Doctor"
                >
                  <option value="">Select a doctor…</option>
                  {doctors.map((doctor) => (
                    <option key={doctor._id} value={doctor._id}>
                      {doctor.user?.fullName ?? 'Unlinked account'} ({doctor.doctorCode}){doctor.isActive ? '' : ' — inactive'}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        )}

        {mode === 'own' && ownProfileResolved && !ownProfile && !error && (
          <div className="empty-state">
            <CalendarDays size={25} style={{ marginBottom: 8 }} />
            <strong>No active doctor profile found</strong>
            Ask an administrator to link your Doctor account to an active profile with an active department.
          </div>
        )}

        {loading ? (
          <div className="empty-state">Loading schedules…</div>
        ) : mode === 'admin' && !doctorId ? (
          <div className="empty-state">
            <CalendarDays size={25} style={{ marginBottom: 8 }} />
            <strong>Select a doctor</strong>
            Choose a doctor above to view and manage their weekly schedule.
          </div>
        ) : canManage && schedules.length === 0 ? (
          <div className="empty-state">
            <CalendarDays size={25} style={{ marginBottom: 8 }} />
            <strong>No schedules yet</strong>
            Add the first recurring working day for {selectedDoctor?.user?.fullName ?? 'this doctor'}.
          </div>
        ) : canManage && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Weekday</th><th>Working hours</th><th>Slot</th><th>Breaks</th><th>Status</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {schedules.map((schedule) => (
                  <tr key={schedule._id}>
                    <td><span className="cell-title">{WEEKDAYS[schedule.weekday] ?? `Day ${schedule.weekday}`}</span></td>
                    <td><span className="cell-sub">{schedule.startTime} – {schedule.endTime}</span></td>
                    <td><span className="cell-sub">{schedule.slotMinutes} min</span></td>
                    <td><span className="cell-sub">{formatBreaks(schedule.breaks)}</span></td>
                    <td><span className={schedule.isActive ? 'status-pill' : 'status-pill inactive'}>{schedule.isActive ? 'active' : 'inactive'}</span></td>
                    <td>
                      <button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => openEdit(schedule)}>
                        <Pencil size={14} /> Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" style={{ marginTop: 20 }}>
        <div className="panel-header">
          <div>
            <h2>Generate appointment slots</h2>
            <p>Create bookable times from active weekly schedules for a date range of up to 31 days. Times are stored in MongoDB as UTC dates and displayed in {HOSPITAL_TIMEZONE}.</p>
          </div>
        </div>
        {canManage && (
          <form onSubmit={generateSlots} style={{ padding: 20 }}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="slot-generation-from">From date</label>
                <input id="slot-generation-from" type="date" value={slotFromDate} onChange={(event) => setSlotFromDate(event.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="slot-generation-to">To date</label>
                <input id="slot-generation-to" type="date" value={slotToDate} onChange={(event) => setSlotToDate(event.target.value)} required />
              </div>
            </div>
            {!schedules.some((schedule) => schedule.isActive) && (
              <p className="cell-sub">Add and activate at least one weekly schedule before generating slots.</p>
            )}
            <button
              type="submit"
              className="primary-button"
              disabled={slotGenerationBusy || !schedules.some((schedule) => schedule.isActive) || !slotFromDate || !slotToDate}
            >
              <CalendarDays size={15} /> {slotGenerationBusy ? 'Generating…' : 'Generate and save slots'}
            </button>
          </form>
        )}
      </section>

      <section className="panel" style={{ marginTop: 20 }}>
        <div className="panel-header">
          <div>
            <h2>Leave &amp; Blocked Times</h2>
            <p>Doctor leave, unavailable dates and specific blocked periods — shown in hospital time ({HOSPITAL_TIMEZONE}), stored as UTC.</p>
          </div>
          <button className="primary-button" onClick={openCreateException} disabled={!canManage}><Plus size={16} /> Add Exception</button>
        </div>
        {!canManage ? null : loading ? (
          <div className="empty-state">Loading exceptions…</div>
        ) : exceptions.length === 0 ? (
          <div className="empty-state">
            <CalendarDays size={25} style={{ marginBottom: 8 }} />
            <strong>No blocked periods</strong>
            Leave and unavailable periods added for this doctor will appear here.
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Period</th><th>Type</th><th>Reason</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {exceptions.map((item) => (
                  <tr key={item._id}>
                    <td><span className="cell-title">{formatHospitalRange(item.startsAt, item.endsAt)}</span></td>
                    <td><span className={item.type === 'leave' ? 'status-pill' : 'status-pill warning'}>{item.type}</span></td>
                    <td><span className="cell-sub">{item.reason}</span></td>
                    <td>
                      <span style={{ display: 'inline-flex', gap: 6 }}>
                        <button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => openEditException(item)} disabled={exceptionActionId === item._id}><Pencil size={14} /> Edit</button>
                        <button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => void removeException(item)} disabled={exceptionActionId === item._id}><Trash2 size={14} /> Remove</button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modalOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModalOpen(false); }}>
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="schedule-modal-title">
            <div className="modal-title">
              <button onClick={() => setModalOpen(false)} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}><X size={18} /></button>
              <h2 id="schedule-modal-title">{editingId ? 'Edit Schedule' : 'Add Schedule'}</h2>
              <p>Recurring weekly working hours for {selectedDoctor?.user?.fullName ?? 'the selected doctor'}.</p>
            </div>
            <form onSubmit={saveForm}>
              <div className="modal-content">
                <div className="field">
                  <label htmlFor="scheduleWeekday">Weekday</label>
                  <select id="scheduleWeekday" value={form.weekday} onChange={(event) => setForm({ ...form, weekday: event.target.value })} required>
                    {WEEKDAYS.map((day, index) => <option key={day} value={String(index)}>{day}</option>)}
                  </select>
                </div>
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="scheduleStart">Start time</label>
                    <input id="scheduleStart" type="time" value={form.startTime} onChange={(event) => setForm({ ...form, startTime: event.target.value })} required />
                  </div>
                  <div className="field">
                    <label htmlFor="scheduleEnd">End time</label>
                    <input id="scheduleEnd" type="time" value={form.endTime} onChange={(event) => setForm({ ...form, endTime: event.target.value })} required />
                  </div>
                  <div className="field">
                    <label htmlFor="scheduleSlot">Slot duration (minutes)</label>
                    <input id="scheduleSlot" type="number" min={5} max={240} step={1} value={form.slotMinutes} onChange={(event) => setForm({ ...form, slotMinutes: event.target.value })} required />
                  </div>
                  <div className="field">
                    <label htmlFor="scheduleActive">Status</label>
                    <select id="scheduleActive" value={form.isActive ? 'active' : 'inactive'} onChange={(event) => setForm({ ...form, isActive: event.target.value === 'active' })}>
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </div>
                </div>

                <div className="field">
                  <label>Break periods</label>
                  <p className="cell-sub" style={{ margin: '0 0 8px' }}>Optional pauses inside the working hours, e.g. 13:00–13:30.</p>
                  {form.breaks.map((item, index) => (
                    <div key={index} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                      <input type="time" aria-label={`Break ${index + 1} start`} value={item.startTime} onChange={(event) => updateBreak(index, { startTime: event.target.value })} required />
                      <span className="cell-sub">to</span>
                      <input type="time" aria-label={`Break ${index + 1} end`} value={item.endTime} onChange={(event) => updateBreak(index, { endTime: event.target.value })} required />
                      <button type="button" className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => removeBreak(index)} aria-label={`Remove break ${index + 1}`}><X size={14} /></button>
                    </div>
                  ))}
                  <button type="button" className="secondary-button" onClick={addBreak} disabled={form.breaks.length >= 10}><Plus size={14} /> Add break</button>
                </div>

                {error && <div className="form-error" role="alert">{error}</div>}
              </div>
              <div className="modal-footer">
                <button type="button" className="secondary-button" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Saving…' : editingId ? 'Save Changes' : 'Create Schedule'}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {exceptionModalOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setExceptionModalOpen(false); }}>
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="exception-modal-title">
            <div className="modal-title">
              <button onClick={() => setExceptionModalOpen(false)} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}><X size={18} /></button>
              <h2 id="exception-modal-title">{exceptionEditingId ? 'Edit Blocked Period' : 'Add Leave / Blocked Time'}</h2>
              <p>Times are entered in hospital time ({HOSPITAL_TIMEZONE}) and stored as UTC.</p>
            </div>
            <form onSubmit={saveException}>
              <div className="modal-content">
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="exceptionType">Type</label>
                    <select id="exceptionType" value={exceptionForm.type} onChange={(event) => setExceptionForm({ ...exceptionForm, type: event.target.value })}>
                      <option value="leave">Leave</option>
                      <option value="unavailable">Unavailable</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="exceptionMode">Blocking</label>
                    <select id="exceptionMode" value={exceptionForm.mode} onChange={(event) => setExceptionForm({ ...exceptionForm, mode: event.target.value as 'fullDay' | 'range' })}>
                      <option value="fullDay">Full day</option>
                      <option value="range">Custom time range</option>
                    </select>
                  </div>
                </div>
                {exceptionForm.mode === 'fullDay' ? (
                  <div className="field">
                    <label htmlFor="exceptionDate">Date</label>
                    <input id="exceptionDate" type="date" value={exceptionForm.date} onChange={(event) => setExceptionForm({ ...exceptionForm, date: event.target.value })} required />
                  </div>
                ) : (
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor="exceptionStart">Starts</label>
                      <input id="exceptionStart" type="datetime-local" value={exceptionForm.startsAt} onChange={(event) => setExceptionForm({ ...exceptionForm, startsAt: event.target.value })} required />
                    </div>
                    <div className="field">
                      <label htmlFor="exceptionEnd">Ends</label>
                      <input id="exceptionEnd" type="datetime-local" value={exceptionForm.endsAt} onChange={(event) => setExceptionForm({ ...exceptionForm, endsAt: event.target.value })} required />
                    </div>
                  </div>
                )}
                <div className="field">
                  <label htmlFor="exceptionReason">Reason</label>
                  <input id="exceptionReason" value={exceptionForm.reason} onChange={(event) => setExceptionForm({ ...exceptionForm, reason: event.target.value })} maxLength={500} placeholder="e.g. Annual leave, conference, maintenance" required />
                </div>
                {error && <div className="form-error" role="alert">{error}</div>}
              </div>
              <div className="modal-footer">
                <button type="button" className="secondary-button" onClick={() => setExceptionModalOpen(false)}>Cancel</button>
                <button type="submit" className="primary-button" disabled={exceptionBusy}>{exceptionBusy ? 'Saving…' : exceptionEditingId ? 'Save Changes' : 'Add Exception'}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  );
}
