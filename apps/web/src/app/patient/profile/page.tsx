"use client";

import { useCallback, useEffect, useState } from 'react';
import { Save, RotateCcw } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest, ApiError } from '@/lib/api';

type ProfileUser = { id: string; fullName: string; email?: string; phone?: string; role: string; status: string };
type PatientProfile = {
  patientNumber: string;
  dateOfBirth: string | null;
  gender: string | null;
  bloodGroup: string | null;
  address: { line1: string | null; city: string | null; postalCode: string | null } | null;
  emergencyContact: { name: string | null; relationship: string | null; phone: string | null } | null;
};
type MeResponse = { user: ProfileUser; profile: PatientProfile | null };

type ProfileForm = {
  phone: string;
  dateOfBirth: string;
  gender: string;
  bloodGroup: string;
  line1: string;
  city: string;
  postalCode: string;
  emergencyName: string;
  emergencyRelationship: string;
  emergencyPhone: string;
};

const emptyForm: ProfileForm = {
  phone: '', dateOfBirth: '', gender: '', bloodGroup: '', line1: '', city: '', postalCode: '',
  emergencyName: '', emergencyRelationship: '', emergencyPhone: '',
};

function formFromProfile(profile: PatientProfile | null, phone?: string): ProfileForm {
  if (!profile) return { ...emptyForm, phone: phone ?? '' };
  return {
    phone: phone ?? '',
    dateOfBirth: profile.dateOfBirth ? profile.dateOfBirth.slice(0, 10) : '',
    gender: profile.gender ?? '',
    bloodGroup: profile.bloodGroup ?? '',
    line1: profile.address?.line1 ?? '',
    city: profile.address?.city ?? '',
    postalCode: profile.address?.postalCode ?? '',
    emergencyName: profile.emergencyContact?.name ?? '',
    emergencyRelationship: profile.emergencyContact?.relationship ?? '',
    emergencyPhone: profile.emergencyContact?.phone ?? '',
  };
}

