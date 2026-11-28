import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';

export default function MetabolismScreen({ onOpenScreen, onBack }) {
  const [activeTab, setActiveTab] = useState('Kcal'); // 'Kcal' | 'Water' | 'Pacing'
  const [vitalsData, setVitalsData] = useState(null);
  const [weeklyAdherence, setWeeklyAdherence] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.allSettled([
      api.getVitalsDashboard('7d'),
      api.getWeeklyAdherence(),
    ]).then(([vRes, aRes]) => {
      if (vRes.status === 'fulfilled' && vRes.value?.dashboard) {
        setVitalsData(vRes.value.dashboard);
      }
      if (aRes.status === 'fulfilled' && aRes.value) {
        setWeeklyAdherence(aRes.value);
      }
      setLoading(false);
    });
  }, []);

  const currentBpm = vitalsData?.latest?.hr?.valuePrimary || 86;
  const currentWeight = vitalsData?.latest?.weight?.valuePrimary || 78.5;
  const currentWater = vitalsData?.latest?.water?.valuePrimary || 7;
  const currentExercise = ((vitalsData?.latest?.exercise?.valuePrimary || 120) / 60).toFixed(1);

  return (
    <div className="relative w-full max-w-[430px] mx-auto min-h-screen bg-[#F7F9F8] text-slate-800 flex flex-col font-sans select-none overflow-x-hidden pb-28">
      {/* BEGIN: Top Navigation Bar from Screenshot 2 */}
      <header className="px-5 pt-3 pb-2 flex items-center justify-between border-b border-slate-100 bg-white/90 backdrop-blur-md sticky top-0 z-40">
        <button
          type="button"
          onClick={() => (onBack ? onBack() : onOpenScreen?.('today'))}
          aria-label="Go Back"
          className="w-10 h-10 rounded-full bg-white shadow-soft flex items-center justify-center text-slate-700 active:scale-95 transition-transform cursor-pointer border border-slate-100"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
            <path d="M15 19l-7-7 7-7" strokeLinecap="round" strokeLinejoin="round"></path>
          </svg>
        </button>
        <h1 className="text-lg font-bold text-slate-900 tracking-tight">Statistic</h1>
        <button
          type="button"
          onClick={() => onOpenScreen?.('health_analytics')}
          aria-label="Options"
          className="w-10 h-10 rounded-full bg-white shadow-soft flex items-center justify-center text-slate-700 active:scale-95 transition-transform cursor-pointer border border-slate-100"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
            <path d="M5 12h.01M12 12h.01M19 12h.01M6 12a1 1 0 11-2 0 1 1 0 012 0zm7 0a1 1 0 11-2 0 1 1 0 012 0zm7 0a1 1 0 11-2 0 1 1 0 012 0z" strokeLinecap="round" strokeLinejoin="round"></path>
          </svg>
        </button>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 overflow-y-auto px-5 pb-8 space-y-4 pt-3">
        {/* BEGIN: SegmentedTabPill from Screenshot 2 */}
        <section className="bg-white/95 backdrop-blur p-1 rounded-full shadow-soft flex items-center justify-between border border-slate-100">
          {['Kcal', 'Water', 'Pacing'].map((tab) => {
            const isActive = activeTab === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`flex-1 py-2 text-center text-xs font-bold rounded-full transition-all cursor-pointer ${
                  isActive
                    ? 'bg-[#84CC16] text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab}
              </button>
            );
          })}
        </section>

        {/* BEGIN: CaloriesMainCard from Screenshot 2 */}
        <section className="bg-white rounded-3xl p-5 shadow-soft border border-slate-50 relative">
          {/* Metric Header */}
          <div className="flex justify-between items-baseline mb-4">
            <div>
              <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">Calories</span>
              <div className="flex items-baseline space-x-1.5 mt-0.5">
                <span className="text-3xl font-extrabold text-slate-900 tracking-tight">1250</span>
                <span className="text-xs font-medium text-slate-400">Kcal</span>
              </div>
            </div>
            <div className="text-right">
              <span className="text-xs font-medium text-slate-400">
                Target: <strong className="text-slate-700 font-semibold">1920 Kcal</strong>
              </span>
            </div>
          </div>

          {/* Weekly Bar Chart from Screenshot 2 */}
          <div className="pt-5 pb-2">
            <div className="h-44 flex items-end justify-between px-1">
              {/* Mon: 44% Striped */}
              <div className="flex flex-col items-center flex-1">
                <span className="text-[10px] font-semibold text-slate-400 mb-1.5">44%</span>
                <div
                  className="w-3.5 h-20 rounded-full border border-slate-200"
                  style={{
                    background: 'repeating-linear-gradient(-45deg, #f1f5f9, #f1f5f9 4px, #e2e8f0 4px, #e2e8f0 8px)',
                  }}
                ></div>
                <span className="text-[11px] font-medium text-slate-400 mt-2">Mon</span>
              </div>

              {/* Tue: 34% Soft Lime */}
              <div className="flex flex-col items-center flex-1">
                <span className="text-[10px] font-semibold text-slate-400 mb-1.5">34%</span>
                <div className="w-3.5 h-16 rounded-full bg-[#D9F99D]/90"></div>
                <span className="text-[11px] font-medium text-slate-400 mt-2">Tue</span>
              </div>

              {/* Wed: 110% Tall Bright Lime Highlight */}
              <div className="flex flex-col items-center flex-1 relative">
                <span className="text-[11px] font-bold text-[#65A30D] mb-1.5 animate-pulse">110%</span>
                <div className="w-4 h-36 rounded-full bg-[#84CC16] shadow-md shadow-lime-200 ring-2 ring-lime-300"></div>
                <span className="text-[11px] font-bold text-slate-900 mt-2">Wed</span>
              </div>

              {/* Thu: 47% Soft Lime */}
              <div className="flex flex-col items-center flex-1">
                <span className="text-[10px] font-semibold text-slate-400 mb-1.5">47%</span>
                <div className="w-3.5 rounded-full bg-[#D9F99D]/90" style={{ height: '5.5rem' }}></div>
                <span className="text-[11px] font-medium text-slate-400 mt-2">Thu</span>
              </div>

              {/* Fri: 32% Striped */}
              <div className="flex flex-col items-center flex-1">
                <span className="text-[10px] font-semibold text-slate-400 mb-1.5">32%</span>
                <div
                  className="w-3.5 h-14 rounded-full border border-slate-200"
                  style={{
                    background: 'repeating-linear-gradient(-45deg, #f1f5f9, #f1f5f9 4px, #e2e8f0 4px, #e2e8f0 8px)',
                  }}
                ></div>
                <span className="text-[11px] font-medium text-slate-400 mt-2">Fri</span>
              </div>

              {/* Sat: 79% Soft Lime */}
              <div className="flex flex-col items-center flex-1">
                <span className="text-[10px] font-semibold text-slate-400 mb-1.5">79%</span>
                <div className="w-3.5 h-28 rounded-full bg-[#BEF264]"></div>
                <span className="text-[11px] font-medium text-slate-400 mt-2">Sat</span>
              </div>

              {/* Sun: 24% Striped */}
              <div className="flex flex-col items-center flex-1">
                <span className="text-[10px] font-semibold text-slate-400 mb-1.5">24%</span>
                <div
                  className="w-3.5 h-11 rounded-full border border-slate-200"
                  style={{
                    background: 'repeating-linear-gradient(-45deg, #f1f5f9, #f1f5f9 4px, #e2e8f0 4px, #e2e8f0 8px)',
                  }}
                ></div>
                <span className="text-[11px] font-medium text-slate-400 mt-2">Sun</span>
              </div>
            </div>
          </div>
        </section>

        {/* BEGIN: SafeguardAlertNotice from Screenshot 2 */}
        <section className="bg-amber-50/90 border border-amber-200/70 rounded-2xl p-3.5 flex items-start space-x-3">
          <div className="w-7 h-7 rounded-full bg-amber-100 flex-shrink-0 flex items-center justify-center text-amber-600 mt-0.5">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" strokeLinecap="round" strokeLinejoin="round"></path>
            </svg>
          </div>
          <p className="text-xs text-amber-900 leading-snug font-medium">
            <span className="font-bold block text-amber-950">Active Exertion Paused</span>
            BP spike detected. Focus on 10-min restorative stretch.
          </p>
        </section>

        {/* BEGIN: BiometricMetricsGrid (2x2 Grid from Screenshot 2) */}
        <section className="grid grid-cols-2 gap-3">
          {/* Card 1: Exercise */}
          <article className="bg-white rounded-2xl p-4 shadow-soft border border-slate-50 flex flex-col justify-between min-h-[110px]">
            <div className="flex items-center space-x-2">
              <div className="w-7 h-7 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                  <path d="M4 7v10M20 7v10M2 12h20M7 7v10M17 7v10" strokeLinecap="round" strokeLinejoin="round"></path>
                </svg>
              </div>
              <span className="text-xs font-semibold text-slate-700">Exercise</span>
            </div>

            {/* Micro Bar Chart Representation from Screenshot 2 */}
            <div className="flex items-end space-x-1 h-7 my-2 px-1">
              <div className="w-1.5 h-3 bg-emerald-200 rounded-full"></div>
              <div className="w-1.5 h-5 bg-emerald-300 rounded-full"></div>
              <div className="w-1.5 h-7 bg-emerald-500 rounded-full"></div>
              <div className="w-1.5 h-4 bg-emerald-400 rounded-full"></div>
              <div className="w-1.5 h-6 bg-emerald-500 rounded-full"></div>
              <div className="w-1.5 h-2 bg-emerald-200 rounded-full"></div>
            </div>

            <div className="text-sm font-bold text-slate-900">
              {currentExercise} <span className="text-xs font-medium text-slate-400">hours</span>
            </div>
          </article>

          {/* Card 2: BPM Heartbeat */}
          <article className="bg-white rounded-2xl p-4 shadow-soft border border-slate-50 flex flex-col justify-between min-h-[110px]">
            <div className="flex items-center space-x-2">
              <div className="w-7 h-7 rounded-full bg-rose-50 text-rose-500 flex items-center justify-center">
                <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24">
                  <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"></path>
                </svg>
              </div>
              <span className="text-xs font-semibold text-slate-700">BPM</span>
            </div>

            {/* Micro Pulse ECG Line from Screenshot 2 */}
            <div className="h-7 my-2 flex items-center">
              <svg className="w-full h-6 stroke-rose-500 fill-none" strokeWidth="1.8" viewBox="0 0 100 24">
                <path d="M0 12 h20 l5 -8 l6 18 l5 -14 l4 8 l5 -4 h55" strokeLinecap="round" strokeLinejoin="round"></path>
              </svg>
            </div>

            <div className="text-sm font-bold text-slate-900">
              {currentBpm} <span className="text-xs font-medium text-slate-400">bpm</span>
            </div>
          </article>

          {/* Card 3: Weight */}
          <article className="bg-white rounded-2xl p-4 shadow-soft border border-slate-50 flex flex-col justify-between min-h-[110px]">
            <div className="flex items-center space-x-2">
              <div className="w-7 h-7 rounded-full bg-amber-50 text-amber-500 flex items-center justify-center">
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
                  <path d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" strokeLinecap="round" strokeLinejoin="round"></path>
                </svg>
              </div>
              <span className="text-xs font-semibold text-slate-700">Weight</span>
            </div>

            <div className="my-2 flex items-baseline space-x-1.5">
              <span className="text-lg font-bold text-slate-900">{currentWeight}</span>
              <span className="text-xs font-medium text-slate-400">kg</span>
              <span className="text-[10px] font-semibold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded-full ml-1">-3.8%</span>
            </div>

            <span className="text-[11px] text-slate-400">Past 30 days loss</span>
          </article>

          {/* Card 4: Water */}
          <article className="bg-white rounded-2xl p-4 shadow-soft border border-slate-50 flex flex-col justify-between min-h-[110px]">
            <div className="flex items-center space-x-2">
              <div className="w-7 h-7 rounded-full bg-sky-50 text-sky-500 flex items-center justify-center">
                <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24">
                  <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path>
                </svg>
              </div>
              <span className="text-xs font-semibold text-slate-700">Water</span>
            </div>

            {/* 8 Water Pill indicators (7 filled, 1 empty) from Screenshot 2 */}
            <div className="grid grid-cols-4 gap-1.5 my-2">
              <div className="h-2 rounded-full bg-sky-400"></div>
              <div className="h-2 rounded-full bg-sky-400"></div>
              <div className="h-2 rounded-full bg-sky-400"></div>
              <div className="h-2 rounded-full bg-sky-400"></div>
              <div className="h-2 rounded-full bg-sky-400"></div>
              <div className="h-2 rounded-full bg-sky-400"></div>
              <div className="h-2 rounded-full bg-sky-400"></div>
              <div className="h-2 rounded-full bg-slate-200"></div>
            </div>

            <div className="text-sm font-bold text-slate-900">
              {currentWater} <span className="text-xs font-medium text-slate-400">/ 8 glasses</span>
            </div>
          </article>
        </section>

        {/* Action Button */}
        <div className="pt-2">
          <button
            type="button"
            onClick={() => onOpenScreen?.('hydration_pacing')}
            className="w-full min-h-[48px] py-3.5 bg-[#84cc16] hover:bg-[#78b814] text-neutral-900 font-extrabold text-sm rounded-2xl shadow-md flex items-center justify-center gap-2 cursor-pointer transition active:scale-95"
          >
            <span>View Full Hydration & Activity Pacing</span>
            <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
          </button>
        </div>
      </main>
    </div>
  );
}
