"use client";

import { useCallback, useEffect, useState } from 'react';
import { Plus, Search, Pencil, X, Building2, RefreshCw } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest, ApiError } from '@/lib/api';

type Department = { _id: string; name: string; slug: string; description?: string; isActive: boolean; sortOrder: number; createdAt: string };
type DepartmentResponse = { items: Department[]; pagination: { page: number; limit: number; total: number; pages: number } };

export default function DepartmentsPage() {
  const [items, setItems] = useState<Department[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Department | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const query = new URLSearchParams({ includeInactive: 'true', limit: '100' });
      if (search.trim()) query.set('search', search.trim());
      const result = await apiRequest<DepartmentResponse>(`/departments?${query.toString()}`);
      setItems(result.items);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to load departments.'); }
    finally { setLoading(false); }
  }, [search]);

  useEffect(() => { const timer = setTimeout(() => { void load(); }, 250); return () => clearTimeout(timer); }, [load]);

  function openCreate() { setEditing(null); setName(''); setDescription(''); setIsActive(true); setNotice(''); setModalOpen(true); }
  function openEdit(department: Department) { setEditing(department); setName(department.name); setDescription(department.description || ''); setIsActive(department.isActive); setNotice(''); setModalOpen(true); }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const body = { name, description, isActive };
      if (editing) await apiRequest(`/departments/${editing._id}`, { method: 'PATCH', body: JSON.stringify(body) });
      else await apiRequest('/departments', { method: 'POST', body: JSON.stringify(body) });
      setModalOpen(false); setNotice(editing ? 'Department updated successfully.' : 'Department created successfully.'); await load();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Unable to save department.';
      setError(message);
    } finally { setBusy(false); }
  }

  return <RequireRole roles={['admin']}><PortalShell role="admin" title="Department Management">
    <div className="section-heading" style={{ marginTop: 0 }}><div><h2>Departments</h2><p>Create and maintain the hospital departments used by doctor profiles and appointment booking.</p></div><button className="primary-button" onClick={openCreate}><Plus size={16} /> Add Department</button></div>
    {notice && <div className="form-success" role="status">{notice}</div>}
    <section className="panel">
      <div className="panel-header"><div><h2>Department Directory</h2><p>{items.length} department records in this result</p></div><button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button></div>
      <div className="toolbar"><div className="toolbar-left"><div style={{ position: 'relative', width: '100%', maxWidth: 380 }}><Search size={16} style={{ position: 'absolute', left: 12, top: 13, color: '#91a0a8' }} /><input className="search-input" style={{ paddingLeft: 38, width: '100%' }} placeholder="Search department name…" value={search} onChange={(e) => setSearch(e.target.value)} /></div></div></div>
      {error && <div className="form-error" style={{ margin: '0 20px 14px' }} role="alert">{error}</div>}
      {loading ? <div className="empty-state">Loading departments…</div> : items.length === 0 ? <div className="empty-state"><Building2 size={25} style={{ marginBottom: 8 }} /><strong>No departments found</strong>Create your first hospital department to get started.</div> : <>
        <div className="table-wrap has-mobile-list"><table><thead><tr><th>Department</th><th>Slug</th><th>Description</th><th>Status</th><th>Actions</th></tr></thead><tbody>{items.map((d) => <tr key={d._id}><td><span className="cell-title">{d.name}</span><span className="cell-sub">Created {new Date(d.createdAt).toLocaleDateString('en-GB')}</span></td><td>{d.slug}</td><td>{d.description || '—'}</td><td><span className={`status-pill${d.isActive ? '' : ' inactive'}`}>{d.isActive ? 'Active' : 'Inactive'}</span></td><td><button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => openEdit(d)}><Pencil size={14} /> Edit</button></td></tr>)}</tbody></table></div>
        <div className="mobile-list">{items.map((d) => <div className="mobile-row" key={d._id}><div className="mobile-row-head"><strong className="cell-title">{d.name}</strong><span className={`status-pill${d.isActive ? '' : ' inactive'}`}>{d.isActive ? 'Active' : 'Inactive'}</span></div><p>{d.description || 'No description added.'}</p><div style={{ marginTop: 10 }}><button className="secondary-button" style={{ padding: '8px 10px' }} onClick={() => openEdit(d)}><Pencil size={14} /> Edit</button></div></div>)}</div>
      </>}
    </section>
    {modalOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setModalOpen(false); }}><section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="department-modal-title"><div className="modal-title"><button onClick={() => setModalOpen(false)} aria-label="Close" style={{ float: 'right', border: 0, background: 'transparent', color: '#758391' }}><X size={18} /></button><h2 id="department-modal-title">{editing ? 'Edit Department' : 'Add New Department'}</h2><p>Use the department information that matches your CareFlow records.</p></div><form onSubmit={save}><div className="modal-content"><div className="field"><label htmlFor="departmentName">Department Name</label><input id="departmentName" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={100} placeholder="e.g. Cardiology" /></div><div className="field"><label htmlFor="departmentDescription">Description</label><textarea id="departmentDescription" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={1000} placeholder="Brief department description" /></div><div className="field"><label className="check-line"><input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} /> Department is active</label></div>{error && <div className="form-error" role="alert">{error}</div>}</div><div className="modal-footer"><button type="button" className="secondary-button" onClick={() => setModalOpen(false)}>Cancel</button><button className="primary-button" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save Changes' : 'Create Department'}</button></div></form></section></div>}
  </PortalShell></RequireRole>;
}