export default function PatientProfilePage() {
  const [user, setUser] = useState<ProfileUser | null>(null);
  const [profile, setProfile] = useState<PatientProfile | null>(null);
  const [form, setForm] = useState<ProfileForm>(emptyForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const result = await apiRequest<MeResponse>('/patients/me');
      setUser(result.user);
      setProfile(result.profile);
      setForm(formFromProfile(result.profile, result.user.phone));
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to load your profile.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function resetForm() {
    setForm(formFromProfile(profile, user?.phone));
    setError(''); setNotice('');
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setError(''); setNotice('');
    try {
      const hasAddress = Boolean(form.line1.trim() || form.city.trim() || form.postalCode.trim());
      const hasEmergency = Boolean(form.emergencyName.trim() || form.emergencyRelationship.trim() || form.emergencyPhone.trim());
      const payload = {
        phone: form.phone.trim() || null,
        dateOfBirth: form.dateOfBirth || null,
        gender: form.gender || null,
        bloodGroup: form.bloodGroup || null,
        address: hasAddress
          ? { line1: form.line1.trim() || null, city: form.city.trim() || null, postalCode: form.postalCode.trim() || null }
          : null,
        emergencyContact: hasEmergency
          ? { name: form.emergencyName.trim() || null, relationship: form.emergencyRelationship.trim() || null, phone: form.emergencyPhone.trim() || null }
          : null,
      };
      const result = await apiRequest<MeResponse>('/patients/me', { method: 'PATCH', body: JSON.stringify(payload) });
      setUser(result.user);
      setProfile(result.profile);
      setForm(formFromProfile(result.profile, result.user.phone));
      setNotice('Profile saved successfully.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save your profile.');
    } finally { setSaving(false); }
  }

  return <RequireRole roles={['patient']}><PortalShell role="patient" title="My Profile">
    <div className="section-heading" style={{ marginTop: 0 }}><div><h2>My Profile</h2><p>Keep your personal details and emergency contact up to date.</p></div></div>
    {notice && <div className="form-success" role="status">{notice}</div>}
    {error && !notice && <div className="form-error" role="alert">{error}</div>}
    {loading ? <section className="panel"><div className="empty-state">Loading your profile…</div></section>
      : !user ? <section className="panel"><div className="empty-state"><strong>Unable to load your profile</strong>Please try again in a moment.</div></section>
      : !profile ? <section className="panel"><div className="empty-state"><strong>No profile record yet</strong>Your account exists but has no patient profile record. Please contact the front desk so your profile can be created.</div></section>
      : <>
      <section className="panel">
        <div className="panel-header"><div><h2>Account Information</h2><p>Managed by CareFlow — contact the front desk to change these details.</p></div><span className="status-pill">{profile.patientNumber}</span></div>
        <div className="panel-body">
          <div className="form-grid">
            <div className="field"><label htmlFor="profileName">Full Name</label><input id="profileName" value={user.fullName} readOnly /></div>
            <div className="field"><label htmlFor="profileEmail">Email</label><input id="profileEmail" value={user.email ?? '—'} readOnly /></div>
            <div className="field"><label htmlFor="profilePhone">Phone</label><input id="profilePhone" value={user.phone ?? '—'} readOnly /></div>
            <div className="field"><label htmlFor="profileNumber">Patient ID</label><input id="profileNumber" value={profile.patientNumber} readOnly /></div>
          </div>
        </div>
      </section>
      <section className="panel" style={{ marginTop: 20 }}>
        <div className="panel-header"><div><h2>Personal &amp; Contact Details</h2><p>All fields are optional; leave a value empty to clear it.</p></div></div>
        <form onSubmit={save}>
          <div className="panel-body">
            <div className="form-grid">
              <div className="field"><label htmlFor="contactPhone">Phone Number</label><input id="contactPhone" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={25} placeholder="e.g. 01XXXXXXXXX" /></div>
              <div className="field"><label htmlFor="dob">Date of Birth</label><input id="dob" type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} /></div>
              <div className="field"><label htmlFor="gender">Gender</label><select id="gender" value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}><option value="">Not specified</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option><option value="undisclosed">Undisclosed</option></select></div>
              <div className="field"><label htmlFor="bloodGroup">Blood Group</label><select id="bloodGroup" value={form.bloodGroup} onChange={(e) => setForm({ ...form, bloodGroup: e.target.value })}><option value="">Not specified</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((group) => <option key={group} value={group}>{group}</option>)}</select></div>
              <div className="field"><label htmlFor="addressLine1">Address Line</label><input id="addressLine1" value={form.line1} onChange={(e) => setForm({ ...form, line1: e.target.value })} maxLength={200} placeholder="House, street, area" /></div>
              <div className="field"><label htmlFor="city">City</label><input id="city" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} maxLength={100} /></div>
              <div className="field"><label htmlFor="postalCode">Postal Code</label><input id="postalCode" value={form.postalCode} onChange={(e) => setForm({ ...form, postalCode: e.target.value })} maxLength={20} /></div>
              <div className="field"><label htmlFor="emergencyName">Emergency Contact Name</label><input id="emergencyName" value={form.emergencyName} onChange={(e) => setForm({ ...form, emergencyName: e.target.value })} maxLength={120} /></div>
              <div className="field"><label htmlFor="emergencyRelationship">Relationship</label><input id="emergencyRelationship" value={form.emergencyRelationship} onChange={(e) => setForm({ ...form, emergencyRelationship: e.target.value })} maxLength={60} placeholder="e.g. Spouse" /></div>
              <div className="field"><label htmlFor="emergencyPhone">Emergency Contact Phone</label><input id="emergencyPhone" value={form.emergencyPhone} onChange={(e) => setForm({ ...form, emergencyPhone: e.target.value })} maxLength={30} /></div>
            </div>
            {error && <div className="form-error" role="alert">{error}</div>}
          </div>
          <div className="panel-header form-actions" style={{ borderTop: '1px solid var(--border)', borderBottom: 0, paddingTop: 14, paddingBottom: 14 }}>
            <button type="button" className="secondary-button" onClick={resetForm} disabled={saving}><RotateCcw size={15} /> Cancel</button>
            <button type="submit" className="primary-button" disabled={saving}>{saving ? 'Saving…' : <><Save size={15} /> Save Changes</>}</button>
          </div>
        </form>
      </section>
    </>}
  </PortalShell></RequireRole>;
}
