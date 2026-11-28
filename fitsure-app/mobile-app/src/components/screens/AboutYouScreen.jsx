import React, { useState } from 'react';
import { api } from '../../services/api';
import { AuthShell, ErrorNote, Field, PrimaryButton } from '../auth/AuthShell';

const GENDERS = [
  { id: 'male', label: 'Male' },
  { id: 'female', label: 'Female' },
  { id: 'other', label: 'Other' },
  { id: 'prefer_not_to_say', label: 'Prefer not to say' },
];
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

const chip = (on) => `min-h-[52px] rounded-2xl border px-3 text-base font-semibold ${on ? 'border-[#84cc16] bg-[#f7fee7] text-[#365314]' : 'border-slate-200 bg-white text-slate-700'}`;

/** Step 2 of sign-up: gender, blood group, height and weight. Saved to the account the moment the member continues. */
export function AboutYouScreen({ member, onDone, onSkip }) {
  const [gender, setGender] = useState(member?.gender || '');
  const [bloodGroup, setBloodGroup] = useState(member?.bloodGroup || '');
  const [heightCm, setHeightCm] = useState(member?.heightCm ? String(member.heightCm) : '');
  const [weightKg, setWeightKg] = useState(member?.weightKg ? String(member.weightKg) : '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const save = async (e) => {
    e.preventDefault();
    const height = Number(heightCm);
    const weight = Number(weightKg);
    if (!gender) return setError('Choose your gender.');
    if (!bloodGroup) return setError('Choose your blood group.');
    if (!(height >= 50 && height <= 260)) return setError('Enter your height in centimetres, for example 165.');
    if (!(weight >= 20 && weight <= 300)) return setError('Enter your weight in kilograms, for example 70.');
    setError('');
    setLoading(true);
    try {
      await api.updateProfile({ gender, bloodGroup, heightCm: height, weightKg: weight });
      await onDone();
    } catch (err) {
      setError(err.message || 'Could not save your details. Please try again.');
    } finally {
      setLoading(false);
    }
    return undefined;
  };

  return (
    <AuthShell
      step="Step 2 of 3"
      title="A little about you"
      subtitle="Your doctor and emergency contacts can use this. It is saved to your account as soon as you continue."
    >
      <form onSubmit={save} className="space-y-6" noValidate>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-slate-700">Gender</legend>
          <div className="grid grid-cols-2 gap-2">
            {GENDERS.map((g) => (
              <button key={g.id} type="button" aria-pressed={gender === g.id} onClick={() => setGender(g.id)} className={chip(gender === g.id)}>
                {g.label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-slate-700">Blood group</legend>
          <div className="grid grid-cols-4 gap-2">
            {BLOOD_GROUPS.map((b) => (
              <button key={b} type="button" aria-pressed={bloodGroup === b} onClick={() => setBloodGroup(b)} className={chip(bloodGroup === b)}>
                {b}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Height (cm)" value={heightCm} onChange={setHeightCm} inputMode="decimal" maxLength={5} placeholder="165" />
          <Field label="Weight (kg)" value={weightKg} onChange={setWeightKg} inputMode="decimal" maxLength={5} placeholder="70" />
        </div>

        <ErrorNote message={error} />
        <PrimaryButton loading={loading}>Continue</PrimaryButton>
        <button type="button" onClick={onSkip} className="w-full text-center text-base text-slate-500 underline">
          Fill this in later
        </button>
      </form>
    </AuthShell>
  );
}
