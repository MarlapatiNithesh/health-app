import React, { useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { AuthShell, ErrorNote, Field, PrimaryButton } from '../auth/AuthShell';

const DRAFT = 'signup_draft';
const readDraft = () => { try { return JSON.parse(localStorage.getItem(DRAFT) || '{}'); } catch { return {}; } };
const saveDraft = (d) => { try { localStorage.setItem(DRAFT, JSON.stringify(d)); } catch { /* the draft is only a convenience */ } };

// Getting started, one small step at a time. Steps 1 and 2 make the account. The next steps (about you, goal, health access)
// follow inside the app and each is saved the moment it is done, so closing the app never loses them.
// What was typed in step 1 is kept on the phone (never the password) so the person can pick up where they stopped.
export default function SignupFlow({ onOpenScreen }) {
  const { loginWithToken } = useAuth();
  const draft = readDraft();
  const [step, setStep] = useState(draft.step === 2 ? 2 : 1);
  const [fullName, setFullName] = useState(draft.fullName || '');
  const [email, setEmail] = useState(draft.email || '');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [terms, setTerms] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const next = (e) => {
    e?.preventDefault();
    if (fullName.trim().length < 2) return setError('Please type your full name.');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Please type a correct email address, for example name@gmail.com.');
    setError(''); saveDraft({ step: 2, fullName: fullName.trim(), email: email.trim() }); setStep(2);
    return undefined;
  };

  const create = async (e) => {
    e?.preventDefault();
    if (password.length < 8) return setError('Choose a password with at least 8 letters or numbers.');
    if (!terms) return setError('Please tick the box to accept the terms.');
    setError(''); setSaving(true);
    try {
      const res = await api.signup({ email: email.trim(), password, fullName: fullName.trim(), acceptTerms: true });
      try { localStorage.removeItem(DRAFT); } catch { /* nothing to clear */ }
      await loginWithToken(res.accessToken, res.member, res.refreshToken);
      onOpenScreen?.('today');
    } catch (err) {
      setError(err?.status === 409 ? 'This email already has an account. Please sign in instead.' : (err?.message || 'Could not create the account. Please try again.'));
      setSaving(false);
    }
    return undefined;
  };

  if (step === 1) {
    return (
      <AuthShell step={1} title="Let's get you started" subtitle="Tell us your name and your email address." onBack={() => onOpenScreen?.('landing')}>
        <form onSubmit={next} className="space-y-4" noValidate>
          <Field label="Full name" icon="person" value={fullName} onChange={setFullName} placeholder="Your full name" autoComplete="name" />
          <Field label="Email address" icon="mail" type="email" value={email} onChange={setEmail} placeholder="name@gmail.com" autoComplete="email" inputMode="email" />
          <ErrorNote message={error} />
          <PrimaryButton>Next</PrimaryButton>
          <button type="button" onClick={() => onOpenScreen?.('auth')} className="w-full text-center text-sm text-neutral-500 cursor-pointer">Already have an account? <span className="font-bold text-neutral-800 underline">Sign in</span></button>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell step={2} title="Choose a password" subtitle={`For ${email}. Use at least 8 letters or numbers.`} onBack={() => { setError(''); setStep(1); }}>
      <form onSubmit={create} className="space-y-4" noValidate>
        <Field
          label="Password" icon="lock" type={show ? 'text' : 'password'} value={password} onChange={setPassword} placeholder="At least 8 characters" autoComplete="new-password"
          right={<button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} className="material-symbols-outlined text-[22px] text-neutral-400 cursor-pointer">{show ? 'visibility_off' : 'visibility'}</button>}
        />
        <button type="button" onClick={() => setTerms(!terms)} className="w-full flex items-start gap-3 text-left cursor-pointer">
          <span className={`mt-0.5 w-6 h-6 rounded-md border-2 flex items-center justify-center shrink-0 ${terms ? 'bg-[#97E432] border-[#97E432]' : 'bg-white border-neutral-300'}`}>
            {terms && <span className="material-symbols-outlined text-[18px] text-neutral-950">check</span>}
          </span>
          <span className="text-sm text-neutral-600 leading-snug">I agree to the terms and the privacy rules. My health information stays private to me.</span>
        </button>
        <ErrorNote message={error} />
        <PrimaryButton loading={saving}>Create my account</PrimaryButton>
      </form>
    </AuthShell>
  );
}
