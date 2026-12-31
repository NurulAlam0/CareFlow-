"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Eye, EyeOff, ArrowRight } from 'lucide-react';
import { AuthCard } from '@/components/auth-card';
import { useAuth } from '@/providers/auth-provider';

const roleHome = { admin: '/admin/dashboard', doctor: '/doctor/dashboard', receptionist: '/receptionist/dashboard', patient: '/patient/dashboard' } as const;

const googleErrors: Record<string, string> = {
  google_not_configured: 'Google sign-in is not configured yet.',
  google_account_exists: 'An account already uses this email. Sign in with your existing email/phone and password.',
  google_email_unverified: 'Your Google account email must be verified before you can continue.',
  google_state_invalid: 'The Google sign-in request expired or could not be verified. Please try again.',
  google_cancelled: 'Google sign-in was cancelled.',
  google_failed: 'Google sign-in could not be completed. Please try again.',
};

export default function LoginPage() {
  const router = useRouter();
  const { signIn } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('error');
    if (!code) return;
    setError(googleErrors[code] ?? googleErrors.google_failed);
    window.history.replaceState({}, '', window.location.pathname);
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setBusy(true);
    try { const user = await signIn(identifier, password); router.replace(roleHome[user.role]); }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to sign in.'); }
    finally { setBusy(false); }
  }

  return <AuthCard title="Welcome back" subtitle="Sign in to continue to your secure CareFlow account.">
    <form onSubmit={submit}>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="field"><label htmlFor="identifier">Email address or phone number</label><input id="identifier" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="Enter your email or phone" required /></div>
      <div className="field"><label htmlFor="password">Password</label><div className="password-wrap"><input id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" required /><button className="password-toggle" type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></div>
      <div className="form-row"><span></span><Link href="/auth/forgot-password" className="text-link">Forgot password?</Link></div>
      <button className="primary-button full-width" disabled={busy}>{busy ? 'Signing in…' : 'Sign In'} <ArrowRight size={16} /></button>
    </form>
    <div className="auth-divider" role="separator"><span>or continue with</span></div>
    <a className="google-button" href="/api/v1/auth/google">
      <svg aria-hidden="true" viewBox="0 0 48 48" width="19" height="19">
        <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.1h6.6c3.9-3.6 6.1-8.8 6.1-15Z" />
        <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.6-5.1c-1.8 1.2-4.1 1.9-6.9 1.9-5.3 0-9.8-3.6-11.4-8.4H5.8v5.3A20 20 0 0 0 24 44Z" />
        <path fill="#FBBC05" d="M12.6 27.5a12 12 0 0 1 0-7V15H5.8a20 20 0 0 0 0 18Z" />
        <path fill="#EA4335" d="M24 12.1c3 0 5.7 1 7.8 3.1l5.9-5.9C34.1 6 29.5 4 24 4A20 20 0 0 0 5.8 15l6.8 5.3c1.6-4.8 6.1-8.2 11.4-8.2Z" />
      </svg>
      Continue with Google
    </a>
    <p className="google-note">For patient accounts. Staff accounts use their existing sign-in.</p>
    <p className="auth-bottom">New to CareFlow? <Link href="/auth/register" className="text-link">Create a patient account</Link></p>
  </AuthCard>;
}
