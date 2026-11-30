import React, { useState } from 'react';
import { api } from '../../services/api';
import { useLiveData } from '../../hooks/useLiveData';

export default function HydrationPacingScreen({ onOpenScreen, onOpenSos }) {
  const [message, setMessage] = useState('');

  // Water, steps and sleep all come from the server and reload after every change
  const { data, error, reload } = useLiveData(async () => {
    const [day, today, vitals] = await Promise.all([
      api.getNutritionDay(),
      api.getTodayDashboard().catch(() => null),
      api.getVitals().catch(() => null),
    ]);
    return { day, today, vitals };
  });

  const glasses = data?.day?.water?.glasses ?? 0;
  const targetGlasses = data?.day?.water?.targetGlasses || 8;
  const glassMl = data?.day?.water?.glassSizeMl || 250;
  const waterPercent = Math.min(100, Math.round((glasses / targetGlasses) * 100));

  const activity = data?.today?.recentActivity ?? {};
  const steps = activity.steps ?? 0;
  const stepsGoal = data?.today?.weeklyProgress?.stepsGoal || 6000;
  const stepsPercent = Math.min(100, Math.round((steps / stepsGoal) * 100));
  const sleep = data?.vitals?.sleep ?? null;

  const handleAddGlass = async () => {
    try {
      await api.logNutritionWater(1);
    } catch (e) {
      setMessage(e?.message || 'Could not log water');
      setTimeout(() => setMessage(''), 3000);
    }
  };

  return (
    <div className="relative w-full max-w-[430px] mx-auto min-h-screen bg-[#F7F8FC] text-slate-800 flex flex-col justify-between font-sans select-none overflow-x-hidden">
      {/* Top Bar */}
      <section className="px-5 pt-3 pb-2 flex items-center justify-between z-20 flex-shrink-0 bg-white border-b border-slate-100">
        <div className="flex items-center space-x-2.5">
          <button
            type="button"
            onClick={() => onOpenScreen?.('vitals')}
            className="w-9 h-9 rounded-full bg-white shadow-xs flex items-center justify-center text-slate-700 border border-slate-100"
          >
            <span className="material-symbols-outlined text-[20px]">arrow_back</span>
          </button>
          <div>
            <h1 className="text-base font-bold text-slate-900 tracking-tight leading-tight">Hydration & Activity Pacing</h1>
            <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
              {data?.vitals?.syncedLabel || 'No watch connected'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenSos || (() => onOpenScreen?.('sos'))}
          className="flex items-center space-x-1 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 px-2.5 py-1.5 rounded-full text-xs font-bold shadow-xs cursor-pointer"
        >
          <span className="material-symbols-outlined text-[15px] text-red-600">emergency</span>
          <span>SOS</span>
        </button>
      </section>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-5 pt-3 pb-24 space-y-3.5">
        {(message || (error && !data)) && (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-3 flex items-center justify-between">
            <span className="text-xs font-bold text-red-800">{message || 'Could not reach FitSure. Check your internet.'}</span>
            {error && !data && (
              <button
                type="button"
                onClick={reload}
                className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-bold active:scale-95 transition cursor-pointer"
              >
                Try again
              </button>
            )}
          </div>
        )}
        {/* Hydration Circular Radial Hero Card */}
        <div className="p-5 rounded-3xl bg-white border border-slate-100 shadow-xs">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[10px] uppercase font-bold tracking-wider text-sky-500">Water Consumption</span>
              <h2 className="text-2xl font-black text-slate-900 leading-tight mt-0.5">
                {((glasses * glassMl) / 1000).toFixed(2)} <span className="text-sm font-semibold text-slate-400">/ {((targetGlasses * glassMl) / 1000).toFixed(1)} L</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">{waterPercent}% of daily target reached</p>
            </div>

            <div className="relative w-24 h-24 flex items-center justify-center">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
                <circle cx="50" cy="50" r="40" fill="none" stroke="#e0f2fe" strokeWidth="8" />
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  fill="none"
                  stroke="#0284c7"
                  strokeWidth="8"
                  strokeDasharray="251"
                  strokeDashoffset={251 - (251 * (waterPercent / 100))}
                  strokeLinecap="round"
                />
              </svg>
              <span className="absolute text-sm font-black text-sky-700">{waterPercent}%</span>
            </div>
          </div>

          <div className="flex items-center justify-between pt-4 mt-2 border-t border-slate-100">
            <span className="text-xs font-semibold text-slate-600">Quick Log:</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled
                title="Water already logged cannot be removed"
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 font-black text-sm flex items-center justify-center opacity-40"
              >
                -
              </button>
              <span className="text-xs font-bold text-slate-900 w-16 text-center">{Math.round(glasses * 10) / 10} glasses</span>
              <button
                type="button"
                onClick={handleAddGlass}
                className="w-8 h-8 rounded-full bg-sky-500 text-white font-black text-sm flex items-center justify-center shadow-xs"
              >
                +
              </button>
            </div>
          </div>
        </div>

        {/* Activity Pacing Strip */}
        <div className="p-4 rounded-3xl bg-white border border-slate-100 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <span className="material-symbols-outlined text-[18px]">directions_walk</span>
              </div>
              <h3 className="text-xs font-bold text-slate-900">Activity Pacing</h3>
            </div>
            <span className="text-xs font-bold text-emerald-700">{steps.toLocaleString()} / {stepsGoal.toLocaleString()} steps</span>
          </div>

          <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
            <div className="bg-[#84cc16] h-full rounded-full" style={{ width: `${stepsPercent}%` }}></div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-center pt-1">
            <div className="p-2 rounded-2xl bg-slate-50">
              <span className="text-[10px] text-slate-400 font-semibold">Active Cal</span>
              <p className="text-sm font-black text-slate-800 mt-0.5">{Math.round(activity.calories ?? 0)} kcal</p>
            </div>
            <div className="p-2 rounded-2xl bg-slate-50">
              <span className="text-[10px] text-slate-400 font-semibold">Distance</span>
              <p className="text-sm font-black text-slate-800 mt-0.5">{((activity.distanceMeters ?? 0) / 1000).toFixed(1)} km</p>
            </div>
          </div>
        </div>

        {/* 7-Day Sleep Visualization */}
        <div className="p-4 rounded-3xl bg-white border border-slate-100 shadow-xs space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <span className="material-symbols-outlined text-[18px]">bedtime</span>
              </div>
              <h3 className="text-xs font-bold text-slate-900">Sleep Architecture</h3>
            </div>
            <span className="text-xs font-bold text-indigo-700">{sleep?.avgHours != null ? `${sleep.avgHours}h avg` : 'No sleep data'}</span>
          </div>

          <div className="flex items-end justify-between h-20 pt-2 px-1">
            {(sleep?.days ?? []).map((d) => (
              <div key={d.date} className="flex flex-col items-center gap-1">
                <div
                  className={`w-6 rounded-t transition-all ${
                    d.isToday ? 'bg-indigo-600 shadow-xs' : 'bg-indigo-200'
                  }`}
                  style={{ height: `${d.hours == null ? 4 : Math.max(4, Math.min(72, Math.round(d.hours * 8)))}px`, opacity: d.hours == null ? 0.35 : 1 }}
                ></div>
                <span className={`text-[9px] font-semibold ${d.isToday ? 'text-indigo-600 font-bold' : 'text-slate-400'}`}>
                  {d.weekday}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Export Report Pill */}
        <div className="bg-white border border-slate-100 rounded-2xl p-3.5 flex items-center justify-between shadow-xs">
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center text-emerald-700">
              <span className="material-symbols-outlined text-[18px]">description</span>
            </div>
            <div>
              <span className="text-xs font-bold text-slate-800 block leading-tight">14-Day Clinician Telemetry</span>
              <span className="text-[10px] text-slate-500">Ready to share with your doctor</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenScreen?.('physician_dossier')}
            className="flex items-center space-x-1 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-lg text-xs font-bold text-slate-800"
          >
            <span className="material-symbols-outlined text-[14px]">ios_share</span>
            <span>Dossier</span>
          </button>
        </div>
      </main>
    </div>
  );
}

