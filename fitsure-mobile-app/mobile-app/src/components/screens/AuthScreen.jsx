import React, { useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { AuthShell, ErrorNote, Field, PrimaryButton } from '../auth/AuthShell';

// Sign in: email and password, nothing else.
export function AuthScreen({ onOpenScreen }) {
  const { loginWithToken } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const signIn = async (e) => {
    e?.preventDefault();
    if (!email.trim()) return setError('Please type your email address.');
    if (!password) return setError('Please type your password.');
    setError(''); setLoading(true);
    try {
      let res;
      try { res = await api.login(email.trim(), password); } catch (apiErr) {
        if (apiErr?.status === 401 || apiErr?.status === 400) throw new Error('The email or password is not correct. Please try again.');
        throw new Error('Could not reach FitSure. Check your internet and try again.');
      }
      if (!res?.accessToken || !res?.member) throw new Error('Sign-in did not work. Please try again.');
      await loginWithToken(res.accessToken, res.member, res.refreshToken);
      // AuthContext + App.jsx useEffect automatically transition to the home tab once authenticated.
    } catch (err) {
      setError(err.message || 'Could not sign in.');
      setLoading(false);
    }
    return undefined;
  };

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to see your health records." onBack={() => onOpenScreen?.('landing')}>
      <form onSubmit={signIn} className="space-y-4" noValidate>
        <Field label="Email address" icon="mail" type="email" value={email} onChange={setEmail} placeholder="name@gmail.com" autoComplete="email" inputMode="email" />
        <Field
          label="Password" icon="lock" type={show ? 'text' : 'password'} value={password} onChange={setPassword} placeholder="Your password" autoComplete="current-password"
          right={<button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} className="material-symbols-outlined text-[22px] text-neutral-400 cursor-pointer">{show ? 'visibility_off' : 'visibility'}</button>}
        />
        <button type="button" onClick={() => onOpenScreen?.('forgot_password')} className="text-sm font-bold text-[#4d7c0f] underline cursor-pointer">Forgot your password?</button>
        <ErrorNote message={error} />
        <PrimaryButton loading={loading}>Sign in</PrimaryButton>
        <button type="button" onClick={() => onOpenScreen?.('signup_dedicated')} className="w-full text-center text-sm text-neutral-500 cursor-pointer">New here? <span className="font-bold text-neutral-800 underline">Create an account</span></button>
      </form>
    </AuthShell>
  );
}
