"use client";

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Users } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';
import { toHospitalWallTime } from '@/lib/hospital-timezone';

type Appointment = {
  id: string;
  serialNumber: number;
  status: string;
  appointmentDate: string;
  queueStatus: string;
  startsAt: string | null;
  reason: string | null;
  patient: { id: string; patientNumber: string; fullName: string | null } | null;
  department: { id: string; name: string } | null;
};

type ListResponse = { items: Appointment[]; pagination: { page: number; limit: number; total: number; pages: number } };

type PatientRow = {
  id: string;
  patientNumber: string;
  fullName: string | null;
  appointmentCount: number;
  lastVisit: string | null;
  nextVisit: string | null;
  appointments: Appointment[];
};

const TODAY = new Date().toISOString().slice(0, 10);

function timeLabel(iso: string | null) {
  if (!iso) return '—';
  return toHospitalWallTime(iso).slice(11, 16);
}

export default function DoctorPatientsPage() {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // The service scopes this list to the signed-in doctor's own profile.
      const result = await apiRequest<ListResponse>('/appointments?limit=100');
      setAppointments(result.items);
    } catch (err) {
      setAppointments([]);
      setError(err instanceof Error ? err.message : 'Unable to load patients.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const patients = useMemo<PatientRow[]>(() => {
    const byPatient = new Map<string, PatientRow>();
    for (const appointment of appointments) {
      if (!appointment.patient) continue;
      const row = byPatient.get(appointment.patient.id) ?? {
        id: appointment.patient.id,
        patientNumber: appointment.patient.patientNumber,
        fullName: appointment.patient.fullName,
        appointmentCount: 0,
        lastVisit: null,
        nextVisit: null,
        appointments: [],
      };
      row.appointmentCount += 1;
      row.appointments.push(appointment);
      if (appointment.appointmentDate < TODAY && (!row.lastVisit || appointment.appointmentDate > row.lastVisit)) {
        row.lastVisit = appointment.appointmentDate;
      }
      if (appointment.appointmentDate >= TODAY && appointment.status !== 'CANCELLED'
        && (!row.nextVisit || appointment.appointmentDate < row.nextVisit)) {
        row.nextVisit = appointment.appointmentDate;
      }
      byPatient.set(appointment.patient.id, row);
    }
    return [...byPatient.values()].sort((a, b) => (b.nextVisit ?? b.lastVisit ?? '').localeCompare(a.nextVisit ?? a.lastVisit ?? ''));
  }, [appointments]);

  return (
    <RequireRole roles={['doctor']}>
      <PortalShell role="doctor" title="Assigned Patients">
        <div className="section-heading" style={{ marginTop: 0 }}>
          <div><h2>Assigned patients</h2><p>Patients from your appointments, with visit history and next appointment.</p></div>
          <button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
        </div>
        <section className="panel">
          <div className="panel-header"><div><h2>Patients</h2><p>{patients.length} distinct patients · {appointments.length} appointments</p></div></div>
          {error && <div className="form-error" style={{ margin: '0 20px 14px' }} role="alert">{error}</div>}
          {loading ? <div className="empty-state">Loading patients…</div> : patients.length === 0 ? (
            <div className="empty-state"><Users size={25} style={{ marginBottom: 8 }} /><strong>No assigned patients yet</strong>Patients appear here once appointments are booked for you.</div>
          ) : (
            <div className="table-wrap"><table>
              <thead><tr><th>Patient</th><th>Appointments</th><th>Last visit</th><th>Next visit</th><th>Actions</th></tr></thead>
              <tbody>{patients.map((row) => (
                <tr key={row.id}>
                  <td><span className="cell-title">{row.fullName ?? 'Patient'}</span><span className="cell-sub">{row.patientNumber}</span></td>
                  <td><span className="cell-title">{row.appointmentCount}</span></td>
                  <td><span className="cell-sub">{row.lastVisit ?? '—'}</span></td>
                  <td><span className="cell-sub">{row.nextVisit ?? '—'}</span></td>
                  <td><button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => setExpanded((current) => current === row.id ? '' : row.id)}>{expanded === row.id ? 'Hide' : 'View'}</button></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          {expanded && (() => {
            const row = patients.find((patient) => patient.id === expanded);
            if (!row) return null;
            return (
              <div className="panel-body" style={{ borderTop: '1px solid var(--border)' }}>
                <h3 style={{ marginBottom: 8 }}>{row.fullName ?? 'Patient'} · {row.patientNumber}</h3>
                <div style={{ display: 'grid', gap: 8 }}>
                  {[...row.appointments].sort((a, b) => b.appointmentDate.localeCompare(a.appointmentDate)).map((a) => (
                    <div key={a.id} className="panel" style={{ padding: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <strong>{a.appointmentDate} {timeLabel(a.startsAt)} · #{a.serialNumber}</strong>
                        <span className="status-pill">{a.status}</span>
                      </div>
                      <div className="cell-sub">Queue: {a.queueStatus}{a.reason ? ` · Reason: ${a.reason}` : ''}</div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </section>
      </PortalShell>
    </RequireRole>
  );
}
