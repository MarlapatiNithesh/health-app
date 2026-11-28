import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';

const greeting = () => {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
};

const km = (meters) => (meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`);

function CompletionRing({ done, total }) {
  const size = 84;
  const stroke = 9;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const fraction = total > 0 ? done / total : 0;
  return (
    <svg width={size} height={size} role="img" aria-label={`${done} of ${total} medicines taken`}>
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#e2e8f0" strokeWidth={stroke} />
      <circle
        cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#84cc16" strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={circumference} strokeDashoffset={circumference * (1 - fraction)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" className="fill-slate-900" style={{ fontSize: 20, fontWeight: 700 }}>
        {total > 0 ? `${done}/${total}` : '—'}
      </text>
    </svg>
  );
}

function DoseRow({ dose, busy, onTake }) {
  const taken = dose.status === 'done';
  const missed = dose.status === 'missing';
  return (
    <li className="flex items-center gap-3 py-3 border-b border-slate-100 last:border-0">
      <span className={`material-symbols-outlined text-[24px] ${taken ? 'text-[#4d7c0f]' : missed ? 'text-red-500' : 'text-slate-400'}`}>
        {taken ? 'check_circle' : missed ? 'error' : 'medication'}
      </span>
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-slate-900 truncate">{dose.title}</p>
        <p className="text-xs text-slate-500 truncate">{[dose.time, dose.subtitle].filter(Boolean).join(' · ')}</p>
      </div>
      {dose.action?.type === 'take_dose' ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => onTake(dose.id)}
          className="h-9 px-4 rounded-full bg-[#84cc16] text-[#132205] text-sm font-bold disabled:opacity-60"
        >
          {busy ? '…' : 'Take'}
        </button>
      ) : (
        <span className={`text-xs font-semibold ${taken ? 'text-[#4d7c0f]' : missed ? 'text-red-500' : 'text-slate-400'}`}>
          {dose.statusLabel || (taken ? 'Taken' : '')}
        </span>
      )}
    </li>
  );
}

function Metric({ icon, label, value, hint }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3">
      <span className="material-symbols-outlined text-[22px] text-[#4d7c0f]">{icon}</span>
      <p className="mt-1 text-xl font-bold text-slate-900">{value}</p>
      <p className="text-xs text-slate-500">{label}</p>
      {hint && <p className="text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}

export function HomeScreen({ openSosModal, openNotificationsModal, onOpenScreen }) {
  const { member } = useAuth();
  const [today, setToday] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [takingId, setTakingId] = useState(null);

  const load = useCallback(async () => {
    try {
      setToday(await api.getToday());
      setError('');
    } catch (err) {
      setError(err.message || 'Could not load your day.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  const takeDose = async (doseId) => {
    setTakingId(doseId);
    try {
      await api.takeDose(doseId);
      await load();
    } catch (err) {
      setError(err.message || 'Could not record that dose.');
    } finally {
      setTakingId(null);
    }
  };

  const firstName = (member?.fullName || '').trim().split(/\s+/)[0];
  const doses = (today?.essentials?.items ?? []).filter((i) => i.kind === 'medication');
  const otherItems = (today?.essentials?.items ?? []).filter((i) => i.kind !== 'medication');
  const dosesTaken = doses.filter((d) => d.status === 'done').length;
  const enabled = today?.healthAccess?.enabledMetrics ?? [];

  return (
    <div className="px-5 pt-5 pb-8 space-y-5">
      <header className="flex items-start justify-between">
        <div>
          <p className="text-sm text-slate-500">{greeting()}</p>
          <h1 className="text-2xl font-bold text-slate-900">{firstName || 'Welcome'}</h1>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={openNotificationsModal} aria-label="Notifications" className="h-10 w-10 rounded-full border border-slate-200 flex items-center justify-center">
            <span className="material-symbols-outlined text-[22px] text-slate-600">notifications</span>
          </button>
          <button type="button" onClick={openSosModal} aria-label="Emergency SOS" className="h-10 w-10 rounded-full bg-red-600 flex items-center justify-center">
            <span className="material-symbols-outlined text-[22px] text-white">emergency</span>
          </button>
        </div>
      </header>

      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-100 p-3 text-sm text-red-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={load} className="font-semibold underline">Retry</button>
        </div>
      )}

      {loading && !today ? (
        <p className="text-center text-sm text-slate-400 py-10">Loading your day…</p>
      ) : today && (
        <>
          <section className="rounded-3xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-4">
              <CompletionRing done={dosesTaken} total={doses.length} />
              <div>
                <h2 className="font-bold text-slate-900">Today's medicines</h2>
                <p className="text-sm text-slate-500">
                  {doses.length === 0 ? 'No medicines scheduled today.' : `${dosesTaken} of ${doses.length} taken`}
                </p>
              </div>
            </div>
            {doses.length > 0 ? (
              <ul className="mt-2">
                {doses.map((d) => <DoseRow key={d.id} dose={d} busy={takingId === d.id} onTake={takeDose} />)}
              </ul>
            ) : (
              <button type="button" onClick={() => onOpenScreen?.('add_medicine_screen')} className="mt-3 w-full h-11 rounded-full border border-slate-200 text-sm font-semibold text-slate-700">
                Add a medicine
              </button>
            )}
          </section>

          <section>
            <h2 className="mb-2 font-bold text-slate-900">Your essentials</h2>
            {enabled.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 p-4 text-sm text-slate-600">
                <p>Steps, heart rate and distance appear here once you turn them on in your phone's Health settings.</p>
                <button type="button" onClick={() => onOpenScreen?.('health_access')} className="mt-3 h-10 px-4 rounded-full bg-slate-900 text-white text-sm font-semibold">
                  Turn on health data
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                {enabled.includes('steps') && (
                  <Metric icon="directions_walk" label="Steps today" value={today.recentActivity.steps.toLocaleString()} hint={`Goal ${today.weeklyProgress.stepsGoal.toLocaleString()}`} />
                )}
                {enabled.includes('heart_rate') && (
                  <Metric
                    icon="cardiology"
                    label="Heart rate"
                    value={today.heartRate ? `${today.heartRate.bpm} bpm` : '—'}
                    hint={today.heartRate ? undefined : 'Waiting for a reading'}
                  />
                )}
                {enabled.includes('distance') && (
                  <Metric icon="route" label="Distance today" value={km(today.recentActivity.distanceMeters)} />
                )}
              </div>
            )}
          </section>

          {otherItems.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white px-4">
              <ul>
                {otherItems.map((item) => (
                  <li key={item.id} className="flex items-center justify-between py-3 border-b border-slate-100 last:border-0">
                    <div>
                      <p className="font-medium text-slate-900">{item.title}</p>
                      {item.subtitle && <p className="text-xs text-slate-500">{item.subtitle}</p>}
                    </div>
                    <span className={`text-xs font-semibold ${item.status === 'done' ? 'text-[#4d7c0f]' : 'text-slate-400'}`}>{item.statusLabel}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {today.refill && (
            <section className="rounded-2xl bg-amber-50 border border-amber-200 p-4">
              <p className="font-semibold text-amber-900">{today.refill.title}</p>
              <p className="text-sm text-amber-800">{today.refill.summary}</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
