"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarPlus, RefreshCw } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';
import { isHospitalDate, toHospitalWallTime } from '@/lib/hospital-timezone';
import { TIME_PREFERENCE_LABELS, isTimePreference, matchesTimePreference, type TimePreference } from '@/lib/time-preference';

type Department = { _id: string; name: string; slug?: string };

type DoctorOption = {
  _id: string;
  doctorCode: string;
  user: { id: string; fullName: string } | null;
  departmentIds: { _id: string; name: string }[];
  specialty: string;
  consultationFeeMinor: number;
  currency: string;
};

type Slot = { _id: string; startsAt: string; endsAt: string };

type SlotsResponse = { date: string; doctor: DoctorOption | null; items: Slot[] };

/** Hospital-local "today" (Asia/Dhaka) — the earliest bookable date. */
function hospitalToday(): string {
  return toHospitalWallTime(new Date()).slice(0, 10);
}

/** `09:00 – 09:30` label for a slot, always in the hospital timezone. */
function slotLabel(slot: Slot): string {
  const start = toHospitalWallTime(slot.startsAt).slice(11);
  const end = toHospitalWallTime(slot.endsAt).slice(11);
  return `${start} – ${end}`;
}

/**
 * Slot browsing for patients: department → doctor → date → real available
 * slots from `GET /api/v1/slots`, ending in a selection review, then a real
 * booking through `POST /api/v1/appointments`. The confirmation panel (serial
 * number, booking reference) only renders after a successful API response —
 * never before.
 */
