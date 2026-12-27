'use client';

import { useEffect } from 'react';

import Link from 'next/link';

import { toHospitalWallTime } from '@/lib/hospital-timezone';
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

export function DoctorModal() {
  const { modalDoctor, closeDoctor } = useDirectory();

  useEffect(() => {
    if (!modalDoctor) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') closeDoctor();
    }
    document.addEventListener('keydown', handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [modalDoctor, closeDoctor]);

  if (!modalDoctor) return null;

  const name = modalDoctor.user?.fullName ?? modalDoctor.doctorCode;
  const departments = modalDoctor.departmentIds.map((department) => department.name).join(', ') || '—';
  const bookDepartment = modalDoctor.departmentIds[0]?._id ?? '';
  const today = toHospitalWallTime(new Date()).slice(0, 10);
  const bookHref = `/patient/book-appointment?doctor=${encodeURIComponent(modalDoctor._id)}${bookDepartment ? `&department=${encodeURIComponent(bookDepartment)}` : ''}&date=${encodeURIComponent(today)}`;

  return (
    <div className="hf-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="doctor-modal-name" onClick={closeDoctor}>
      <div className="hf-modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="hf-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {modalDoctor.profileImageUrl ? (
              <img
                src={modalDoctor.profileImageUrl}
                alt={name}
                style={{ width: 80, height: 80, borderRadius: '50%', objectFit: 'cover', border: '2px solid var(--border)' }}
              />
            ) : (
              <div className="hf-avatar" style={{ background: avatarTone(name), width: 80, height: 80, fontSize: 24 }} aria-hidden="true">
                {initials(name)}
              </div>
            )}
            <div>
              <h3 id="doctor-modal-name">{name}</h3>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--teal-dark)', fontWeight: 600 }}>{departments}</p>
            </div>
          </div>
          <button type="button" className="hf-modal-close" aria-label="Close doctor profile" onClick={closeDoctor}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="hf-modal-section">
          <div><strong>Specialty:</strong> <span>{modalDoctor.specialty || 'General consultation'}</span></div>
          <div><strong>Qualification:</strong> <span>{modalDoctor.qualifications.length ? modalDoctor.qualifications.join(', ') : 'Available on request'}</span></div>
          <div><strong>Department:</strong> <span>{departments}</span></div>
          <div><strong>Consultation fee:</strong> <span>{formatFee(modalDoctor.consultationFeeMinor, modalDoctor.currency)}</span></div>
        </div>
        {modalDoctor.bio && (
          <p style={{ margin: 0, fontSize: 13, color: 'var(--secondary-text)', lineHeight: 1.6 }}>{modalDoctor.bio}</p>
        )}
        <div className="hf-modal-actions">
          <button type="button" className="hf-btn hf-btn-secondary" onClick={closeDoctor}>Close</button>
          <Link className="hf-btn hf-btn-primary" href={bookHref} onClick={closeDoctor}>Book Appointment</Link>
        </div>
      </div>
    </div>
  );
}
