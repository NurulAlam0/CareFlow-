"use client";

import Link from 'next/link';
import { useState } from 'react';
import { ArrowLeft, Mail } from 'lucide-react';
import { AuthCard } from '@/components/auth-card';
import { apiRequest } from '@/lib/api';

export default function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setMessage(''); setBusy(true);
    try { await apiRequest('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ identifier }) }); setMessage('If the account can be recovered, reset instructions will be sent through its verified contact method.'); }
    catch (err) { setError(err instanceof Error ? err.message : 'Password reset is not available.'); }
    finally { setBusy(false); }
  }
  return <AuthCard title="Forgot your password?" subtitle="Enter the email address or phone number associated with your account.">
    <form onSubmit={submit}>
      {error && <div className="form-error" role="alert">{error}</div>}
      {message && <div className="form-success" role="status">{message}</div>}
      <div className="field"><label htmlFor="identifier">Email address or phone number</label><input id="identifier" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="Enter your registered email or phone" required /></div>
      <button className="primary-button full-width" disabled={busy}>{busy ? 'Submitting…' : 'Request Password Reset'} <Mail size={16} /></button>
    </form>
    <p className="auth-bottom"><Link href="/auth/login" className="text-link"><ArrowLeft size={14} /> Back to Sign In</Link></p>
  </AuthCard>;
}
