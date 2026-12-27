import Link from 'next/link';

export function FinalCta() {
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
          <Link className="hf-btn hf-btn-ghost" href="/auth/login">Sign In</Link>
        </div>
      </div>
    </section>
  );
}
