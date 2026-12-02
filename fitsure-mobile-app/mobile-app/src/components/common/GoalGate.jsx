import React, { useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';

export const GOALS = [
  { id: 'weight_loss', icon: 'monitor_weight', title: 'Weight loss', text: 'Calorie deficit with higher protein & fibre for steady fat loss.' },
  { id: 'weight_gain', icon: 'fitness_center', title: 'Weight gain', text: 'Healthy calorie surplus with rich protein & balanced carbs.' },
  { id: 'maintenance', icon: 'balance', title: 'Maintenance & balance', text: 'Steady calories and nutrients to maintain weight and energy.' },
  { id: 'metabolic', icon: 'bloodtype', title: 'Control my sugar', text: 'Keep my blood sugar steady through the day.' },
  { id: 'cardio', icon: 'favorite', title: 'Look after my heart', text: 'Watch my heart rate, salt intake, and blood pressure.' },
];

// Step 4 of getting started: the main health goal. Saved on the account as soon as one is chosen.
export function GoalGate() {
  const { member, patchMember } = useAuth();
  const [picked, setPicked] = useState(member?.goal || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (!picked) { setError('Please choose one.'); return; }
    setError(''); setSaving(true);
    try { await api.setGoal(picked); patchMember({ goal: picked }); } catch (err) {
      setError(err?.message || 'Could not save. Please try again.'); setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 bg-[#F7F8FA] overflow-y-auto select-none">
      <div className="w-full max-w-[430px] mx-auto p-5 space-y-4 pb-10">
        <div>
          <p className="text-[11px] font-bold text-[#4d7c0f]">Step 4 of 5</p>
          <div className="mt-1 flex gap-1.5">{[0, 1, 2, 3, 4].map((i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${i < 4 ? 'bg-[#97E432]' : 'bg-neutral-200'}`} />)}</div>
          <h2 className="text-2xl font-black text-neutral-900 mt-5">What matters most to you?</h2>
          <p className="text-sm text-neutral-500 mt-1.5">Choose one. FitSure will focus on it. You can change it later.</p>
        </div>
        <div className="space-y-2.5">
          {GOALS.map((g) => (
            <button key={g.id} type="button" onClick={() => setPicked(g.id)} className={`w-full flex items-center gap-3 rounded-2xl border-2 p-3.5 text-left cursor-pointer ${picked === g.id ? 'border-[#97E432] bg-lime-50' : 'border-neutral-200 bg-white'}`}>
              <span className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 ${picked === g.id ? 'bg-[#97E432] text-neutral-950' : 'bg-neutral-100 text-neutral-500'}`}><span className="material-symbols-outlined text-[24px]">{g.icon}</span></span>
              <span className="min-w-0">
                <span className="block text-base font-bold text-neutral-900">{g.title}</span>
                <span className="block text-xs text-neutral-500 leading-snug">{g.text}</span>
              </span>
            </button>
          ))}
        </div>
        {error && <p className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-bold text-red-700">{error}</p>}
        <button type="button" disabled={saving} onClick={save} className="w-full h-14 rounded-2xl bg-[#97E432] text-neutral-950 font-black text-base cursor-pointer disabled:opacity-50">{saving ? 'Saving…' : 'Continue'}</button>
      </div>
    </div>
  );
}
