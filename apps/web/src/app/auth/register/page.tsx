"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Eye, EyeOff, ArrowRight } from 'lucide-react';
import { AuthCard } from '@/components/auth-card';
import { useAuth } from '@/providers/auth-provider';

export default function RegisterPage() {
  const router = useRouter();
  const { register } = useAuth();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('');
    if (!email.trim() && !phone.trim()) return setError('Enter an email address or phone number.');
    if (password !== confirmPassword) return setError('Passwords do not match.');
    if (!accepted) return setError('Please accept the Terms and Privacy Policy to continue.');
    setBusy(true);
    try { await register({ fullName, email: email || undefined, phone: phone || undefined, password }); router.replace('/patient/dashboard'); }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to create your account.'); }
    finally { setBusy(false); }
  }

  return <AuthCard title="Create your patient account" subtitle="Register with CareFlow to manage your hospital appointments.">
    <form onSubmit={submit}>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="field"><label htmlFor="fullName">Full name</label><input id="fullName" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Your full name" required minLength={2} maxLength={120} /></div>
      <div className="field"><label htmlFor="email">Email address{' '}<span className="field-hint">(if available)</span></label><input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /></div>
      <div className="field"><label htmlFor="phone">Phone number{' '}<span className="field-hint">(if available)</span></label><input id="phone" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+8801XXXXXXXXX" /></div>
      <div className="field"><label htmlFor="password">Password</label><div className="password-wrap"><input id="password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Create a password" required minLength={10} maxLength={128} /><button className="password-toggle" type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></div><span className="field-hint">Use at least 10 characters.</span></div>
      <div className="field"><label htmlFor="confirmPassword">Confirm password</label><input id="confirmPassword" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Re-enter your password" required /></div>
      <div className="field"><label className="check-line"><input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} /> I agree to the Terms of Service and Privacy Policy.</label></div>
      <button className="primary-button full-width" disabled={busy}>{busy ? 'Creating account…' : 'Create Patient Account'} <ArrowRight size={16} /></button>
    </form>
    <p className="auth-bottom">Already have an account? <Link href="/auth/login" className="text-link">Sign in</Link></p>
  </AuthCard>;
}
