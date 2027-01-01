"use client";

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { AuthCard } from '@/components/auth-card';
import { apiRequest } from '@/lib/api';

export default function AcceptInvitationPage() {
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get('token') ?? '');
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('');
    if (!token) { setError('This invitation link is missing its token. Ask your administrator for a new link.'); return; }
    if (password.length < 10) { setError('Password must be at least 10 characters.'); return; }
    if (password !== confirm) { setError('Passwords do not match.'); return; }
    setBusy(true);
    try {
      await apiRequest('/auth/accept-invitation', { method: 'POST', body: JSON.stringify({ token, password }) });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept the invitation.');
    } finally { setBusy(false); }
  }

  if (done) {
    return <AuthCard title="Account activated" subtitle="Your staff account is ready. Sign in with your email and the password you just set.">
      <div className="form-success" role="status"><CheckCircle2 size={18} /> Invitation accepted successfully.</div>
      <Link href="/auth/login" className="primary-button full-width">Go to Sign In <ArrowRight size={16} /></Link>
    </AuthCard>;
  }

  return <AuthCard title="Accept your invitation" subtitle="Set a password to activate your CareFlow staff account. This link works once and expires in 24 hours.">
    <form onSubmit={submit}>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="field"><label htmlFor="password">New password</label><input id="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 10 characters" required /></div>
      <div className="field"><label htmlFor="confirm">Confirm password</label><input id="confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Repeat your password" required /></div>
      <button className="primary-button full-width" disabled={busy}>{busy ? 'Activating…' : 'Activate Account'} <ArrowRight size={16} /></button>
    </form>
    <p className="auth-switch">Already activated? <Link href="/auth/login" className="text-link">Sign in</Link></p>
  </AuthCard>;
}
