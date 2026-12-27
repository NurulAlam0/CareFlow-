import { ClipboardCheck, FolderOpen, LayoutGrid, Timer } from 'lucide-react';

const ITEMS = [
  { icon: <ClipboardCheck size={22} aria-hidden="true" />, title: 'Simple Appointment Booking', body: 'Schedule consultations online in a few clear steps without unnecessary calls.' },
  { icon: <Timer size={22} aria-hidden="true" />, title: 'Real Appointment Availability', body: 'View genuine doctor consultation hours and open slots before you travel.' },
{ icon: <FolderOpen size={22} aria-hidden="true" />, title: 'Connected Patient Experience', body: 'Keep appointments, queue updates, prescriptions, and bills together in one portal.' },
  { icon: <LayoutGrid size={22} aria-hidden="true" />, title: 'Organized Hospital Operations', body: 'Structured coordination across reception, doctors, and clinical departments.' },
];

export function WhyCareFlow() {
  return (
    <section className="hf-section" id="about">
      <div className="hf-container">
        <div className="hf-section-head">
          <div>
            <h2>Why CareFlow</h2>
            <p>Built for clarity and calm coordination across patients, doctors, and hospital staff.</p>
          </div>
        </div>
        <div className="hf-why-grid">
          {ITEMS.map((item) => (
            <article key={item.title} className="hf-why-card">
              <span className="hf-why-icon">{item.icon}</span>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
