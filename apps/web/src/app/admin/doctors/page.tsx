"use client";

import { useCallback, useEffect, useState } from 'react';
import { Plus, Search, RefreshCw, Ban, CheckCircle2, Pencil, Stethoscope } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest, ApiError } from '@/lib/api';

type DoctorItem = {
  _id: string;
  doctorCode: string;
  user: { id: string; fullName: string; email?: string; role?: string; status?: string } | null;
  departmentIds: { _id: string; name: string; slug: string; isActive: boolean }[];
  specialty: string;
  qualifications: string[];
  consultationFeeMinor: number;
  currency?: string;
  bio: string;
  isActive: boolean;
};
type DoctorListResponse = { items: DoctorItem[]; pagination: { page: number; limit: number; total: number; pages: number } };
type DepartmentItem = { _id: string; name: string; isActive: boolean };
type DoctorUser = { id: string; fullName: string; email?: string; status: string };

type DoctorForm = {
  userId: string;
  departmentId: string;
  specialty: string;
  qualifications: string;
  feeBdt: string;
  bio: string;
};

const emptyForm: DoctorForm = { userId: '', departmentId: '', specialty: '', qualifications: '', feeBdt: '', bio: '' };

function formatFee(minor: number): string {
  return (minor / 100).toFixed(2);
}

