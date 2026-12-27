'use client';

import Link from 'next/link';
import { useState } from 'react';

const NAV_ITEMS = [
  { href: '#top', label: 'Home' },
  { href: '#departments', label: 'Departments' },
  { href: '#featured-doctors', label: 'Find Doctors' },
  { href: '#how-it-works', label: 'How It Works' },
  { href: '#about', label: 'About Us' },
  { href: '#contact', label: 'Contact' },
];

function MenuIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function BrandMark() {
  return (
    <span className="hf-brand-mark" aria-hidden="true">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
        <path d="M10.5 4.5H13.5V10.5H19.5V13.5H13.5V19.5H10.5V13.5H4.5V10.5H10.5V4.5Z" fill="#159A91" />
        <path d="M12 2.5C6.753 2.5 2.5 6.753 2.5 12C2.5 17.247 6.753 21.5 12 21.5C17.247 21.5 21.5 17.247 21.5 12" stroke="#FFFFFF" strokeWidth="1.75" strokeLinecap="round" />
      </svg>
    </span>
  );
}

export function SiteHeader() {
  const [open, setOpen] = useState(false);

  return (
    <header className="hf-header">
      <div className="hf-container hf-nav-inner">
        <a className="hf-brand" href="#top" onClick={() => setOpen(false)}>
          <BrandMark />
          CareFlow
        </a>
        <nav className="hf-nav" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => (
            <a key={item.href} href={item.href}>{item.label}</a>
          ))}
        </nav>
        <div className="hf-nav-actions">
          <Link className="hf-btn hf-btn-ghost hf-hide-sm" href="/auth/login">Sign In</Link>
          <Link className="hf-btn hf-btn-secondary hf-hide-sm" href="/auth/register">Register</Link>
          <Link className="hf-btn hf-btn-primary hf-hide-sm" href="/patient/book-appointment">Book Appointment</Link>
          <button
            type="button"
            className="hf-menu-btn"
            aria-label="Toggle navigation menu"
            aria-expanded={open}
            aria-controls="mobile-nav"
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <CloseIcon /> : <MenuIcon />}
          </button>
        </div>
      </div>
      <div id="mobile-nav" className="hf-mobile-nav" hidden={!open}>
        <nav aria-label="Mobile navigation">
          {NAV_ITEMS.map((item) => (
            <a key={item.href} href={item.href} onClick={() => setOpen(false)}>{item.label}</a>
          ))}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <Link className="hf-btn hf-btn-ghost" href="/auth/login" onClick={() => setOpen(false)}>Sign In</Link>
            <Link className="hf-btn hf-btn-secondary" href="/auth/register" onClick={() => setOpen(false)}>Register</Link>
            <Link className="hf-btn hf-btn-primary" href="/patient/book-appointment" onClick={() => setOpen(false)}>Book Appointment</Link>
          </div>
        </nav>
      </div>
    </header>
  );
}
