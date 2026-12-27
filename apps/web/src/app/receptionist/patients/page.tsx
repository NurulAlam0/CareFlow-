"use client";

import { useCallback, useEffect, useState } from 'react';
import { CalendarPlus, Search, Users, X } from 'lucide-react';
import Link from 'next/link';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';
import { toHospitalWallTime } from '@/lib/hospital-timezone';

type PatientItem = {
  id: string;
  patientNumber: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  status: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  bloodGroup: string | null;
  address: { line1: string | null; city: string | null; postalCode: string | null } | null;
  emergencyContact: { name: string | null; relationship: string | null; phone: string | null } | null;
  createdAt: string;
};

type ListResponse = { items: PatientItem[]; pagination: { page: number; limit: number; total: number; pages: number } };

type PatientAppointment = {
  id: string;
  serialNumber: number;
  status: string;
  appointmentDate: string;
  startsAt: string | null;
  doctor: { fullName: string | null; doctorCode: string } | null;
  department: { name: string } | null;
};

function timeLabel(iso: string | null) {
  if (!iso) return '—';
  return toHospitalWallTime(iso).slice(11, 16);
}

export default function ReceptionistPatientsPage() {
  const [items, setItems] = useState<PatientItem[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, pages: 1 });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<PatientItem | null>(null);
  const [appointments, setAppointments] = useState<PatientAppointment[]>([]);
  const [appointmentsLoading, setAppointmentsLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ page: String(page), limit: '20' });
      if (search.trim()) query.set('search', search.trim());
      const result = await apiRequest<ListResponse>(`/patients?${query.toString()}`);
      setItems(result.items);
      setPagination(result.pagination);
    } catch (err) {
      setItems([]);
      setError(err instanceof Error ? err.message : 'Unable to load patients.');
    } finally {
      setLoading(false);
    }
  }, [search, page]);

  useEffect(() => { const timer = setTimeout(() => { void load(); }, 250); return () => clearTimeout(timer); }, [load]);

  async function openDetail(patient: PatientItem) {
    setSelected(patient);
    setAppointments([]);
    setAppointmentsLoading(true);
    try {
      const result = await apiRequest<{ items: PatientAppointment[] }>(`/appointments?patientId=${patient.id}&limit=20`);
      setAppointments(result.items);
    } catch {
      setAppointments([]);
    } finally {
      setAppointmentsLoading(false);
    }
  }

  return (
    <RequireRole roles={['receptionist']}>
      <PortalShell role="receptionist" title="Patients">
        <div className="section-heading" style={{ marginTop: 0 }}>
          <div><h2>Patients</h2><p>Find existing patients, review their visits and book appointments for them.</p></div>
          <Link className="primary-button" href="/receptionist/appointments?book=1"><CalendarPlus size={16} /> Book appointment</Link>
        </div>
        <section className="panel">
          <div className="panel-header"><div><h2>Patient search</h2><p>{pagination.total} records match</p></div></div>
          <div className="toolbar"><div className="toolbar-left">
            <div style={{ position: 'relative', width: '100%', maxWidth: 380 }}>
              <Search size={16} style={{ position: 'absolute', left: 12, top: 13, color: '#91a0a8' }} />
              <input className="search-input" style={{ paddingLeft: 38, width: '100%' }} placeholder="Search name, email, phone or patient number…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            </div>
          </div></div>
          {error && <div className="form-error" style={{ margin: '0 20px 14px' }} role="alert">{error}</div>}
          {loading ? <div className="empty-state">Loading patients…</div> : items.length === 0 ? (
            <div className="empty-state"><Users size={25} style={{ marginBottom: 8 }} /><strong>No patients found</strong>Try a different search term.</div>
          ) : (
            <>
              <div className="table-wrap"><table>
                <thead><tr><th>Patient</th><th>Contact</th><th>Date of birth</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>{items.map((p) => (
                  <tr key={p.id}>
                    <td><span className="cell-title">{p.fullName ?? 'Patient'}</span><span className="cell-sub">{p.patientNumber}</span></td>
                    <td><span className="cell-sub">{[p.email, p.phone].filter(Boolean).join(' · ') || '—'}</span></td>
                    <td><span className="cell-sub">{p.dateOfBirth ?? '—'}</span></td>
                    <td><span className={p.status === 'active' ? 'status-pill' : 'status-pill inactive'}>{p.status ?? 'unknown'}</span></td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => void openDetail(p)}>View</button>
                        <Link className="secondary-button" style={{ padding: '8px 10px' }} href={`/receptionist/appointments?book=1&patientId=${p.id}`}>Book</Link>
                      </div>
                    </td>
                  </tr>
                ))}</tbody>
              </table></div>
              <div className="toolbar" style={{ margin: 0 }}><div className="toolbar-left">
                <button className="secondary-button" disabled={pagination.page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</button>
                <span className="cell-sub">Page {pagination.page} of {pagination.pages || 1}</span>
                <button className="secondary-button" disabled={pagination.page >= pagination.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
              </div></div>
            </>
          )}
        </section>

        {selected && (
          <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
            <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="rec-patient-title">
              <div className="modal-title">
                <button onClick={() => setSelected(null)} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}><X size={18} /></button>
                <h2 id="rec-patient-title">{selected.fullName ?? 'Patient'}</h2>
                <p>{selected.patientNumber} · {selected.status ?? 'unknown'} account</p>
              </div>
              <div className="modal-content">
                <div className="form-grid">
                  <div className="field"><label>Email</label><span>{selected.email ?? '—'}</span></div>
                  <div className="field"><label>Phone</label><span>{selected.phone ?? '—'}</span></div>
                  <div className="field"><label>Date of birth</label><span>{selected.dateOfBirth ?? '—'}</span></div>
                  <div className="field"><label>Gender</label><span>{selected.gender ?? '—'}</span></div>
                  <div className="field"><label>Blood group</label><span>{selected.bloodGroup ?? '—'}</span></div>
                  <div className="field"><label>Registered</label><span>{new Date(selected.createdAt).toLocaleDateString()}</span></div>
                  <div className="field"><label>Address</label><span>{selected.address ? [selected.address.line1, selected.address.city, selected.address.postalCode].filter(Boolean).join(', ') : '—'}</span></div>
                  <div className="field"><label>Emergency contact</label><span>{selected.emergencyContact ? [selected.emergencyContact.name, selected.emergencyContact.relationship, selected.emergencyContact.phone].filter(Boolean).join(' · ') : '—'}</span></div>
                </div>
                <h3 style={{ marginTop: 16, marginBottom: 8 }}>Appointments</h3>
                {appointmentsLoading ? <div className="empty-state">Loading appointments…</div>
                  : appointments.length === 0 ? <div className="empty-state">No appointments yet.</div>
                  : (
                    <div style={{ display: 'grid', gap: 8 }}>
                      {appointments.map((a) => (
                        <div key={a.id} className="panel" style={{ padding: 10 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                            <strong>{a.appointmentDate} {timeLabel(a.startsAt)} · #{a.serialNumber}</strong>
                            <span className="status-pill">{a.status}</span>
                          </div>
                          <div className="cell-sub">{a.doctor?.fullName ?? 'Doctor'} · {a.department?.name ?? '—'}</div>
                        </div>
                      ))}
                    </div>
                  )}
              </div>
              <div className="modal-footer">
                <button type="button" className="secondary-button" onClick={() => setSelected(null)}>Close</button>
                <Link className="primary-button" href={`/receptionist/appointments?book=1&patientId=${selected.id}`}>Book appointment</Link>
              </div>
            </section>
          </div>
        )}
      </PortalShell>
    </RequireRole>
  );
}
