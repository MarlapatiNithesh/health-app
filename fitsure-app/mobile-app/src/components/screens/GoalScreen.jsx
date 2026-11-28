import React, { useState } from 'react';
import { api } from '../../services/api';
import { AuthShell, ErrorNote, PrimaryButton } from '../auth/AuthShell';

const GOALS = [
  { id: 'metabolic', icon: 'glucose', title: 'Manage blood sugar', text: 'Glucose, meals and medicines that affect sugar.' },
  { id: 'weight', icon: 'monitor_weight', title: 'Reach a healthy weight', text: 'Meals, calories and daily activity.' },
  { id: 'cardio', icon: 'cardiology', title: 'Look after my heart', text: 'Blood pressure, heart rate and exercise.' },
];

export function GoalScreen({ initialName, onDone }) {
  const [goal, setGoal] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const save = async (e) => {
    e.preventDefault();
    if (!goal) return setError('Choose the goal that matters most to you.');
    setError('');
    setLoading(true);
    try {
      await api.setGoal(goal);
      onDone(goal);
    } catch (err) {
      setError(err.message || 'Could not save your goal. Please try again.');
    } finally {
      setLoading(false);
    }
    return undefined;
  };

  const firstName = (initialName || '').trim().split(/\s+/)[0];
  return (
    <AuthShell
      step="Step 1 of 3"
      title={firstName ? `Welcome, ${firstName}` : 'Welcome'}
      subtitle="What is your main health goal? We will focus your home screen on it. You can change it later."
    >
      <form onSubmit={save} className="space-y-3">
        {GOALS.map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => setGoal(g.id)}
            aria-pressed={goal === g.id}
            className={`w-full text-left flex items-center gap-3 rounded-2xl border p-4 ${goal === g.id ? 'border-[#84cc16] bg-[#f7fee7]' : 'border-slate-200 bg-white'}`}
          >
            <span className="material-symbols-outlined text-[26px] text-[#4d7c0f]">{g.icon}</span>
            <span className="flex-1">
              <span className="block font-semibold text-slate-900">{g.title}</span>
              <span className="block text-sm text-slate-600">{g.text}</span>
            </span>
            {goal === g.id && <span className="material-symbols-outlined text-[#4d7c0f]">check_circle</span>}
          </button>
        ))}
        <ErrorNote message={error} />
        <PrimaryButton loading={loading}>Continue</PrimaryButton>
      </form>
    </AuthShell>
  );
}
