export function Hero() {
  return (
    <section className="hf-hero" id="top">
      <div className="hf-container hf-hero-grid">
        <div className="hf-hero-copy">
          <span className="hf-eyebrow">Your Health, Better Connected</span>
          <h1>Healthcare, Without the Waiting Around.</h1>
          <p>
            Find the right doctor, book an appointment, and stay connected with your care journey — all in one place.
          </p>
          <div className="hf-hero-actions">
            <a className="hf-btn hf-btn-primary" href="/patient/book-appointment">
              Book an Appointment
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </a>
            <a className="hf-btn hf-btn-secondary" href="#featured-doctors">Explore Doctors</a>
          </div>
          <p className="hf-hero-note">Simple booking. Clear schedules. Connected care.</p>
          <p className="hf-hero-note" style={{ color: '#087e75', fontWeight: 600 }}>
            Book your appointment for free. Payable consultation fees are handled separately through the hospital's configured payment process.
          </p>
        </div>
        <div className="hf-hero-media">
          <img
            className="hf-hero-img"
            src="/images/careflow-home-hero.png"
            alt="CareFlow hospital care and appointment management"
            loading="eager"
          />
          <div className="hf-floating-card">
            <div className="hf-floating-card-icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M12 2v20M2 12h20" />
              </svg>
            </div>
            <div>
              <div className="hf-floating-card-title">Find Your Doctor</div>
              <div className="hf-floating-card-sub">Appointments made simpler</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
