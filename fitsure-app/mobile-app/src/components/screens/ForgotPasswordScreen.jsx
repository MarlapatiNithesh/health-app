import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';
import {
  AuthShell, ErrorNote, Field, PrimaryButton,
} from '../auth/AuthShell';

const RESEND_SECONDS = 30;

/** Forgot password in three steps: email, the 6-digit code from the email, then a new password. */
export default function ForgotPasswordScreen({ onDone, onBack }) {
  const [step, setStep] = useState('email'); // 'email' | 'code' | 'password' | 'done'
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => setWait((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const run = async (work) => {
    setError('');
    setLoading(true);
    try {
      await work();
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const sendCode = (e) => {
    e?.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setError('Enter the email you signed up with.');
    return run(async () => {
      await api.requestPasswordReset({ email: email.trim() });
      setCode('');
      setWait(RESEND_SECONDS);
      setStep('code');
    });
  };

  const checkCode = (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code from your email.');
    return run(async () => {
      const res = await api.verifyResetCode({ email: email.trim(), code });
      setResetToken(res.resetToken);
      setStep('password');
    });
  };

  const savePassword = (e) => {
    e.preventDefault();
    if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
      return setError('Use at least 8 characters with letters and numbers.');
    }
    if (password !== confirm) return setError('The two passwords do not match.');
    return run(async () => {
      await api.resetPassword({ resetToken, newPassword: password });
      setStep('done');
    });
  };

  if (step === 'done') {
    return (
      <AuthShell title="Password updated" subtitle="You can now sign in with your new password. Other devices were signed out.">
        <button type="button" onClick={onDone} className="w-full h-12 rounded-full bg-[#84cc16] text-[#132205] font-bold">Back to sign in</button>
      </AuthShell>
    );
  }

  if (step === 'password') {
    return (
      <AuthShell title="Choose a new password" subtitle="Pick something you have not used before." onBack={() => setStep('code')}>
        <form onSubmit={savePassword} className="space-y-4" noValidate>
          <Field label="New password" type="password" value={password} onChange={setPassword} autoComplete="new-password" placeholder="8+ characters, letters and numbers" />
          <Field label="Confirm new password" type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" placeholder="Repeat the password" />
          <ErrorNote message={error} />
          <PrimaryButton loading={loading}>Save password</PrimaryButton>
        </form>
      </AuthShell>
    );
  }

  if (step === 'code') {
    return (
      <AuthShell title="Check your email" subtitle={`We sent a 6-digit code to ${email.trim()}. It expires in 10 minutes.`} onBack={() => setStep('email')}>
        <form onSubmit={checkCode} className="space-y-4" noValidate>
          <Field
            label="6-digit code"
            value={code}
            onChange={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="123456"
          />
          <ErrorNote message={error} />
          <PrimaryButton loading={loading}>Verify code</PrimaryButton>
        </form>
        <p className="mt-6 text-center text-sm text-slate-500">
          Did not get it?{' '}
          <button type="button" disabled={wait > 0 || loading} onClick={sendCode} className="font-semibold text-[#4d7c0f] disabled:text-slate-400">
            {wait > 0 ? `Resend in ${wait}s` : 'Send a new code'}
          </button>
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Forgot your password?" subtitle="Enter your email and we will send you a code to set a new one." onBack={onBack}>
      <form onSubmit={sendCode} className="space-y-4" noValidate>
        <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" placeholder="you@example.com" />
        <ErrorNote message={error} />
        <PrimaryButton loading={loading}>Send code</PrimaryButton>
      </form>
    </AuthShell>
  );
}
