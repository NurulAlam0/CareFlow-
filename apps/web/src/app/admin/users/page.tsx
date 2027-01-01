"use client";

import { useCallback, useEffect, useState } from 'react';
import { Plus, Search, RefreshCw, Ban, CheckCircle2, Users as UsersIcon } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest, ApiError } from '@/lib/api';

type UserItem = { id: string; fullName: string; email?: string; phone?: string; role: string; status: string; avatarUrl?: string; patientNumber?: string };
type UserListResponse = { items: UserItem[]; pagination: { page: number; limit: number; total: number; pages: number } };

type RoleFilter = 'all' | 'admin' | 'doctor' | 'receptionist' | 'patient';
type StatusFilter = 'all' | 'active' | 'suspended' | 'invited';

export default function UsersPage() {
  const [items, setItems] = useState<UserItem[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, pages: 1 });
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [inviteFullName, setInviteFullName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'doctor' | 'receptionist'>('doctor');
  const [busy, setBusy] = useState(false);
  const [actionBusyId, setActionBusyId] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const query = new URLSearchParams({ limit: '20', page: String(page) });
      if (search.trim()) query.set('search', search.trim());
      if (roleFilter !== 'all') query.set('role', roleFilter);
      if (statusFilter !== 'all') query.set('status', statusFilter);
      const result = await apiRequest<UserListResponse>(`/users?${query.toString()}`);
      setItems(result.items);
      setPagination(result.pagination);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to load users.'); }
    finally { setLoading(false); }
  }, [search, roleFilter, statusFilter, page]);

  useEffect(() => { const timer = setTimeout(() => { void load(); }, 250); return () => clearTimeout(timer); }, [load]);

  function openInvite() {
    setInviteFullName(''); setInviteEmail(''); setInviteRole('doctor'); setNotice(''); setModalOpen(true);
  }

  async function saveInvite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const result = await apiRequest<{ user: UserItem; invitation?: { previewToken?: string } }>('/users', { method: 'POST', body: JSON.stringify({ fullName: inviteFullName, email: inviteEmail, role: inviteRole }) });
      setModalOpen(false);
      // The Admin shares this single-use link with the invitee, who sets
      // their own password on the accept page. Expires in 24 hours.
      const preview = result.invitation?.previewToken;
      setNotice(preview
        ? `Invitation created for ${result.user.email}. Share this link with them (single-use, expires in 24h): ${window.location.origin}/auth/accept-invitation?token=${preview}`
        : 'Invitation created. The invited staff member will set a password after accepting the invitation.');
      await load();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Unable to send invitation.';
      setError(message);
    } finally { setBusy(false); }
  }

  async function resendInvite(user: UserItem) {
    setActionBusyId(user.id); setError(''); setNotice('');
    try {
      const result = await apiRequest<{ invitation?: { previewToken?: string } }>(`/users/${user.id}/resend-invitation`, { method: 'POST' });
      const preview = result.invitation?.previewToken;
      setNotice(preview
        ? `New invitation link for ${user.email} (single-use, expires in 24h): ${window.location.origin}/auth/accept-invitation?token=${preview}`
        : 'Invitation link renewed.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to renew the invitation link.');
    } finally { setActionBusyId(''); }
  }

  async function toggleStatus(user: UserItem) {
    if (!window.confirm(user.status === 'active' ? `Suspend ${user.fullName}?` : `Reactivate ${user.fullName}?`)) return;
    setActionBusyId(user.id); setError(''); setNotice('');
    try {
      await apiRequest(`/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ status: user.status === 'active' ? 'suspended' : 'active' }) });
      setNotice(user.status === 'active' ? 'User suspended.' : 'User reactivated.');
      await load();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Unable to update the user.';
      setError(message);
    } finally { setActionBusyId(''); }
  }

  function statusPillClass(status: string) {
    if (status === 'active') return 'status-pill';
    if (status === 'suspended') return 'status-pill inactive';
    return 'status-pill warning';
  }

  return <RequireRole roles={['admin']}><PortalShell role="admin" title="User Management">
    <div className="section-heading" style={{ marginTop: 0 }}><div><h2>Users</h2><p>Invite staff accounts and manage active, suspended and invited users.</p></div><button className="primary-button" onClick={openInvite}><Plus size={16} /> Invite Staff</button></div>
    {notice && <div className="form-success" role="status">{notice}</div>}
    <section className="panel">
      <div className="panel-header"><div><h2>Staff Directory</h2><p>{items.length} user records in this result</p></div><button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button></div>
      <div className="toolbar"><div className="toolbar-left">
        <div style={{ position: 'relative', width: '100%', maxWidth: 380 }}>
          <Search size={16} style={{ position: 'absolute', left: 12, top: 13, color: '#91a0a8' }} />
          <input className="search-input" style={{ paddingLeft: 38, width: '100%' }} placeholder="Search name or email…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <select className="search-input" value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value as RoleFilter); setPage(1); }} aria-label="Role filter">
          <option value="all">All roles</option>
          <option value="admin">Admin</option>
          <option value="doctor">Doctor</option>
          <option value="receptionist">Receptionist</option>
          <option value="patient">Patient</option>
        </select>
        <select className="search-input" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as StatusFilter); setPage(1); }} aria-label="Status filter">
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="invited">Invited</option>
        </select>
      </div></div>
      {error && <div className="form-error" style={{ margin: '0 20px 14px' }} role="alert">{error}</div>}
      {loading ? <div className="empty-state">Loading users…</div> : items.length === 0 ? <div className="empty-state"><UsersIcon size={25} style={{ marginBottom: 8 }} /><strong>No users found</strong>Try adjusting your search or filters.</div> : <>
        <div className="table-wrap"><table><thead><tr><th>User</th><th>Contact</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>{items.map((u) => <tr key={u.id}><td><span className="cell-title">{u.fullName}</span><span className="cell-sub">{u.patientNumber ? `ID ${u.patientNumber}` : 'Staff account'}</span></td><td><span className="cell-sub">{u.email || u.phone || '—'}</span></td><td><span className="status-pill">{u.role}</span></td><td><span className={statusPillClass(u.status)}>{u.status}</span></td><td>{u.status === 'invited' ? <button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => void resendInvite(u)} disabled={actionBusyId === u.id}>New invitation link</button> : <button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => void toggleStatus(u)} disabled={actionBusyId === u.id}>{u.status === 'active' ? <><Ban size={14} /> Suspend</> : <><CheckCircle2 size={14} /> Reactivate</>}</button>}</td></tr>)}</tbody></table></div>
        <div className="toolbar" style={{ margin: 0 }}><div className="toolbar-left">
          <button className="secondary-button" disabled={pagination.page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</button>
          <span className="cell-sub">Page {pagination.page} of {pagination.pages}</span>
          <button className="secondary-button" disabled={pagination.page >= pagination.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
        </div></div>
      </>}
    </section>
    {modalOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setModalOpen(false); }}><section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="invite-modal-title"><div className="modal-title"><button onClick={() => setModalOpen(false)} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}>×</button><h2 id="invite-modal-title">Invite Staff</h2><p>Invite a new Doctor or Receptionist. The account stays inactive (invited) until the person accepts the invitation link.</p></div><form onSubmit={saveInvite}><div className="modal-content">
        <div className="field"><label htmlFor="inviteFullName">Full Name</label><input id="inviteFullName" value={inviteFullName} onChange={(e) => setInviteFullName(e.target.value)} required minLength={2} maxLength={120} /></div>
        <div className="field"><label htmlFor="inviteEmail">Email</label><input id="inviteEmail" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} required /></div>
        <div className="field"><label htmlFor="inviteRole">Role</label><select id="inviteRole" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as 'doctor' | 'receptionist')}><option value="doctor">Doctor</option><option value="receptionist">Receptionist</option></select></div>
        {error && <div className="form-error" role="alert">{error}</div>}
      </div><div className="modal-footer"><button type="button" className="secondary-button" onClick={() => setModalOpen(false)}>Cancel</button><button type="submit" className="primary-button" disabled={busy}>{busy ? 'Sending…' : 'Send Invitation'}</button></div></form></section></div>}
  </PortalShell></RequireRole>;
}
