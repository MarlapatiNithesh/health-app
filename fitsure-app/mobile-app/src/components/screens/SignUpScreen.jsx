import React, { useState } from 'react';
import { api } from '../../services/api';
import {
  AuthShell, Divider, ErrorNote, Field, PrimaryButton,
} from '../auth/AuthShell';
import { SocialButtons } from '../auth/SocialButtons';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function SignUpScreen({ onSession, onSignIn, onBack }) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!fullName.trim()) return setError('Enter your name.');
    if (!EMAIL_PATTERN.test(email.trim())) return setError('Enter a valid email address.');
    if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
      return setError('Use at least 8 characters with letters and numbers.');
    }
    if (!accepted) return setError('Please accept the Terms and Privacy Policy to continue.');

    setLoading(true);
    try {
      onSession(await api.register({
        fullName: fullName.trim(), email: email.trim(), password, acceptTerms: true,
      }));
    } catch (err) {
      setError(err.message || 'Could not create your account. Please try again.');
    } finally {
      setLoading(false);
    }
    return undefined;
  };

  return (
    <AuthShell title="Create your account" subtitle="Your account is saved right away. If you stop part-way, sign in later and carry on where you left off." onBack={onBack}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Full name" value={fullName} onChange={setFullName} autoComplete="name" placeholder="Your name" />
        <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" placeholder="you@example.com" />
        <Field
          label="Password"
          type={showPassword ? 'text' : 'password'}
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          placeholder="8+ characters, letters and numbers"
          right={(
            <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} className="text-slate-400">
              <span className="material-symbols-outlined text-[20px]">{showPassword ? 'visibility_off' : 'visibility'}</span>
            </button>
          )}
        />
        <label className="flex items-start gap-3 text-sm text-slate-600">
          <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5 h-5 w-5 accent-[#84cc16]" />
          <span>I accept the Terms and the Privacy Policy, and agree that my health information is handled as described there.</span>
        </label>
        <ErrorNote message={error} />
        <PrimaryButton loading={loading}>Create account</PrimaryButton>
      </form>

      <Divider>or sign up with</Divider>
      <SocialButtons onSession={onSession} onError={setError} disabled={loading} />

      <p className="mt-8 text-center text-sm text-slate-500">
        Already have an account?{' '}
        <button type="button" onClick={onSignIn} className="font-semibold text-[#4d7c0f]">Sign in</button>
      </p>
    </AuthShell>
  );
}
