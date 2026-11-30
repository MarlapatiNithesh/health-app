import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';

const GENDERS = [['male', 'Male'], ['female', 'Female'], ['other', 'Other']];
const BLOODS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const chip = (on) => `rounded-xl border px-2 py-2.5 text-sm font-bold cursor-pointer ${on ? 'border-[#97E432] bg-lime-50 text-neutral-900' : 'border-neutral-200 bg-white text-neutral-600'}`;
const input = 'w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm font-semibold text-neutral-900 outline-none focus:border-[#97E432]';

export const aboutYouMissing = (m) => Boolean(m) && ['gender', 'bloodGroup', 'heightCm', 'weightKg', 'dob'].some((k) => !m[k]);
export const aboutYouSkipKey = (id) => `about_you_skipped:${encodeURIComponent(id || '')}`;

// Step 2 of getting started: gender, blood group, birth date, height and weight. It is saved the moment the person continues,
// and it comes back after the app is closed until it is filled in (or the person chooses "Fill this in later").
export function AboutYouGate({ onSkip }) {
  const { member, updateMemberProfile } = useAuth();
  const [f, setF] = useState({
    gender: member?.gender || '', bloodGroup: member?.bloodGroup || '', dob: member?.dob ? String(member.dob).slice(0, 10) : '',
    heightCm: member?.heightCm ? String(member.heightCm) : '', weightKg: member?.weightKg ? String(member.weightKg) : '',
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const h = Number(f.heightCm); const w = Number(f.weightKg);
    if (!f.gender) return setError('Choose your gender.');
    if (!f.bloodGroup) return setError('Choose your blood group.');
    if (!f.dob || Number.isNaN(Date.parse(f.dob)) || new Date(f.dob) > new Date()) return setError('Choose your date of birth.');
    if (!(h >= 50 && h <= 260)) return setError('Enter your height in cm, for example 165.');
    if (!(w >= 10 && w <= 400)) return setError('Enter your weight in kg, for example 70.');
    setError(''); setSaving(true);
    try { await updateMemberProfile({ gender: f.gender, bloodGroup: f.bloodGroup, dob: f.dob, heightCm: h, weightKg: w }); } catch (err) {
      setError(err?.message || 'Could not save. Please try again.');
    } finally { setSaving(false); }
    return undefined;
  };

  return (
    <div className="fixed inset-0 z-40 bg-[#F7F8FA] overflow-y-auto select-none">
      <div className="w-full max-w-[430px] mx-auto p-5 space-y-4 pb-10">
        <div>
          <p className="text-[11px] font-bold text-[#4d7c0f]">Step 3 of 5</p>
          <div className="mt-1 flex gap-1.5">{[0, 1, 2, 3, 4].map((i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${i < 3 ? 'bg-[#97E432]' : 'bg-neutral-200'}`} />)}</div>
          <h2 className="text-2xl font-black text-neutral-900 mt-5">A little about you</h2>
          <p className="text-xs text-neutral-500 leading-snug mt-1">Your doctor and your emergency contacts can use this. It is saved to your account as soon as you continue.</p>
        </div>
        <div className="bg-white rounded-2xl p-4 shadow-soft border border-neutral-100 space-y-4">
          <div>
            <p className="text-xs font-bold text-neutral-700 mb-1.5">Gender</p>
            <div className="grid grid-cols-3 gap-2">{GENDERS.map(([k, l]) => <button key={k} type="button" onClick={() => setF({ ...f, gender: k })} className={chip(f.gender === k)}>{l}</button>)}</div>
          </div>
          <div>
            <p className="text-xs font-bold text-neutral-700 mb-1.5">Blood group</p>
            <div className="grid grid-cols-4 gap-2">{BLOODS.map((b) => <button key={b} type="button" onClick={() => setF({ ...f, bloodGroup: b })} className={chip(f.bloodGroup === b)}>{b}</button>)}</div>
          </div>
          <label className="block text-xs font-bold text-neutral-700">Date of birth
            <input className={`${input} mt-1.5`} type="date" max={new Date().toISOString().slice(0, 10)} value={f.dob} onChange={(e) => setF({ ...f, dob: e.target.value })} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-bold text-neutral-700">Height (cm)
              <input className={`${input} mt-1.5`} inputMode="decimal" placeholder="165" value={f.heightCm} onChange={(e) => setF({ ...f, heightCm: e.target.value })} />
            </label>
            <label className="text-xs font-bold text-neutral-700">Weight (kg)
              <input className={`${input} mt-1.5`} inputMode="decimal" placeholder="70" value={f.weightKg} onChange={(e) => setF({ ...f, weightKg: e.target.value })} />
            </label>
          </div>
        </div>
        {error && <p className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs font-bold text-red-700">{error}</p>}
        <button type="button" disabled={saving} onClick={save} className="w-full py-3.5 rounded-2xl bg-[#97E432] text-neutral-950 font-black text-sm cursor-pointer disabled:opacity-60">{saving ? 'Saving…' : 'Continue'}</button>
        <button type="button" onClick={onSkip} className="w-full text-center text-xs text-neutral-500 underline cursor-pointer">Fill this in later</button>
      </div>
    </div>
  );
}
