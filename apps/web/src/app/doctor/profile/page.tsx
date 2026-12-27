"use client";

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Stethoscope } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { RequireRole } from '@/components/require-role';
import { apiRequest } from '@/lib/api';

type OwnDoctorProfile = {
  _id: string;
  doctorCode: string;
  user: { id: string; fullName: string; email?: string; role?: string; status?: string } | null;
  departmentIds: Array<{ _id: string; name: string; slug: string; isActive: boolean }>;
  specialty: string;
  qualifications: string[];
  consultationFeeMinor: number;
  currency: string;
  bio: string;
  profileImageUrl: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

function formatFee(minor: number, currency: string) {
  return `${(minor / 100).toFixed(2)} ${currency}`;
}

export default function DoctorProfilePage() {
  const [profile, setProfile] = useState<OwnDoctorProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest<{ doctor: OwnDoctorProfile }>('/doctors/me');
      setProfile(result.doctor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your profile.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <RequireRole roles={['doctor']}>
      <PortalShell role="doctor" title="My Profile">
        <div className="section-heading" style={{ marginTop: 0 }}>
          <div><h2>Doctor profile</h2><p>Your public-facing profile, departments and consultation fee.</p></div>
          <button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
        {loading ? <div className="empty-state">Loading profile…</div> : !profile ? (
          <div className="empty-state"><Stethoscope size={25} style={{ marginBottom: 8 }} /><strong>No doctor profile found</strong>An administrator must link a doctor profile to your account.</div>
        ) : (
          <>
            <section className="panel">
              <div className="panel-header"><div><h2>{profile.user?.fullName ?? 'Doctor'}</h2><p>{profile.doctorCode} · {profile.specialty || 'General'}</p></div>
                <span className={profile.isActive ? 'status-pill' : 'status-pill inactive'}>{profile.isActive ? 'Active' : 'Inactive'}</span>
              </div>
              <div className="panel-body">
                <div className="form-grid">
                  <div className="field"><label>Email</label><span>{profile.user?.email ?? '—'}</span></div>
                  <div className="field"><label>Account status</label><span>{profile.user?.status ?? '—'}</span></div>
                  <div className="field"><label>Specialty</label><span>{profile.specialty || '—'}</span></div>
                  <div className="field"><label>Consultation fee</label><span>{formatFee(profile.consultationFeeMinor, profile.currency)}</span></div>
                  <div className="field" style={{ gridColumn: '1 / -1' }}>
                    <label>Departments</label>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {profile.departmentIds.length === 0 ? <span>—</span> : profile.departmentIds.map((department) => (
                        <span key={department._id} className={`status-pill${department.isActive ? '' : ' inactive'}`}>{department.name}</span>
                      ))}
                    </div>
                  </div>
                  <div className="field" style={{ gridColumn: '1 / -1' }}>
                    <label>Qualifications</label>
                    <span>{profile.qualifications.length ? profile.qualifications.join(' · ') : '—'}</span>
                  </div>
                  <div className="field" style={{ gridColumn: '1 / -1' }}>
                    <label>Bio</label>
                    <span style={{ whiteSpace: 'pre-wrap' }}>{profile.bio || '—'}</span>
                  </div>
                  <div className="field"><label>Profile created</label><span>{new Date(profile.createdAt).toLocaleDateString()}</span></div>
                  <div className="field"><label>Last updated</label><span>{new Date(profile.updatedAt).toLocaleDateString()}</span></div>
                </div>
                <p className="cell-sub" style={{ marginTop: 12 }}>
                  Contact an administrator to change departments, fees or specialty — profile edits are managed from the admin workspace.
                </p>
              </div>
            </section>
          </>
        )}
      </PortalShell>
    </RequireRole>
  );
}
