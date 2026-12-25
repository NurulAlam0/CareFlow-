"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Eye, EyeOff, ArrowRight } from 'lucide-react';
import { AuthCard } from '@/components/auth-card';
import { useAuth } from '@/providers/auth-provider';

const roleHome = { admin: '/admin/dashboard', doctor: '/doctor/dashboard', receptionist: '/receptionist/dashboard', patient: '/patient/dashboard' } as const;

export default function LoginPage() {
  const router = useRouter();
  const { signIn } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
    <p className="auth-bottom">New to CareFlow? <Link href="/auth/register" className="text-link">Create a patient account</Link></p>
  </AuthCard>;
}
