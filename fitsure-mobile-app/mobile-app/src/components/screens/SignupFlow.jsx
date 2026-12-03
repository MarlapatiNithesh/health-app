import React, { useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { AuthShell, ErrorNote, Field, PrimaryButton } from '../auth/AuthShell';

const DRAFT = 'signup_draft';
const readDraft = () => { try { return JSON.parse(localStorage.getItem(DRAFT) || '{}'); } catch { return {}; } };
const saveDraft = (d) => { try { localStorage.setItem(DRAFT, JSON.stringify(d)); } catch { /* the draft is only a convenience */ } };

// Getting started, one small step at a time. Supports both Patient accounts and Guardian-only Caregiver accounts.
export default function SignupFlow({ onOpenScreen }) {
  const { loginWithToken } = useAuth();
  const draft = readDraft();
  const [step, setStep] = useState(draft.step === 2 ? 2 : 1);
  const [primaryRole, setPrimaryRole] = useState(draft.primaryRole === 'guardian' ? 'guardian' : 'patient');
  const [fullName, setFullName] = useState(draft.fullName || '');
  const [email, setEmail] = useState(draft.email || '');
  const [phone, setPhone] = useState(draft.phone || '');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [terms, setTerms] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const next = (e) => {
    e?.preventDefault();
    if (fullName.trim().length < 2) return setError('Please type your full name.');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Please type a correct email address, for example name@gmail.com.');
    setError('');
    saveDraft({ step: 2, primaryRole, fullName: fullName.trim(), email: email.trim(), phone: phone.trim() });
    setStep(2);
    return undefined;
  };

  const create = async (e) => {
    e?.preventDefault();
    if (password.length < 8) return setError('Choose a password with at least 8 letters or numbers.');
    if (!terms) return setError('Please tick the box to accept the terms.');
    setError('');
    setSaving(true);
    try {
      const res = await api.signup({
        email: email.trim(),
        password,
        fullName: fullName.trim(),
        phone: phone.trim() || null,
        primaryRole,
        acceptTerms: true,
      });
      try { localStorage.removeItem(DRAFT); } catch { /* nothing to clear */ }
      await loginWithToken(res.accessToken, res.member, res.refreshToken);
      onOpenScreen?.(primaryRole === 'guardian' ? 'guardian_dashboard' : 'today');
    } catch (err) {
      setError(err?.status === 409 ? 'This email already has an account. Please sign in instead.' : (err?.message || 'Could not create the account. Please try again.'));
      setSaving(false);
    }
    return undefined;
  };

  if (step === 1) {
    return (
      <AuthShell
        step={1}
        title="Let's get you started"
        subtitle={primaryRole === 'guardian' ? 'Join as a CloseOne Guardian to monitor & care for your loved one.' : 'Tell us your name and your email address.'}
        onBack={() => onOpenScreen?.('landing')}
      >
        <form onSubmit={next} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <label className="block text-xs font-bold uppercase tracking-wide text-neutral-500">I am joining as</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPrimaryRole('patient')}
                className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                  primaryRole === 'patient'
                    ? 'bg-[#eaf8d6] border-[#84cc16] text-[#172d05] shadow-xs'
                    : 'bg-white border-neutral-200 text-neutral-700'
                }`}
              >
                <div className="flex items-center gap-1.5 font-extrabold text-xs">
                  <span className="material-symbols-outlined text-[16px]">favorite</span>
                  <span>Patient</span>
                </div>
                <p className="text-[11px] text-neutral-600 mt-0.5 leading-snug">Track my own health, meds & meals</p>
              </button>
              <button
                type="button"
                onClick={() => setPrimaryRole('guardian')}
                className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                  primaryRole === 'guardian'
                    ? 'bg-[#eaf8d6] border-[#84cc16] text-[#172d05] shadow-xs'
                    : 'bg-white border-neutral-200 text-neutral-700'
                }`}
              >
                <div className="flex items-center gap-1.5 font-extrabold text-xs">
                  <span className="material-symbols-outlined text-[16px]">shield_person</span>
                  <span>Guardian</span>
                </div>
                <p className="text-[11px] text-neutral-600 mt-0.5 leading-snug">Care for a parent / family member</p>
              </button>
            </div>
          </div>

          <Field label="Full name" icon="person" value={fullName} onChange={setFullName} placeholder="Your full name" autoComplete="name" />
          <Field label="Email address" icon="mail" type="email" value={email} onChange={setEmail} placeholder="name@gmail.com" autoComplete="email" inputMode="email" />
          <Field label={primaryRole === 'guardian' ? 'Mobile number (recommended for linking)' : 'Mobile number (optional)'} icon="call" type="tel" value={phone} onChange={setPhone} placeholder="+91 98XXXXXXXX" autoComplete="tel" inputMode="tel" />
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
          <span className="text-sm text-neutral-600 leading-snug">I agree to the terms and the privacy rules.</span>
        </button>
        <ErrorNote message={error} />
        <PrimaryButton loading={saving}>{primaryRole === 'guardian' ? 'Create Guardian Account' : 'Create my account'}</PrimaryButton>
      </form>
    </AuthShell>
  );
}