export default function DoctorsPage() {
  const [items, setItems] = useState<DoctorItem[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, pages: 1 });
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [doctorUsers, setDoctorUsers] = useState<DoctorUser[]>([]);
  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [form, setForm] = useState<DoctorForm>(emptyForm);
  const [busy, setBusy] = useState(false);
  const [actionBusyId, setActionBusyId] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const query = new URLSearchParams({ limit: '20', page: String(page), includeInactive: 'true' });
      if (search.trim()) query.set('search', search.trim());
      if (departmentFilter) query.set('departmentId', departmentFilter);
      const result = await apiRequest<DoctorListResponse>(`/doctors?${query.toString()}`);
      setItems(result.items);
      setPagination(result.pagination);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to load doctors.'); }
    finally { setLoading(false); }
  }, [search, departmentFilter, page]);

  const loadReference = useCallback(async () => {
    try {
      const [deptResult, userResult] = await Promise.all([
        apiRequest<{ items: DepartmentItem[] }>('/departments?includeInactive=true&limit=100'),
        apiRequest<{ items: DoctorUser[] }>('/users?role=doctor&limit=100'),
      ]);
      setDepartments(deptResult.items);
      setDoctorUsers(userResult.items);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to load reference data.'); }
  }, []);

  useEffect(() => { void loadReference(); }, [loadReference]);
  useEffect(() => { const timer = setTimeout(() => { void load(); }, 250); return () => clearTimeout(timer); }, [load]);

  function openCreate() {
    setEditingId(''); setForm(emptyForm); setNotice(''); setError(''); setModalOpen(true);
  }

  function openEdit(doctor: DoctorItem) {
    setEditingId(doctor._id);
    setForm({
      userId: doctor.user?.id ?? '',
      departmentId: doctor.departmentIds[0]?._id ?? '',
      specialty: doctor.specialty,
      qualifications: doctor.qualifications.join('\n'),
      feeBdt: formatFee(doctor.consultationFeeMinor),
      bio: doctor.bio,
    });
    setNotice(''); setError(''); setModalOpen(true);
  }

  async function saveForm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const feeText = form.feeBdt.trim();
    const fee = Number(feeText);
    if (!/^\d+(\.\d{1,2})?$/.test(feeText) || !Number.isFinite(fee) || fee < 0) {
      setError('Consultation fee must be a non-negative amount with at most two decimal places.');
      return;
    }
    if (!form.departmentId) { setError('Select a department.'); return; }
    if (editingId && !form.specialty.trim()) { setError('Specialization is required.'); return; }
    if (!editingId && !form.userId) { setError('Select a Doctor user account to link.'); return; }

    setBusy(true); setError(''); setNotice('');
    try {
      const payload = {
        departmentIds: [form.departmentId],
        specialty: form.specialty.trim(),
        qualifications: form.qualifications.split('\n').map((line) => line.trim()).filter(Boolean),
        consultationFeeMinor: Math.round(fee * 100),
        bio: form.bio.trim(),
      };
      if (editingId) {
        await apiRequest(`/doctors/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        setNotice('Doctor profile updated.');
      } else {
        await apiRequest('/doctors', { method: 'POST', body: JSON.stringify({ ...payload, userId: form.userId }) });
        setNotice('Doctor profile created.');
      }
      setModalOpen(false);
      await load();
      void loadReference();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save the doctor profile.');
    } finally { setBusy(false); }
  }

  async function toggleActive(doctor: DoctorItem) {
    const activating = !doctor.isActive;
    const label = doctor.user?.fullName || doctor.doctorCode;
    if (!window.confirm(`${activating ? 'Activate' : 'Deactivate'} ${label}? ${activating ? '' : 'The doctor will disappear from patient-facing listings.'}`)) return;
    setActionBusyId(doctor._id); setError(''); setNotice('');
    try {
      await apiRequest(`/doctors/${doctor._id}`, { method: 'PATCH', body: JSON.stringify({ isActive: activating }) });
      setNotice(activating ? 'Doctor profile activated.' : 'Doctor profile deactivated.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update the doctor profile.');
    } finally { setActionBusyId(''); }
  }

  // Doctor users that do not yet have a profile are the linkable candidates.
  const linkedUserIds = new Set(items.map((doctor) => doctor.user?.id).filter(Boolean) as string[]);
  const linkableUsers = doctorUsers.filter((user) => !linkedUserIds.has(user.id));

  return <RequireRole roles={['admin']}><PortalShell role="admin" title="Doctor Management">
    <div className="section-heading" style={{ marginTop: 0 }}><div><h2>Doctors</h2><p>Create doctor profiles linked to Doctor accounts, assign departments and manage availability.</p></div><button className="primary-button" onClick={openCreate}><Plus size={16} /> Add Doctor Profile</button></div>
    {notice && <div className="form-success" role="status">{notice}</div>}
    <section className="panel">
      <div className="panel-header"><div><h2>Doctor Directory</h2><p>{items.length} doctor profiles in this result</p></div><button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button></div>
      <div className="toolbar"><div className="toolbar-left">
        <div style={{ position: 'relative', width: '100%', maxWidth: 380 }}>
          <Search size={16} style={{ position: 'absolute', left: 12, top: 13, color: '#91a0a8' }} />
          <input className="search-input" style={{ paddingLeft: 38, width: '100%' }} placeholder="Search doctor name or email…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <select className="search-input" value={departmentFilter} onChange={(e) => { setDepartmentFilter(e.target.value); setPage(1); }} aria-label="Department filter">
          <option value="">All departments</option>
          {departments.map((department) => <option key={department._id} value={department._id}>{department.name}{department.isActive ? '' : ' (inactive)'}</option>)}
        </select>
      </div></div>
      {error && <div className="form-error" style={{ margin: '0 20px 14px' }} role="alert">{error}</div>}
      {loading ? <div className="empty-state">Loading doctors…</div> : items.length === 0 ? <div className="empty-state"><Stethoscope size={25} style={{ marginBottom: 8 }} /><strong>No doctor profiles found</strong>Try adjusting your search or filters, or add a doctor profile.</div> : <>
        <div className="table-wrap"><table><thead><tr><th>Doctor</th><th>Department</th><th>Specialization</th><th>Fee</th><th>Status</th><th>Actions</th></tr></thead><tbody>{items.map((doctor) => <tr key={doctor._id}>
          <td><span className="cell-title">{doctor.user?.fullName ?? 'Unlinked account'}</span><span className="cell-sub">{doctor.doctorCode}{doctor.user?.email ? ` · ${doctor.user.email}` : ''}</span></td>
          <td><span className="cell-sub">{doctor.departmentIds.map((department) => department.name).join(', ') || '—'}</span></td>
          <td><span className="cell-sub">{doctor.specialty || '—'}</span></td>
          <td><span className="cell-sub">{formatFee(doctor.consultationFeeMinor)} {doctor.currency ?? 'BDT'}</span></td>
          <td><span className={doctor.isActive ? 'status-pill' : 'status-pill inactive'}>{doctor.isActive ? 'active' : 'inactive'}</span>{doctor.user && doctor.user.status !== 'active' && <span className="status-pill warning" style={{ marginLeft: 6 }}>user {doctor.user.status}</span>}</td>
          <td><span style={{ display: 'inline-flex', gap: 6 }}>
            <button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => openEdit(doctor)} disabled={actionBusyId === doctor._id}><Pencil size={14} /> Edit</button>
            <button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => void toggleActive(doctor)} disabled={actionBusyId === doctor._id}>{doctor.isActive ? <><Ban size={14} /> Deactivate</> : <><CheckCircle2 size={14} /> Activate</>}</button>
          </span></td>
        </tr>)}</tbody></table></div>
        <div className="toolbar" style={{ margin: 0 }}><div className="toolbar-left">
          <button className="secondary-button" disabled={pagination.page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</button>
          <span className="cell-sub">Page {pagination.page} of {pagination.pages}</span>
          <button className="secondary-button" disabled={pagination.page >= pagination.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
        </div></div>
      </>}
    </section>
    {modalOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setModalOpen(false); }}><section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="doctor-modal-title"><div className="modal-title"><button onClick={() => setModalOpen(false)} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}>×</button><h2 id="doctor-modal-title">{editingId ? 'Edit Doctor Profile' : 'Add Doctor Profile'}</h2><p>{editingId ? 'Update the profile details for this doctor.' : 'Link a Doctor user account to a new profile with department, specialization, fee and short profile.'}</p></div><form onSubmit={saveForm}><div className="modal-content">
      {!editingId && <div className="field"><label htmlFor="doctorUser">Linked Doctor User</label><select id="doctorUser" value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })} required><option value="">Select a Doctor account…</option>{linkableUsers.map((user) => <option key={user.id} value={user.id}>{user.fullName} ({user.email ?? 'no email'}){user.status !== 'active' ? ` — ${user.status}` : ''}</option>)}</select>{linkableUsers.length === 0 && <span className="cell-sub">All Doctor accounts already have a profile. Invite or register another Doctor first.</span>}</div>}
      <div className="field"><label htmlFor="doctorDepartment">Department</label><select id="doctorDepartment" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} required><option value="">Select a department…</option>{departments.filter((department) => department.isActive).map((department) => <option key={department._id} value={department._id}>{department.name}</option>)}</select></div>
      <div className="field"><label htmlFor="doctorSpecialty">Specialization</label><input id="doctorSpecialty" value={form.specialty} onChange={(e) => setForm({ ...form, specialty: e.target.value })} required minLength={2} maxLength={120} placeholder="e.g. Cardiology" /></div>
      <div className="field"><label htmlFor="doctorQualifications">Qualifications (one per line)</label><textarea id="doctorQualifications" value={form.qualifications} onChange={(e) => setForm({ ...form, qualifications: e.target.value })} rows={2} maxLength={1000} placeholder="MBBS, MD (Cardiology)" /></div>
      <div className="field"><label htmlFor="doctorFee">Consultation Fee (BDT)</label><input id="doctorFee" type="number" min="0" step="0.01" value={form.feeBdt} onChange={(e) => setForm({ ...form, feeBdt: e.target.value })} required placeholder="500.00" /></div>
      <div className="field"><label htmlFor="doctorBio">Short Professional Profile</label><textarea id="doctorBio" value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} rows={3} maxLength={2000} placeholder="A short professional bio shown to patients." /></div>
      {error && <div className="form-error" role="alert">{error}</div>}
    </div><div className="modal-footer"><button type="button" className="secondary-button" onClick={() => setModalOpen(false)}>Cancel</button><button type="submit" className="primary-button" disabled={busy}>{busy ? 'Saving…' : editingId ? 'Save Changes' : 'Create Profile'}</button></div></form></section></div>}
  </PortalShell></RequireRole>;
}
