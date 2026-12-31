'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth, type CareFlowRole } from '@/providers/auth-provider';

const NAV_ITEMS = [
  { href: '#top', label: 'Home' },
  { href: '#departments', label: 'Departments' },
  { href: '#featured-doctors', label: 'Find Doctors' },
  { href: '#how-it-works', label: 'How It Works' },
  { href: '#about', label: 'About Us' },
  { href: '#contact', label: 'Contact' },
];

/** Where each signed-in role lands: dashboard always, profile when it exists. */
const ACCOUNT: Record<CareFlowRole, { label: string; dashboard: string; profile?: string }> = {
  admin: { label: 'Administrator', dashboard: '/admin/dashboard' },
  doctor: { label: 'Doctor', dashboard: '/doctor/dashboard', profile: '/doctor/profile' },
  receptionist: { label: 'Receptionist', dashboard: '/receptionist/dashboard' },
  patient: { label: 'Patient portal', dashboard: '/patient/dashboard', profile: '/patient/profile' },
};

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

function DashboardIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" />
    </svg>
  );
}

function ProfileIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" />
    </svg>
  );
}

function SignOutIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="M16 17l5-5-5-5" /><path d="M21 12H9" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const { user, loading, signOut } = useAuth();
  const pathname = usePathname();
  const accountRef = useRef<HTMLDivElement>(null);

  const account = user ? ACCOUNT[user.role] : null;
  const initial = (user?.fullName || user?.email || '?').trim().slice(0, 1).toUpperCase();

  // Close the account menu on outside click and on Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  // Navigating anywhere (portal links included) should never leave a stale menu open.
  useEffect(() => { setMenuOpen(false); setOpen(false); }, [pathname]);

  async function handleSignOut() {
    setMenuOpen(false);
    setOpen(false);
    await signOut();
  }

  const signedInActions = account && user ? (
    <div className="hf-account" ref={accountRef}>
      <button
        type="button"
        className="hf-account-trigger"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls="account-menu"
        onClick={() => setMenuOpen((value) => !value)}
      >
        <span className="hf-account-avatar" aria-hidden="true">{initial}</span>
        <span className="hf-account-name hf-hide-sm">{user.fullName || user.email || 'My account'}</span>
        <span className="hf-account-caret" aria-hidden="true"><ChevronIcon /></span>
      </button>
      {menuOpen && (
        <div className="hf-account-menu" id="account-menu" role="menu">
          <div className="hf-account-summary">
            <span className="hf-account-avatar" aria-hidden="true">{initial}</span>
            <span style={{ minWidth: 0 }}>
              <strong>{user.fullName || 'CareFlow user'}</strong>
              <small>{user.email || user.phone || account.label}</small>
            </span>
          </div>
          <Link role="menuitem" href={account.dashboard} onClick={() => setMenuOpen(false)}>
            <DashboardIcon /> Dashboard
          </Link>
          {account.profile && (
            <Link role="menuitem" href={account.profile} onClick={() => setMenuOpen(false)}>
              <ProfileIcon /> My profile
            </Link>
          )}
          <div className="hf-account-divider" />
          <button type="button" role="menuitem" className="hf-account-signout" onClick={() => void handleSignOut()}>
            <SignOutIcon /> Sign out
          </button>
        </div>
      )}
    </div>
  ) : null;

  const guestActions = !loading ? (
    <>
      <Link className="hf-btn hf-btn-ghost hf-hide-sm" href="/auth/login">Sign In</Link>
      <Link className="hf-btn hf-btn-secondary hf-hide-sm" href="/auth/register">Register</Link>
    </>
  ) : (
    // Keeps the layout from flashing "Sign In" while the session restores.
    <span className="hf-skeleton hf-hide-sm" aria-hidden="true" style={{ width: 78, height: 38, borderRadius: 8 }} />
  );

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
          {signedInActions ?? guestActions}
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
            {signedInActions ? (
              <>
                <Link className="hf-btn hf-btn-secondary" href={account!.dashboard} onClick={() => setOpen(false)}>Dashboard</Link>
                {account!.profile && (
                  <Link className="hf-btn hf-btn-secondary" href={account!.profile} onClick={() => setOpen(false)}>My profile</Link>
                )}
                <button type="button" className="hf-btn hf-btn-ghost" onClick={() => void handleSignOut()}>Sign out</button>
              </>
            ) : (
              <>
                <Link className="hf-btn hf-btn-ghost" href="/auth/login" onClick={() => setOpen(false)}>Sign In</Link>
                <Link className="hf-btn hf-btn-secondary" href="/auth/register" onClick={() => setOpen(false)}>Register</Link>
              </>
            )}
            <Link className="hf-btn hf-btn-primary" href="/patient/book-appointment" onClick={() => setOpen(false)}>Book Appointment</Link>
          </div>
        </nav>
      </div>
    </header>
  );
}