function BookAppointmentFlow() {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [departmentsLoading, setDepartmentsLoading] = useState(true);
  const [departmentsError, setDepartmentsError] = useState('');

  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [doctorsLoading, setDoctorsLoading] = useState(false);
  const [doctorsError, setDoctorsError] = useState('');
  const [doctorsReloadKey, setDoctorsReloadKey] = useState(0);

  const [departmentId, setDepartmentId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [date, setDate] = useState('');
  const [timePreference, setTimePreference] = useState<TimePreference | ''>('');
  const [reason, setReason] = useState('');

  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const [selectedSlotId, setSelectedSlotId] = useState('');
  const [bookingLoading, setBookingLoading] = useState(false);
  const [bookingError, setBookingError] = useState('');
  const [bookingResult, setBookingResult] = useState<any>(null);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<any>(null);
  const [aiError, setAiError] = useState('');

  // Monotonic ticket so a slower earlier slot request can never overwrite the
  // results of a newer department/doctor/date selection.
  const slotsTicket = useRef(0);
  const today = hospitalToday();

  const searchParams = useSearchParams();
  const hydratedRef = useRef(false);
  const doctorHydratedRef = useRef(false);
  const initialParamsRef = useRef<{ department?: string; doctor?: string; date?: string } | null>(null);

  const loadDepartments = useCallback(async () => {
    setDepartmentsLoading(true);
    setDepartmentsError('');
    try {
      const result = await apiRequest<{ items: Department[] }>('/departments?limit=100');
      setDepartments(result.items);
    } catch (error) {
      setDepartments([]);
      setDepartmentsError(error instanceof Error ? error.message : 'Unable to load departments.');
    } finally {
      setDepartmentsLoading(false);
    }
  }, []);

  useEffect(() => { void loadDepartments(); }, [loadDepartments]);

  // Hydrate department/doctor/date from URL query params (homepage quick search).
  useEffect(() => {
    if (hydratedRef.current || departmentsLoading) return;
    hydratedRef.current = true;
    const departmentParam = searchParams.get('department');
    const doctorParam = searchParams.get('doctor');
    const dateParam = searchParams.get('date');

    if (departmentParam) {
      const department = departments.find((item) => item._id === departmentParam || item.slug === departmentParam);
      if (department) setDepartmentId(department._id);
    }
    if (dateParam && isHospitalDate(dateParam)) {
      setDate(dateParam >= today ? dateParam : today);
    }
    initialParamsRef.current = {
      department: departmentParam || undefined,
      doctor: doctorParam || undefined,
      date: dateParam || undefined,
    };
  }, [departmentsLoading, departments, searchParams, today]);

  useEffect(() => {
    const initial = initialParamsRef.current;
    if (!initial?.doctor || !departmentId || doctorsLoading) return;
    if (doctorHydratedRef.current) return;
    const doctor = doctors.find((item) => item._id === initial.doctor || item.doctorCode === initial.doctor);
    if (!doctor) return;
    doctorHydratedRef.current = true;
    setDoctorId(doctor._id);
  }, [departmentId, doctors, doctorsLoading]);

  // Mark the doctor as manually chosen so URL hydration does not override it.

  // Department chosen → reload the doctor list and reset everything below it.
  useEffect(() => {
    slotsTicket.current += 1;
    setDoctorId('');
    setSlots([]);
    setSlotsError('');
    setSlotsLoading(false);
    setSelectedSlotId('');
    setTimePreference('');
    setReason('');
    setAiResult(null);
    setAiError('');
    if (!departmentId) { setDoctors([]); setDoctorsError(''); return; }
    let cancelled = false;
    setDoctorsLoading(true);
    setDoctorsError('');
    apiRequest<{ items: DoctorOption[] }>(`/doctors?departmentId=${encodeURIComponent(departmentId)}&limit=100`)
      .then((result) => { if (!cancelled) setDoctors(result.items); })
      .catch((error) => {
        if (!cancelled) {
          setDoctors([]);
          setDoctorsError(error instanceof Error ? error.message : 'Unable to load doctors.');
        }
      })
      .finally(() => { if (!cancelled) setDoctorsLoading(false); });
    return () => { cancelled = true; };
  }, [departmentId, doctorsReloadKey]);

  const loadSlots = useCallback(async () => {
    const ticket = (slotsTicket.current += 1);
    const stale = () => slotsTicket.current !== ticket;
    setSelectedSlotId('');
    if (!doctorId || !date) {
      setSlots([]);
      setSlotsError('');
      setSlotsLoading(false);
      return;
    }
    setSlotsLoading(true);
    setSlotsError('');
    try {
      const result = await apiRequest<SlotsResponse>(
        `/slots?doctorId=${encodeURIComponent(doctorId)}&date=${encodeURIComponent(date)}`,
      );
      if (stale()) return;
      setSlots(result.items);
    } catch (error) {
      if (stale()) return;
      setSlots([]);
      setSlotsError(error instanceof Error ? error.message : 'Unable to load available slots.');
    } finally {
      if (!stale()) setSlotsLoading(false);
    }
  }, [doctorId, date]);

  useEffect(() => { void loadSlots(); }, [loadSlots]);

  // The grid follows the chosen time window; the full fetch stays in `slots`
  // so switching back to "Any time" never refetches or loses the other slots.
  const visibleSlots = useMemo(
    () => (timePreference ? slots.filter((slot) => matchesTimePreference(slot.startsAt, timePreference)) : slots),
    [slots, timePreference],
  );

  // A window change can hide the current pick — clear it instead of leaving a
  // review panel for a slot that is no longer listed.
  useEffect(() => { setSelectedSlotId(''); }, [timePreference]);

  const bookAppointment = useCallback(async () => {
    if (!selectedSlotId || bookingLoading || bookingResult) return;
    setBookingLoading(true);
    setBookingError('');
    try {
      const result = await apiRequest<any>('/appointments', {
        method: 'POST',
        body: JSON.stringify({ slotId: selectedSlotId, reason: reason.trim() }),
      });
      setBookingResult(result.appointment);
      setSelectedSlotId('');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Booking failed. Please try again.';
      setBookingError(message);
      if (error instanceof Error && (error as any).code === 'SLOT_ALREADY_BOOKED') {
        await loadSlots();
      }
    } finally {
      setBookingLoading(false);
    }
  }, [selectedSlotId, bookingLoading, bookingResult, loadSlots]);

  const findSuitableAppointment = useCallback(async () => {
    if (!doctorId || !date || aiLoading) return;
    setAiLoading(true);
    setAiError('');
    setAiResult(null);
    try {
      const result = await apiRequest<any>('/agents/appointment-navigation', {
        method: 'POST',
        body: JSON.stringify({
          departmentId,
          date,
          timePreference: timePreference || undefined,
          doctorId,
        }),
      });
      setAiResult(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to get appointment suggestions.';
      setAiError(message);
    } finally {
      setAiLoading(false);
    }
  }, [doctorId, date, timePreference, departmentId, aiLoading]);

  const selectedDoctor = doctors.find((item) => item._id === doctorId) ?? null;
  const selectedDepartment = departments.find((item) => item._id === departmentId) ?? null;
  const selectedSlot = slots.find((item) => item._id === selectedSlotId) ?? null;

  return (
    <>
      <div className="notice-card" role="note" style={{ marginBottom: 16 }}>
        <span className="notice-icon" aria-hidden="true">৳</span>
        <div>
          <strong>Booking is free.</strong>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>
            Book your appointment for free. Payable consultation fees are handled separately through the hospital's configured payment process.
          </p>
            </div>
          </div>

          <div className="field" style={{ marginTop: 12 }}>
            <label htmlFor="booking-reason">Reason for Visit / Symptoms to Discuss</label>
            <textarea
              id="booking-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Describe your symptoms or reason for consulting the doctor"
              disabled={!doctorId || !date}
            />
            <span className="field-hint">Required. Up to 500 characters. Shared only with your doctor.</span>
          </div>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Find an available slot</h2>
            <p>Choose a department, a doctor and a date — all times are shown in Asia/Dhaka.</p>
          </div>
          <button
            type="button"
            className="secondary-button"
            onClick={() => { void loadDepartments(); if (doctorId && date) void loadSlots(); }}
            disabled={departmentsLoading || slotsLoading}
          >
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
        <div className="panel-body">
          {departmentsError && (
            <div className="form-error" role="alert">
              {departmentsError}{' '}
              <button type="button" className="text-link" onClick={() => void loadDepartments()}>Retry</button>
            </div>
          )}
          {doctorsError && (
            <div className="form-error" role="alert">
              {doctorsError}{' '}
              <button type="button" className="text-link" onClick={() => setDoctorsReloadKey((key) => key + 1)}>Retry</button>
            </div>
          )}

          <div className="form-grid">
            <div className="field">
              <label htmlFor="booking-department">Department</label>
              <select
                id="booking-department"
                value={departmentId}
                onChange={(event) => setDepartmentId(event.target.value)}
                disabled={departmentsLoading}
              >
                <option value="">{departmentsLoading ? 'Loading departments…' : 'Select a department'}</option>
                {departments.map((department) => (
                  <option key={department._id} value={department._id}>{department.name}</option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="booking-doctor">Doctor</label>
              <select
                id="booking-doctor"
                value={doctorId}
                  onChange={(event) => {
                    doctorHydratedRef.current = true;
                    setDoctorId(event.target.value);
                  }}
                disabled={!departmentId || doctorsLoading}
              >
                <option value="">
                  {!departmentId
                    ? 'Select a department first'
                    : doctorsLoading
                      ? 'Loading doctors…'
                      : doctors.length === 0
                        ? 'No doctors in this department'
                        : 'Select a doctor'}
                </option>
                {doctors.map((doctor) => (
                  <option key={doctor._id} value={doctor._id}>
                    {doctor.user?.fullName ?? doctor.doctorCode}{doctor.specialty ? ` — ${doctor.specialty}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="booking-date">Appointment date</label>
              <input
                id="booking-date"
                type="date"
                value={date}
                min={today}
                onChange={(event) => setDate(event.target.value)}
                disabled={!doctorId}
              />
              <span className="field-hint">Earliest available date: {today} (Asia/Dhaka)</span>
            </div>

            <div className="field">
              <label htmlFor="booking-time-preference">Time preference</label>
              <select
                id="booking-time-preference"
                value={timePreference}
                onChange={(event) => {
                  const value = event.target.value;
                  setTimePreference(isTimePreference(value) ? value : '');
                }}
                disabled={!doctorId || !date}
              >
                <option value="">Any time</option>
                {(Object.keys(TIME_PREFERENCE_LABELS) as TimePreference[]).map((key) => (
                  <option key={key} value={key}>{TIME_PREFERENCE_LABELS[key]}</option>
                ))}
              </select>
              <span className="field-hint">
                {timePreference
                  ? `Showing only ${TIME_PREFERENCE_LABELS[timePreference].replace(/\s*\(.*\)$/, '').toLowerCase()} slots (Asia/Dhaka).`
                  : 'Filters the slots listed below. All times are Asia/Dhaka.'}
              </span>
            </div>
          </div>

          <div style={{ marginTop: 6 }}>
            {!departmentId && (
              <div className="empty-state">Select a department to start.</div>
            )}
            {departmentId && !doctorId && (
              <div className="empty-state">
                {doctorsLoading ? 'Loading doctors…' : 'Select a doctor to see available times.'}
              </div>
            )}
            {doctorId && !date && <div className="empty-state">Choose an appointment date to see available times.</div>}
            {doctorId && date && slotsLoading && <div className="empty-state">Loading available slots…</div>}
            {doctorId && date && !slotsLoading && slotsError && (
              <div className="empty-state">
                <strong>We could not load availability</strong>
                {slotsError}
                <div style={{ marginTop: 14 }}>
                  <button type="button" className="secondary-button" onClick={() => void loadSlots()}>
                    <RefreshCw size={15} /> Retry
                  </button>
                </div>
              </div>
            )}
            {doctorId && date && !slotsLoading && !slotsError && slots.length === 0 && (
              <div className="empty-state">
                <strong>No available slots</strong>
                Nothing is bookable on {date} for this doctor. Try another date.
              </div>
            )}
            {doctorId && date && !slotsLoading && !slotsError && slots.length > 0 && visibleSlots.length === 0 && (
              <div className="empty-state">
                <strong>No {timePreference ? TIME_PREFERENCE_LABELS[timePreference].replace(/\s*\(.*\)$/, '').toLowerCase() : ''} slots on {date}</strong>
                {slots.length} other {slots.length === 1 ? 'slot is' : 'slots are'} available that day, but none fall inside the
                selected time window.
                <div style={{ marginTop: 14 }}>
                  <button type="button" className="secondary-button" onClick={() => setTimePreference('')}>
                    Show all times of the day
                  </button>
                </div>
              </div>
            )}
            {doctorId && date && !slotsLoading && !slotsError && visibleSlots.length > 0 && (
              <>
                <p className="cell-sub" style={{ margin: '0 0 10px' }}>
                  {visibleSlots.length === slots.length
                    ? `${slots.length} available ${slots.length === 1 ? 'slot' : 'slots'} on ${date} — pick one to review it.`
                    : `${visibleSlots.length} of ${slots.length} slots on ${date} match your time preference — pick one to review it.`}
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10 }}>
                  {visibleSlots.map((slot) => {
                    const active = slot._id === selectedSlotId;
                    return (
                      <button
                        key={slot._id}
                        type="button"
                        className="secondary-button"
                        aria-pressed={active}
                        style={{
                          padding: '11px 12px',
                          ...(active
                            ? { borderColor: 'var(--teal)', background: '#eaf6f4', color: '#087e75' }
                            : {}),
                        }}
                        onClick={() => setSelectedSlotId(slot._id)}
                      >
                        {slotLabel(slot)}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            {doctorId && date && !slotsLoading && !slotsError && visibleSlots.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={aiLoading}
                  onClick={() => void findSuitableAppointment()}
                >
                  {aiLoading ? 'Finding suitable appointment…' : 'Find suitable appointment'}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {aiError && (
        <div className="form-error" role="alert" style={{ marginBottom: 12 }}>
          {aiError}
        </div>
      )}

      {aiResult && (
        <section className="panel" style={{ marginTop: 20 }}>
          <div className="panel-header">
            <div>
              <h2>
                {aiResult.mode === 'live' ? 'AI Appointment Suggestions' : 'AI unavailable — verified slots'}
              </h2>
              <p className="cell-sub">
                {aiResult.output.summary}
                {aiResult.mode === 'live' ? ` (via ${aiResult.provider}, generated ${new Date(aiResult.generatedAt).toLocaleString()})` : ''}
              </p>
            </div>
          </div>
          <div className="panel-body">
            {aiResult.output.suggestions.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <strong>Suggested slots:</strong>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10, marginTop: 8 }}>
                  {aiResult.output.suggestions.map((suggestion: any, index: number) => (
                    <div
                      key={index}
                      style={{
                        border: '1px solid var(--border)',
                        borderRadius: 'var(--radius)',
                        padding: 10,
                        background: 'var(--card)',
                      }}
                    >
                      <p style={{ margin: '0 0 6px', fontSize: 14 }}>{suggestion.text}</p>
                      {suggestion.slots?.length > 0 && (
                        <div>
                          {suggestion.slots.map((slot: Slot) => (
                            <button
                              key={slot._id}
                              type="button"
                              className="secondary-button"
                              style={{ padding: '6px 8px', fontSize: 12, width: '100%' }}
                              onClick={() => setSelectedSlotId(slot._id)}
                            >
                              Select {slotLabel(slot)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {aiResult.slots.length > 0 && aiResult.output.suggestions.length === 0 && (
              <div className="empty-state">
                <strong>Available slots:</strong>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10, marginTop: 8 }}>
                  {aiResult.slots.map((slot: Slot) => (
                    <button
                      key={slot._id}
                      type="button"
                      className="secondary-button"
                      style={{ padding: '6px 8px', fontSize: 12, width: '100%' }}
                      onClick={() => setSelectedSlotId(slot._id)}
                    >
                      {slotLabel(slot)}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {selectedSlot && selectedDoctor && (
        <section className="panel" style={{ marginTop: 20 }}>
          <div className="panel-header">
            <div>
              <h2>Review your selection</h2>
              <p>Nothing is booked yet — check the details before continuing.</p>
            </div>
          </div>
          <div className="panel-body">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16 }}>
              <div className="field" style={{ margin: 0 }}>
                <label>Date</label>
                <span className="cell-title">{date}</span>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label>Time (Asia/Dhaka)</label>
                <span className="cell-title">{slotLabel(selectedSlot)}</span>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label>Doctor</label>
                <span className="cell-title">{selectedDoctor.user?.fullName ?? selectedDoctor.doctorCode}</span>
                <span className="cell-sub">{selectedDoctor.specialty || selectedDoctor.doctorCode}</span>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label>Department</label>
                <span className="cell-title">{selectedDepartment?.name ?? '—'}</span>
              </div>
            </div>
            {bookingError && (
              <div className="form-error" role="alert" style={{ marginBottom: 12 }}>
                {bookingError}
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 12 }}>
              <div className="field" style={{ margin: 0 }}>
                <label>Appointment booking fee</label>
                <span className="cell-title">BDT 0</span>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label>Consultation fee</label>
                <span className="cell-title">
                  {selectedDoctor ? `${selectedDoctor.currency} ${(selectedDoctor.consultationFeeMinor / 100).toLocaleString()}` : '—'}
                </span>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label>Total payable</label>
                <span className="cell-title">
                  {selectedDoctor ? `${selectedDoctor.currency} ${(selectedDoctor.consultationFeeMinor / 100).toLocaleString()}` : '—'}
                </span>
              </div>
            </div>
            <p className="field-hint" style={{ marginBottom: 12 }}>
              Appointment booking is free. Consultation fees are separate and charged by the doctor.
            </p>
            <button
              type="button"
              className="primary-button"
              disabled={bookingLoading || !selectedSlotId}
              onClick={() => void bookAppointment()}
            >
              <CalendarPlus size={16} /> {bookingLoading ? 'Booking…' : 'Book appointment'}
            </button>
          </div>
        </section>
      )}
      {bookingResult && (
        <section className="panel" style={{ marginTop: 20 }}>
          <div className="panel-header">
            <div>
              <h2>Booking confirmed</h2>
              <p>Your appointment has been created.</p>
            </div>
          </div>
          <div className="panel-body">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16 }}>
              <div className="field" style={{ margin: 0 }}>
                <label>Doctor</label>
                <span className="cell-title">{bookingResult.doctor?.fullName}</span>
                <span className="cell-sub">{bookingResult.doctor?.specialty}</span>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label>Department</label>
                <span className="cell-title">{bookingResult.department?.name}</span>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label>Date</label>
                <span className="cell-title">{bookingResult.appointmentDate}</span>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label>Time (Asia/Dhaka)</label>
                <span className="cell-title">{toHospitalWallTime(bookingResult.startsAt).slice(11)} – {toHospitalWallTime(bookingResult.endsAt).slice(11)}</span>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label>Serial number</label>
                <span className="cell-title">{bookingResult.serialNumber}</span>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label>Booking reference</label>
                <span className="cell-title">{bookingResult.id}</span>
              </div>
            </div>
          </div>
        </section>
      )}
    </>
  );
}

export default function BookAppointmentPage() {
  return (
    <Suspense fallback={<div className="portal-content"><div className="empty-state">Loading booking…</div></div>}>
      <RequireRole roles={['patient']}>
        <PortalShell role="patient" title="Book Appointment">
          <BookAppointmentFlow />
        </PortalShell>
      </RequireRole>
    </Suspense>
  );
}
