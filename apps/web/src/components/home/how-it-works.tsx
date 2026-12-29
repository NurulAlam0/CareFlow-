import { CalendarDays, ClipboardCheck, Users } from 'lucide-react';

const STEPS = [
  { number: '01', icon: <Users size={20} aria-hidden="true" />, title: 'Find Your Doctor', body: 'Explore departments and doctor profiles.' },
  { number: '02', icon: <CalendarDays size={20} aria-hidden="true" />, title: 'Choose Your Time', body: 'Browse genuinely available appointment slots.' },
  { number: '03', icon: <ClipboardCheck size={20} aria-hidden="true" />, title: 'Stay Connected', body: 'Track your booking, queue status and prescriptions.' },
];

export function HowItWorks() {
  return (
    <section className="hf-section" id="how-it-works" style={{ background: '#fff', borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)' }}>
      <div className="hf-container">
        <div className="hf-section-head">
          <div>
            <h2>Your Journey to Better Care, Made Simple.</h2>
            <p>Three straightforward steps from choosing a specialist to managing your visit.</p>
          </div>
        </div>
        <div className="hf-steps">
          {STEPS.map((step) => (
            <article key={step.number} className="hf-step">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span className="hf-step-num">{step.number}</span>
                <span className="hf-step-icon">{step.icon}</span>
              </div>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
            </article>
          ))}
        </div>
        <p className="hf-center hf-text-sm" style={{ marginTop: 22, color: '#087e75', fontWeight: 600 }}>
          Book your appointment for free. Payable consultation fees are handled separately through the hospital's configured payment process.
        </p>
      </div>
    </section>
  );
}
