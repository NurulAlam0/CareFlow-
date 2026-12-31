'use client';

import Link from 'next/link';
import { useAuth, type CareFlowRole } from '@/providers/auth-provider';

const DASHBOARD_BY_ROLE: Record<CareFlowRole, string> = {
  admin: '/admin/dashboard',
  doctor: '/doctor/dashboard',
  receptionist: '/receptionist/dashboard',
  patient: '/patient/dashboard',
};

export function FinalCta() {
  const { user, loading } = useAuth();

  return (
    <section className="hf-cta">
      <div className="hf-container hf-cta-inner">
        <div>
          <h2>Take the Next Step in Your Healthcare Journey.</h2>
          <p>Find a doctor and book your appointment with confidence.</p>
        </div>
        <div className="hf-cta-actions">
          <Link className="hf-btn hf-btn-primary" href="/patient/book-appointment">
            Book an Appointment
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </Link>
          {loading ? (
            <span className="hf-skeleton" aria-hidden="true" style={{ width: 96, height: 40, borderRadius: 8 }} />
          ) : user ? (
            <Link className="hf-btn hf-btn-ghost" href={DASHBOARD_BY_ROLE[user.role]}>Go to Dashboard</Link>
          ) : (
            <Link className="hf-btn hf-btn-ghost" href="/auth/login">Sign In</Link>
          )}
        </div>
      </div>
    </section>
  );
}
