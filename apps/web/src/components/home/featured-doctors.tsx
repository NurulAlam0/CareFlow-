'use client';

import { useMemo, useState } from 'react';

import { useDirectory } from './directory-context';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'DR';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const AVATAR_TONES = ['#173B57', '#159A91', '#006A64', '#2C5F7C', '#0B6E69', '#3B6F8E'];

function avatarTone(name: string): string {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function formatFee(minor: number, currency: string): string {
  const amount = minor / 100;
  try {
    return new Intl.NumberFormat('en-BD', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}

export function FeaturedDoctors() {
  const { doctors, departments, loading, error, departmentFilter, setDepartmentFilter, openDoctor } = useDirectory();
  const [queryDepartment, setQueryDepartment] = useState(departmentFilter);

  const filteredDoctors = useMemo(() => {
    if (departmentFilter === 'all') return doctors;
    return doctors.filter((doctor) => doctor.departmentIds.some((department) => department._id === departmentFilter));
  }, [doctors, departmentFilter]);

  const handleFilterChange = (value: string) => {
    setDepartmentFilter(value);
    setQueryDepartment(value);
  };

  return (
    <section className="hf-section" id="featured-doctors">
      <div className="hf-container">
        <div className="hf-section-head">
          <div>
            <h2>Meet Our Medical Professionals</h2>
            <p>Consult with experienced specialists across CareFlow hospital departments.</p>
          </div>
          <select
            aria-label="Filter doctors by department"
            className="hf-btn hf-btn-secondary"
            value={departmentFilter}
            onChange={(event) => handleFilterChange(event.target.value)}
            style={{ padding: '8px 12px', fontWeight: 500 }}
          >
            <option value="all">All Departments</option>
            {departments.map((department) => (
              <option key={department._id} value={department._id}>{department.name}</option>
            ))}
          </select>
        </div>
        {error && <div className="hf-error">{error}</div>}
        {loading && (
          <div className="hf-doctors-grid">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="hf-doctor-card">
                <div className="hf-skeleton" style={{ height: 180 }} />
              </div>
            ))}
          </div>
        )}
        {!loading && filteredDoctors.length === 0 && (
          <div className="hf-empty">
            <strong>No doctors available in this department yet</strong>
            {departmentFilter !== 'all'
              ? 'Try another department or clear the filter to view all doctors.'
              : 'Doctors will appear here once they are configured by the hospital.'}
            {departmentFilter !== 'all' && (
              <div style={{ marginTop: 12 }}>
                <button type="button" className="hf-btn hf-btn-secondary" onClick={() => handleFilterChange('all')}>View all doctors</button>
              </div>
            )}
          </div>
        )}
        {!loading && filteredDoctors.length > 0 && (
          <div className="hf-doctors-grid">
            {filteredDoctors.map((doctor) => {
              const name = doctor.user?.fullName ?? doctor.doctorCode;
              const departmentName = doctor.departmentIds.map((department) => department.name).join(', ') || 'Department';
              return (
                <article key={doctor._id} className="hf-doctor-card">
                  <div className="hf-doctor-top" style={{ flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 12 }}>
                    {doctor.profileImageUrl ? (
                      <img
                        src={doctor.profileImageUrl}
                        alt={name}
                        style={{ width: 120, height: 120, borderRadius: '50%', objectFit: 'cover', border: '3px solid #fff', boxShadow: '0 4px 12px rgba(23,59,87,.12)' }}
                      />
                    ) : (
                      <div className="hf-avatar" style={{ background: avatarTone(name), width: 120, height: 120, fontSize: 32 }} aria-hidden="true">
                        {initials(name)}
                      </div>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <p className="hf-doctor-dept">{departmentName}</p>
                      <h3 className="hf-doctor-name">{name}</h3>
                      <p className="hf-doctor-spec">{doctor.specialty || 'General consultation'}</p>
                    </div>
                  </div>
                  <div className="hf-doctor-body">
                    <p className="hf-doctor-meta">
                      {doctor.qualifications.length > 0
                        ? doctor.qualifications.join(', ')
                        : 'Qualifications available on request.'}
                    </p>
                    {doctor.bio && <p className="hf-doctor-meta">{doctor.bio}</p>}
                    <div className="hf-doctor-fee">
                      <div>
                        <strong>{formatFee(doctor.consultationFeeMinor, doctor.currency)}</strong>
                        <span>Consultation fee</span>
                      </div>
                    </div>
                    <div className="hf-doctor-actions">
                      <button type="button" className="hf-btn hf-btn-secondary" onClick={() => openDoctor(doctor)}>
                        View Profile
                      </button>
                      <a
                        className="hf-btn hf-btn-primary"
                        href={`/patient/book-appointment?doctor=${encodeURIComponent(doctor._id)}&department=${encodeURIComponent(doctor.departmentIds[0]?._id ?? '')}`}
                      >
                        Book
                      </a>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
