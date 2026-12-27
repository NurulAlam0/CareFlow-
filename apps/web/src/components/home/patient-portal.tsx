import Link from 'next/link';

export function PatientPortal() {
  return (
    <section className="hf-section" id="patient-portal" style={{ background: '#fff', borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)' }}>
      <div className="hf-container hf-portal-grid">
        <div className="hf-portal-copy">
          <span className="hf-portal-badge">CareFlow Patient Portal</span>
          <h2>Your Care Journey, All in One Place.</h2>
          <p>
            Stay informed before, during, and after your visit. View upcoming appointments, live queue serials, doctor prescriptions, and billing records from one clear dashboard.
          </p>
          <p className="hf-text-muted" style={{ fontSize: 12 }}>
            Preview only — sign in to see your own care journey.
          </p>
          <div style={{ marginTop: 8 }}>
            <Link className="hf-btn hf-btn-primary" href="/patient/dashboard">
              Explore Patient Portal
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </Link>
          </div>
        </div>
        <div className="hf-portal-preview" aria-label="Illustrative patient portal preview">
          <div className="hf-portal-preview-head">
            <span className="hf-portal-preview-title">Patient Portal Overview</span>
            <span className="hf-portal-preview-pill">Live Sync</span>
          </div>
          <div className="hf-portal-cards">
            <div className="hf-portal-card">
              <span className="hf-portal-card-label">Upcoming Appointment</span>
              <span className="hf-portal-card-title">Your next consultation</span>
              <span className="hf-portal-card-sub">Department · Date, time</span>
            </div>
            <div className="hf-portal-card">
              <span className="hf-portal-card-label">Queue Serial</span>
              <span className="hf-portal-card-value">Serial #--</span>
              <span className="hf-portal-card-sub">Checked in · Waiting in queue</span>
            </div>
            <div className="hf-portal-card">
              <span className="hf-portal-card-label">Prescriptions</span>
              <span className="hf-portal-card-title">Latest Digital Rx</span>
              <span className="hf-portal-card-sub">Issued · View &amp; print</span>
            </div>
            <div className="hf-portal-card">
              <span className="hf-portal-card-label">Bills &amp; Invoices</span>
              <span className="hf-portal-card-title">Consultation invoice</span>
              <span className="hf-portal-card-sub">Receipt ready</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
