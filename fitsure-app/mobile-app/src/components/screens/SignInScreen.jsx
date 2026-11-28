import React, { useState } from 'react';
import { api } from '../../services/api';
import {
  AuthShell, Divider, ErrorNote, Field, PrimaryButton,
} from '../auth/AuthShell';
import { SocialButtons } from '../auth/SocialButtons';

export function SignInScreen({ onSession, onForgot, onSignUp, onBack }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setLoading(true);
    try {
      onSession(await api.login({ email: email.trim(), password }));
    } catch (err) {
      setError(err.message || 'Could not sign in. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to see today's medicines and health summary." onBack={onBack}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" placeholder="you@example.com" />
        <Field
          label="Password"
          type={showPassword ? 'text' : 'password'}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          placeholder="Your password"
          right={(
            <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} className="text-slate-400">
              <span className="material-symbols-outlined text-[20px]">{showPassword ? 'visibility_off' : 'visibility'}</span>
            </button>
          )}
        />
        <div className="text-right">
          <button type="button" onClick={onForgot} className="text-sm font-semibold text-[#4d7c0f]">Forgot password?</button>
        </div>
        <ErrorNote message={error} />
        <PrimaryButton loading={loading}>Sign in</PrimaryButton>
      </form>

      <Divider>or</Divider>
      <SocialButtons onSession={onSession} onError={setError} disabled={loading} />

      <p className="mt-8 text-center text-sm text-slate-500">
        New here?{' '}
        <button type="button" onClick={onSignUp} className="font-semibold text-[#4d7c0f]">Create an account</button>
      </p>
    </AuthShell>
  );
}
