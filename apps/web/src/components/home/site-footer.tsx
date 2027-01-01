'use client';

import Link from 'next/link';

import { useDirectory } from './directory-context';

export function SiteFooter() {
  const { departments } = useDirectory();
  const topDepartments = departments.slice(0, 6);

  return (
    <footer className="hf-footer" id="contact">
      <div className="hf-container">
        <div className="hf-footer-grid">
          <div className="hf-footer-brand">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="hf-brand-mark" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <path d="M10.5 4.5H13.5V10.5H19.5V13.5H13.5V19.5H10.5V13.5H4.5V10.5H10.5V4.5Z" fill="#159A91" />
                  <path d="M12 2.5C6.753 2.5 2.5 6.753 2.5 12C2.5 17.247 6.753 21.5 12 21.5C17.247 21.5 21.5 17.247 21.5 12" stroke="#FFFFFF" strokeWidth="1.75" strokeLinecap="round" />
                </svg>
              </span>
              <span style={{ fontSize: 18, fontWeight: 800, color: 'var(--navy)', letterSpacing: '-.04em' }}>CareFlow</span>
            </div>
            <p>CareFlow is a modern Hospital Appointment Management System connecting patients, doctors, and clinical teams with clear scheduling.</p>
            <p>Global Hospital, Pahartoli, Chittagong<br />
              <a href="mailto:globalhospital@gmail.com">globalhospital@gmail.com</a><br />
              <a href="tel:+8801869852365">01869852365</a>
            </p>
          </div>
          <div className="hf-footer-col">
            <h3>Quick Links</h3>
            <ul>
              <li><a href="#top">Home</a></li>
              <li><a href="#departments">Departments</a></li>
              <li><a href="#featured-doctors">Find Doctors</a></li>
              <li><a href="#how-it-works">How It Works</a></li>
            </ul>
          </div>
          <div className="hf-footer-col">
            <h3>Departments</h3>
            <ul>
              {topDepartments.length === 0 && <li>Departments coming soon</li>}
              {topDepartments.map((department) => (
                <li key={department._id}>
                  <a href="#featured-doctors">{department.name}</a>
                </li>
              ))}
            </ul>
          </div>
          <div className="hf-footer-col">
            <h3>Patient Resources</h3>
            <ul>
              <li><Link href="/patient/book-appointment">Book Appointment</Link></li>
              <li><Link href="/auth/login">Patient Sign In</Link></li>
              <li><Link href="/auth/register">Patient Registration</Link></li>
            </ul>
          </div>
        </div>
        <div className="hf-footer-bottom">
          <span>© 2026 CareFlow. All rights reserved.</span>
          <div style={{ display: 'flex', gap: 16 }}>
            <Link href="/privacy">Privacy Policy</Link>
            <Link href="/terms">Terms of Service</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
