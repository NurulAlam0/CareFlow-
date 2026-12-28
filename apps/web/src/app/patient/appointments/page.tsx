"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';
import { toHospitalWallTime } from '@/lib/hospital-timezone';

type Appointment = {
  id: string;
  serialNumber: number;
  status: string;
  appointmentDate: string;
  startsAt: string | null;
  endsAt: string | null;
  reason: string | null;
  queueStatus: string;
  doctor: { id: string; doctorCode: string; specialty: string | null; fullName: string | null } | null;
  department: { id: string; name: string } | null;
  patient: { id: string; patientNumber: string; fullName: string | null } | null;
};

type ListResponse = { items: Appointment[]; pagination: { page: number; limit: number; total: number; pages: number } };

function timeLabel(iso: string | null) {
  if (!iso) return '—';
  return toHospitalWallTime(iso).slice(11, 16);
}

export default function PatientAppointmentsPage() {
  const [items, setItems] = useState<Appointment[]>([]);
  const [page, setPage] = useState(1);
  const pageRef = useRef(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const loadingRef = useRef(false);

  const load = useCallback(async (p: number) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest<ListResponse>('/appointments?page=' + p + '&limit=20');
      setItems(result.items);
      setPage(result.pagination.page);
      pageRef.current = result.pagination.page;
      setTotalPages(result.pagination.pages || 1);
    } catch (e) {
      setItems([]);
      setError(e instanceof Error ? e.message : 'Failed to load appointments.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(1); }, [load]);
  useEffect(() => {
    const id = setInterval(() => { void load(pageRef.current); }, 5000);
    return () => clearInterval(id);
  }, [load, page]);

  return (
    <RequireRole roles={['patient']}>
      <PortalShell role="patient" title="My Appointments">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Appointment history</h2>
              <p>Your upcoming and past appointments.</p>
            </div>
          </div>
          <div className="panel-body">
            {loading && <div className="empty-state">Loading appointments…</div>}
            {!loading && error && (
              <div className="form-error" role="alert">
                {error}{' '}
                <button type="button" className="text-link" onClick={() => void load(page)}>Retry</button>
              </div>
            )}
            {!loading && !error && items.length === 0 && (
              <div className="empty-state">No appointments yet.</div>
            )}
            {!loading && !error && items.length > 0 && (
              <div style={{ display: 'grid', gap: 12 }}>
                {items.map((a) => (
                  <div key={a.id} className="panel" style={{ padding: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                      <strong>{a.doctor?.fullName ?? 'Doctor'} — {a.department?.name ?? '—'}</strong>
                      <span className="cell-sub">{a.status}</span>
                    </div>
                    <div className="cell-sub" style={{ marginTop: 6 }}>
                      Date: {a.appointmentDate} · Time: {timeLabel(a.startsAt)}–{timeLabel(a.endsAt)} · Serial: {a.serialNumber} · Queue: {a.queueStatus}
                    </div>
                    <div className="cell-sub">Reference: {a.id}</div>
                    <div style={{ marginTop: 10 }}>
                      <Link className="text-link" href={`/patient/appointments/${a.id}`}>Open appointment details →</Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {!loading && !error && totalPages > 1 && (
              <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                <button type="button" className="secondary-button" disabled={page <= 1} onClick={() => void load(page - 1)}>Previous</button>
                <span className="cell-sub" style={{ alignSelf: 'center' }}>Page {page} of {totalPages}</span>
                <button type="button" className="secondary-button" disabled={page >= totalPages} onClick={() => void load(page + 1)}>Next</button>
              </div>
            )}
          </div>
        </section>
      </PortalShell>
    </RequireRole>
  );
}
