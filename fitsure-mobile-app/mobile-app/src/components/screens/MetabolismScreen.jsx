import React, { useState } from 'react';
import { api } from '../../services/api';
import { useLiveData } from '../../hooks/useLiveData';

const sum = (list) => list.reduce((total, n) => total + n, 0);

export default function MetabolismScreen({ onOpenScreen }) {
  const [activeTab, setActiveTab] = useState('Kcal');

  // The week's meals, water, sleep and steps all come from the server
  const { data, error, reload } = useLiveData(async () => {
    const [stats, today, vitals, summary] = await Promise.all([
      api.getNutritionStats(7),
      api.getTodayDashboard().catch(() => null),
      api.getVitals().catch(() => null),
      api.getDailySummary().catch(() => null),
    ]);
    return { stats, today, vitals, summary: summary?.data ?? null };
  });

  const stats = data?.stats ?? null;
  const week = data?.today?.weeklyProgress ?? null;
  const sleep = data?.vitals?.sleep ?? null;
  const targetKcal = stats?.targetKcal ?? null;
  const targetGlasses = stats?.targetWaterGlasses ?? 8;
  const stepsGoal = week?.stepsGoal ?? 8000;
  const sleepGoal = sleep?.goalHours ?? 7;
  const series = stats?.series ?? [];
  const peakKcal = Math.max(1, ...series.map((d) => d.calories));

  let view;
  if (activeTab === 'Water') {
    const total = sum(series.map((d) => d.waterGlasses));
    view = {
      title: 'Weekly Water Intake', big: Math.round(total * 10) / 10, unit: 'glasses', badge: `${Math.round((total / 7) * 10) / 10} a day`,
      bars: series.map((d) => ({ label: d.weekday, ratio: d.waterGlasses / targetGlasses, today: d.date === stats?.today?.date })),
      averageText: `${Math.round((total / 7) * 10) / 10} glasses`, targetLabel: 'Target', targetText: `${targetGlasses} glasses`,
    };
  } else if (activeTab === 'Sleep') {
    const days = sleep?.days ?? [];
    const slept = days.filter((d) => d.hours != null);
    view = {
      title: 'Weekly Sleep', big: sleep?.avgHours ?? '—', unit: 'hours a night', badge: `${sleepGoal}h goal`,
      bars: days.map((d) => ({ label: d.weekday, ratio: d.hours != null ? d.hours / sleepGoal : 0, today: d.isToday })),
      averageText: slept.length ? `${sleep.avgHours} h` : 'No sleep data', targetLabel: 'Goal', targetText: `${sleepGoal} h`,
    };
  } else if (activeTab === 'Steps') {
    const days = week?.days ?? [];
    view = {
      title: 'Weekly Steps', big: (week?.totalSteps ?? 0).toLocaleString(), unit: 'steps', badge: `${week?.daysMetGoal ?? 0} days met goal`,
      bars: days.map((d) => ({ label: d.weekday === 'Today' ? 'Today' : d.weekday, ratio: stepsGoal ? d.steps / stepsGoal : 0, today: d.isToday })),
      averageText: `${(week?.avgSteps ?? 0).toLocaleString()} steps`, targetLabel: 'Goal', targetText: `${stepsGoal.toLocaleString()} steps`,
    };
  } else {
    const total = sum(series.map((d) => d.calories));
    const average = stats?.averageKcal ?? 0;
    view = {
      title: 'Weekly Calorie Intake', big: total.toLocaleString(), unit: 'kcal eaten',
      badge: targetKcal && average ? `${Math.round((average / targetKcal) * 100)}% of target` : `${series.filter((d) => d.calories > 0).length} days logged`,
      bars: series.map((d) => ({ label: d.weekday, ratio: targetKcal ? d.calories / targetKcal : d.calories / peakKcal, today: d.date === stats?.today?.date })),
      averageText: `${average.toLocaleString()} kcal`, targetLabel: 'Target', targetText: targetKcal ? `${targetKcal.toLocaleString()} kcal` : 'Not set',
    };
  }

  const bmr = data?.summary?.basal_metabolic_rate?.value ?? null;
  const burnedToday = Math.round(data?.today?.recentActivity?.calories ?? 0);
  const stepsToday = data?.today?.recentActivity?.steps ?? 0;

  return (
    <div className="relative w-full max-w-[430px] mx-auto min-h-screen bg-[#F7F9F8] text-slate-800 flex flex-col justify-between font-sans select-none overflow-x-hidden">
      {/* Top Navigation */}
      <header className="px-5 pt-3 pb-2 flex items-center justify-between border-b border-slate-100 bg-white/90 backdrop-blur-md sticky top-0 z-40">
        <button
          type="button"
          onClick={() => onOpenScreen?.('vitals')}
          aria-label="Go Back"
          className="w-10 h-10 rounded-full bg-white shadow-xs flex items-center justify-center text-slate-700 border border-slate-100"
        >
          <span className="material-symbols-outlined text-[20px]">arrow_back</span>
        </button>
        <h1 className="text-base font-bold text-slate-900 tracking-tight">Statistic & Metabolism</h1>
        <button
          type="button"
          onClick={() => onOpenScreen?.('health_analytics')}
          className="px-2.5 py-1 rounded-full bg-lime-100 text-lime-900 text-xs font-bold"
        >
          Analytics
        </button>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-5 pb-28 space-y-4 pt-3">
        {error && !data && (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-3 flex items-center justify-between">
            <span className="text-xs font-bold text-red-800">Could not reach FitSure. Check your internet.</span>
            <button
              type="button"
              onClick={reload}
              className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-bold active:scale-95 transition cursor-pointer"
            >
              Try again
            </button>
          </div>
        )}
        {/* Segmented Tab Pill */}
        <div className="bg-white p-1 rounded-full shadow-xs flex items-center justify-between border border-slate-100">
          {['Kcal', 'Water', 'Sleep', 'Steps'].map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`flex-1 py-2 text-center text-xs font-bold rounded-full transition-all ${
                activeTab === tab ? 'bg-[#84CC16] text-slate-950 shadow-xs' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        {/* Hero Chart Card */}
        <div className="p-4 rounded-3xl bg-white border border-slate-100 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">{view.title}</span>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="text-2xl font-black text-slate-900">{view.big}</span>
                <span className="text-xs font-bold text-slate-400">{view.unit}</span>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-[#ecfccb] text-[#365314] text-[11px] font-bold">
              {view.badge}
            </span>
          </div>

          {/* Bar Chart */}
          <div className="flex items-end justify-between h-32 pt-4 px-2 border-b border-slate-100">
            {view.bars.map((d, i) => (
              <div key={`${d.label}-${i}`} className="flex flex-col items-center gap-1.5 flex-1">
                <div
                  className={`w-6 rounded-t transition-all ${
                    d.today ? 'bg-[#84cc16] shadow-xs' : 'bg-lime-200'
                  }`}
                  style={{ height: `${Math.max(4, Math.min(88, Math.round(d.ratio * 88)))}px`, opacity: d.ratio > 0 ? 1 : 0.35 }}
                ></div>
                <span className={`text-[10px] font-bold ${d.today ? 'text-lime-800' : 'text-slate-400'}`}>
                  {d.label}
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between pt-1 text-xs text-slate-500">
            <span>Daily Average: <strong>{view.averageText}</strong></span>
            <span>{view.targetLabel}: <strong>{view.targetText}</strong></span>
          </div>
        </div>

        {/* Metric Cards Grid */}
        <div className="grid grid-cols-2 gap-3">
          <div className="p-4 rounded-3xl bg-white border border-slate-100 shadow-xs">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Basal Metabolic Rate</span>
            <p className="text-xl font-black text-slate-900 mt-1">{bmr ? Math.round(bmr).toLocaleString() : '—'} <span className="text-xs text-slate-400">kcal</span></p>
            <span className="text-[10px] text-emerald-600 font-bold mt-1 block">{bmr ? 'From your watch' : 'Needs a watch or phone sync'}</span>
          </div>

          <div className="p-4 rounded-3xl bg-white border border-slate-100 shadow-xs">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Active Burn</span>
            <p className="text-xl font-black text-slate-900 mt-1">{burnedToday} <span className="text-xs text-slate-400">kcal</span></p>
            <span className="text-[10px] text-lime-700 font-bold mt-1 block">{stepsToday.toLocaleString()} steps today</span>
          </div>
        </div>

        {/* Action Button */}
        <div className="pt-2">
          <button
            type="button"
            onClick={() => onOpenScreen?.('hydration_pacing')}
            className="w-full py-3.5 bg-[#84cc16] hover:bg-[#78b814] text-neutral-900 font-extrabold text-sm rounded-full shadow-md flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>View Hydration & Activity Pacing</span>
            <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
          </button>
        </div>
      </main>
    </div>
  );
}

