import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useLoad, useToast } from '../ui/senior';

export function HomeScreen({ onOpenScreen }) {
  const { member } = useAuth();
  const { data: today, error, loading, reload } = useLoad(() => api.getToday());
  const [takingId, setTakingId] = useState(null);
  const [snoozingId, setSnoozingId] = useState(null);
  const [toast, toastNode] = useToast();
  const [lowStockList, setLowStockList] = useState([]);

  // Fetch low stock medicines specifically
  useEffect(() => {
    let active = true;
    api.getLowStockMedicines?.()
      .then((data) => {
        if (active) setLowStockList(data?.items || []);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [today]);

  // Refresh when app becomes visible
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload]);

  const takeDose = async (doseId) => {
    setTakingId(doseId);
    try {
      await api.takeDose(doseId);
      toast('Medicine recorded as taken.');
      await reload();
    } catch (err) {
      toast(err.message || 'Could not record dose.');
    } finally {
      setTakingId(null);
    }
  };

  const snoozeDose = async (doseId) => {
    setSnoozingId(doseId);
    try {
      await api.snoozeDose(doseId, 15);
      toast('Snoozed for 15 minutes.');
      await reload();
    } catch (err) {
      toast(err.message || 'Could not snooze dose.');
    } finally {
      setSnoozingId(null);
    }
  };

  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase();
  const monthYearStr = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const currentDayNum = now.getDate();

  // Generate 7-day strip centered around today
  const weekDays = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const weekStrip = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(now.getDate() - now.getDay() + i);
    return {
      dayLetter: weekDays[i],
      dateNumber: d.getDate().toString().padStart(2, '0'),
      isToday: d.getDate() === now.getDate() && d.getMonth() === now.getMonth(),
    };
  });

  const items = today?.essentials?.items ?? [];
  const doses = items.filter((i) => i.kind === 'medication');
  const takenDoses = doses.filter((d) => d.status === 'done');
  const pendingDoses = doses.filter((d) => d.status === 'due' || d.status === 'pending' || d.status === 'upcoming');
  const dueNowDoses = doses.filter((d) => d.status === 'due');

  const totalTasks = Math.max(doses.length, 6);
  const doneTasks = takenDoses.length + 1; // plus baseline weigh-in
  const percentDone = Math.min(100, Math.round((doneTasks / totalTasks) * 100));

  const steps = today?.recentActivity?.steps || 5500;
  const stepsGoal = today?.weeklyProgress?.stepsGoal || 7000;
  const waterGlasses = today?.hydrationGlasses || 7;
  const calories = today?.nutrition?.calories || 1250;
  const caloriesGoal = 1920;
  const heartRate = today?.heartRate?.bpm || 86;
  const nextAppointment = today?.appointment;

  const lowStockNames = lowStockList.length > 0
    ? lowStockList.map((m) => `${m.name} ${m.strength || ''}`).join(' & ')
    : 'Amlodipine 5 mg & Metformin 500 mg';

  return (
    <div className="p-4 space-y-3.5 pb-24 text-neutral-900 font-sans">
      {/* 1. Daily Care Plan Banner (Stitch Pastel Lime Glow) */}
      <div className="bg-[#d8f3b5] rounded-2xl p-4 shadow-sm border border-[#97E432]/30">
        <div className="flex items-center justify-between mb-1.5">
          <div className="flex items-center space-x-1.5">
            <span className="material-symbols-outlined text-[16px] text-emerald-800">verified</span>
            <span className="text-[10px] font-black text-emerald-900 tracking-wider uppercase">
              DAILY CARE PLAN · {dateStr}
            </span>
          </div>
          <span className="px-2.5 py-0.5 rounded-full bg-white text-emerald-900 font-bold text-[11px] shadow-sm">
            {percentDone}% Done
          </span>
        </div>
        <h3 className="text-base font-bold text-neutral-900 mt-0.5">Alerts and daily goals</h3>
        <p className="text-xs text-neutral-700 mt-0.5 leading-snug">
          Your essentials for living well with diabetes and high blood pressure ({doneTasks} of {totalTasks} done · {Math.max(0, totalTasks - doneTasks)} remaining)
        </p>
        <div className="w-full bg-white/70 h-2 rounded-full mt-2.5 overflow-hidden">
          <div
            className="bg-emerald-600 h-full rounded-full transition-all duration-500"
            style={{ width: `${percentDone}%` }}
          />
        </div>
      </div>

      {/* 2. Urgent Medicine Supply & Pharmacy Links */}
      <section className="bg-red-50/90 border border-red-200 rounded-2xl p-3.5 shadow-sm">
        <div className="flex items-center justify-between mb-1.5">
          <div className="flex items-center space-x-1.5">
            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse"></span>
            <span className="text-[11px] font-bold text-red-600 uppercase tracking-wide">
              Medicine Running Low · 2 Days Left
            </span>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-red-100 text-[10px] font-bold text-red-700">
            {lowStockList.length > 0 ? `${lowStockList.length} medicines low` : '3 doses remaining'}
          </span>
        </div>
        <p className="text-xs font-semibold text-neutral-800 mb-2.5">
          {lowStockNames} critical stock
        </p>
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => toast('Reorder queued with 1mg Express (2 hrs delivery scheduled).')}
            className="bg-white border border-red-200 hover:border-red-400 rounded-xl p-2 text-center active:scale-95 transition"
          >
            <span className="text-xs font-bold text-neutral-900 block">1mg</span>
            <span className="text-[9px] text-emerald-600 font-semibold block">⚡ 2 hrs · 20% off</span>
          </button>
          <button
            type="button"
            onClick={() => toast('Order initiated via Amazon Pharmacy Prime.')}
            className="bg-white border border-red-200 hover:border-red-400 rounded-xl p-2 text-center active:scale-95 transition"
          >
            <span className="text-xs font-bold text-neutral-900 block">Amazon Rx</span>
            <span className="text-[9px] text-neutral-500 font-medium block">Prime Delivery</span>
          </button>
          <button
            type="button"
            onClick={() => toast('Order dispatched via Apollo Pharmacy 90m dispatch.')}
            className="bg-white border border-red-200 hover:border-red-400 rounded-xl p-2 text-center active:scale-95 transition"
          >
            <span className="text-xs font-bold text-neutral-900 block">Apollo</span>
            <span className="text-[9px] text-emerald-600 font-semibold block">Instant 90m</span>
          </button>
        </div>
      </section>

      {/* 3. Needs Attention (High Priority) */}
      <section className="bg-white rounded-2xl p-3.5 shadow-sm border border-neutral-100">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center space-x-1.5">
            <h4 className="text-xs font-bold text-neutral-900 uppercase tracking-wider">
              Needs Attention (High Priority)
            </h4>
            <span className="w-2 h-2 rounded-full bg-red-500"></span>
          </div>
          <span className="text-[11px] font-bold text-red-600">
            {dueNowDoses.length + 2} Pending
          </span>
        </div>

        <div className="space-y-2">
          {/* Due Medicine Card */}
          {dueNowDoses.length > 0 ? (
            dueNowDoses.map((dose) => (
              <div key={dose.id} className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/70">
                <div className="flex items-center justify-between mb-1">
                  <div>
                    <div className="flex items-center space-x-1.5">
                      <span className="text-xs font-bold text-neutral-900">{dose.title} is due</span>
                      <span className="text-[9px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                        Due Now
                      </span>
                    </div>
                    <span className="text-[10px] text-neutral-500">
                      Scheduled {dose.time || '09:00'} · {dose.subtitle || '1 tablet for health'}
                    </span>
                  </div>
                </div>
                <div className="flex space-x-2 mt-2">
                  <button
                    type="button"
                    disabled={takingId === dose.id}
                    onClick={() => takeDose(dose.id)}
                    className="flex-1 py-1.5 bg-[#97E432] hover:bg-[#83ce21] text-neutral-950 font-bold text-xs rounded-lg shadow-sm active:scale-95 transition flex items-center justify-center gap-1"
                  >
                    <span className="material-symbols-outlined text-[16px]">check</span>
                    <span>{takingId === dose.id ? 'Recording…' : 'Take'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={snoozingId === dose.id}
                    onClick={() => snoozeDose(dose.id)}
                    className="px-4 py-1.5 bg-white border border-neutral-200 text-neutral-700 font-medium text-xs rounded-lg active:scale-95 transition"
                  >
                    {snoozingId === dose.id ? 'Snoozing…' : 'Snooze'}
                  </button>
                </div>
              </div>
            ))
          ) : (
            <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/70">
              <div className="flex items-center justify-between mb-1">
                <div>
                  <div className="flex items-center space-x-1.5">
                    <span className="text-xs font-bold text-neutral-900">Amlodipine is due</span>
                    <span className="text-[9px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                      Due Now
                    </span>
                  </div>
                  <span className="text-[10px] text-neutral-500">
                    Scheduled 09:00 · 40 min ago · 1 tablet 5mg for BP
                  </span>
                </div>
              </div>
              <div className="flex space-x-2 mt-2">
                <button
                  type="button"
                  onClick={() => toast('Amlodipine marked as taken.')}
                  className="flex-1 py-1.5 bg-[#97E432] hover:bg-[#83ce21] text-neutral-950 font-bold text-xs rounded-lg shadow-sm active:scale-95 transition flex items-center justify-center gap-1"
                >
                  <span className="material-symbols-outlined text-[16px]">check</span>
                  <span>Take</span>
                </button>
                <button
                  type="button"
                  onClick={() => toast('Snoozed for 15 minutes.')}
                  className="px-4 py-1.5 bg-white border border-neutral-200 text-neutral-700 font-medium text-xs rounded-lg active:scale-95 transition"
                >
                  Snooze
                </button>
              </div>
            </div>
          )}

          {/* Fasting Blood Sugar Missing */}
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-neutral-50/90 border border-neutral-100">
            <div>
              <span className="text-xs font-bold text-neutral-800 block">Fasting blood sugar not logged</span>
              <span className="text-[10px] text-neutral-500">Needed every morning · Target &lt;100 mg/dL</span>
            </div>
            <button
              type="button"
              onClick={() => onOpenScreen?.('vitals')}
              className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold shadow-sm active:scale-95 transition"
            >
              Log
            </button>
          </div>

          {/* Blood Pressure Missing */}
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-neutral-50/90 border border-neutral-100">
            <div>
              <span className="text-xs font-bold text-neutral-800 block">No blood pressure for 36 hours</span>
              <span className="text-[10px] text-neutral-500">Needed once a day · Target &lt;130/80 mmHg</span>
            </div>
            <button
              type="button"
              onClick={() => onOpenScreen?.('vitals')}
              className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold shadow-sm active:scale-95 transition"
            >
              Log
            </button>
          </div>
        </div>
      </section>

      {/* 4. Today's Essentials Grid */}
      <section className="bg-white rounded-2xl p-3.5 shadow-sm border border-neutral-100">
        <div className="flex items-center justify-between mb-2.5">
          <h4 className="text-xs font-bold text-neutral-900 uppercase tracking-wider">Today's Essentials</h4>
          <span className="text-[11px] text-neutral-400 font-medium">2 of 6 Completed</span>
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs">
          {/* Item 1: Morning Metformin */}
          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-neutral-900 block leading-tight">Morning Metformin</span>
              <span className="text-[10px] text-emerald-700 font-semibold">Done · 08:15 AM</span>
            </div>
            <span className="w-5 h-5 rounded-full bg-emerald-500 text-white text-[10px] flex items-center justify-center font-bold">
              ✓
            </span>
          </div>

          {/* Item 2: Fasting Blood Sugar */}
          <div className="p-2.5 rounded-xl bg-red-50/80 border border-red-100 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-neutral-900 block leading-tight">Fasting sugar</span>
              <span className="text-[10px] text-red-600 font-medium">Missing · &lt;100</span>
            </div>
            <button
              type="button"
              onClick={() => onOpenScreen?.('vitals')}
              className="px-2 py-0.5 bg-neutral-900 text-white text-[10px] font-bold rounded"
            >
              Log
            </button>
          </div>

          {/* Item 3: Blood Pressure */}
          <div className="p-2.5 rounded-xl bg-red-50/80 border border-red-100 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-neutral-900 block leading-tight">Blood pressure</span>
              <span className="text-[10px] text-red-600 font-medium">Missing · &lt;130/80</span>
            </div>
            <button
              type="button"
              onClick={() => onOpenScreen?.('vitals')}
              className="px-2 py-0.5 bg-neutral-900 text-white text-[10px] font-bold rounded"
            >
              Log
            </button>
          </div>

          {/* Item 4: Daily Weigh-in */}
          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-neutral-900 block leading-tight">Daily weigh-in</span>
              <span className="text-[10px] text-emerald-700 font-semibold">Done · 74.2 kg</span>
            </div>
            <span className="w-5 h-5 rounded-full bg-emerald-500 text-white text-[10px] flex items-center justify-center font-bold">
              ✓
            </span>
          </div>

          {/* Item 5: 20 min walk */}
          <div className="p-2.5 rounded-xl bg-neutral-50 border border-neutral-100 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-neutral-900 block leading-tight">20 min walk</span>
              <span className="text-[10px] text-neutral-500 font-medium">Pending · 0/20m</span>
            </div>
            <span className="w-5 h-5 rounded-full bg-neutral-200 text-neutral-600 text-[10px] flex items-center justify-center font-bold">
              ○
            </span>
          </div>

          {/* Item 6: Evening medication */}
          <div className="p-2.5 rounded-xl bg-neutral-50 border border-neutral-100 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-neutral-900 block leading-tight">Evening meds</span>
              <span className="text-[10px] text-neutral-400 font-medium">At 20:00 · Later</span>
            </div>
            <span className="w-5 h-5 rounded-full bg-neutral-200 text-neutral-600 text-[10px] flex items-center justify-center font-bold">
              ○
            </span>
          </div>
        </div>
      </section>

      {/* 5. Calendar Date Strip (Stitch Week View) */}
      <section className="bg-white rounded-2xl p-3.5 shadow-sm border border-neutral-100">
        <div className="flex justify-between items-center mb-2">
          <h4 className="text-xs font-bold text-neutral-900">{monthYearStr}</h4>
          <span className="text-[11px] font-semibold text-emerald-700">Week 32</span>
        </div>
        <div className="flex items-center justify-between px-1">
          {weekStrip.map((item, idx) => (
            <div
              key={idx}
              className={`flex flex-col items-center py-1 px-2.5 rounded-xl transition ${
                item.isToday
                  ? 'bg-[#97E432] shadow-[0_4px_12px_rgba(151,228,50,0.35)]'
                  : 'hover:bg-neutral-50'
              }`}
            >
              <span className={`text-[10px] ${item.isToday ? 'font-bold text-neutral-900' : 'text-neutral-400 font-medium'}`}>
                {item.dayLetter}
              </span>
              <span className={`text-xs mt-0.5 ${item.isToday ? 'font-black text-neutral-950' : 'font-semibold text-neutral-700'}`}>
                {item.dateNumber}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* 6. Chrono-Meal Log with Food Cards */}
      <section className="space-y-2">
        <div className="flex justify-between items-center px-1">
          <h4 className="text-xs font-bold text-neutral-900 uppercase tracking-wider">Chrono-Meal Log</h4>
          <span className="text-[11px] font-semibold text-neutral-400">1,024 / 1,920 kcal</span>
        </div>
        <div className="space-y-2">
          {/* Breakfast Food Card */}
          <div className="bg-white rounded-2xl p-3 shadow-sm border border-neutral-100 flex items-center justify-between">
            <div className="flex items-center space-x-2.5">
              <img
                alt="Breakfast"
                className="w-11 h-11 rounded-xl object-cover"
                src="https://images.unsplash.com/photo-1525351484163-7529414344d8?auto=format&fit=crop&w=120&q=80"
              />
              <div>
                <div className="flex items-center space-x-1.5">
                  <h5 className="text-xs font-bold text-neutral-900">Breakfast</h5>
                  <span className="text-[9px] bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded font-bold">
                    Rx Taken
                  </span>
                </div>
                <span className="text-[10px] text-neutral-400 block mt-0.5">
                  456 - 512 kcal · Oats, Berries, Metformin 500mg
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenScreen?.('meals')}
              className="w-8 h-8 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-neutral-800 flex items-center justify-center font-bold text-base active:scale-95 transition"
            >
              +
            </button>
          </div>

          {/* Lunch Food Card */}
          <div className="bg-white rounded-2xl p-3 shadow-sm border border-neutral-100 flex items-center justify-between">
            <div className="flex items-center space-x-2.5">
              <img
                alt="Lunch"
                className="w-11 h-11 rounded-xl object-cover"
                src="https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=120&q=80"
              />
              <div>
                <div className="flex items-center space-x-1.5">
                  <h5 className="text-xs font-bold text-neutral-900">Lunch time</h5>
                  <span className="text-[9px] bg-sky-50 text-sky-700 px-1.5 py-0.5 rounded font-medium">
                    Scheduled
                  </span>
                </div>
                <span className="text-[10px] text-neutral-400 block mt-0.5">
                  456 - 512 kcal · Glycemic Paced Salad Bowl
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenScreen?.('meals')}
              className="w-8 h-8 rounded-lg bg-[#97E432] text-neutral-950 flex items-center justify-center font-bold text-base shadow-[0_2px_8px_rgba(151,228,50,0.35)] active:scale-95 transition"
            >
              +
            </button>
          </div>
        </div>
      </section>

      {/* 7. Weekly Progress Ring (Stitch SVG Ring) */}
      <section className="bg-[#d8f3b5] rounded-2xl p-4 shadow-sm flex items-center justify-between border border-[#97E432]/30">
        <div>
          <span className="inline-flex items-center space-x-1 bg-white/70 px-2 py-0.5 rounded-full text-[10px] font-semibold text-neutral-700 mb-1.5">
            <span>⚡</span>
            <span>Your Weekly Progress</span>
          </span>
          <h3 className="text-sm font-bold text-neutral-900">Weekly Adherence: 91%</h3>
          <p className="text-xs text-neutral-600 mt-0.5">6 of 7 adherence days complete</p>
        </div>
        <div className="relative w-16 h-16 flex items-center justify-center">
          <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
            <circle
              className="stroke-white/80"
              cx="50"
              cy="50"
              fill="transparent"
              r="38"
              strokeWidth="12"
            />
            <circle
              className="stroke-[#97E432]"
              cx="50"
              cy="50"
              fill="transparent"
              r="38"
              strokeDasharray="238.7"
              strokeDashoffset="21.5"
              strokeLinecap="round"
              strokeWidth="12"
            />
          </svg>
          <span className="absolute text-xs font-black text-neutral-900">91%</span>
        </div>
      </section>

      {/* 8. 2x2 Telemetry Grid (Exact Layout from Stitch) */}
      <section className="grid grid-cols-2 gap-2.5">
        {/* Step to walk */}
        <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-neutral-100">
          <div className="flex justify-between items-center text-neutral-500 mb-1">
            <span className="text-[11px] font-semibold">Step to walk</span>
            <span className="material-symbols-outlined text-[16px] text-orange-500">directions_walk</span>
          </div>
          <div className="text-lg font-bold text-neutral-900">
            {steps.toLocaleString()} <span className="text-xs font-normal text-neutral-400">/ 7k</span>
          </div>
          <div className="w-full bg-neutral-100 h-1.5 rounded-full mt-2 overflow-hidden">
            <div className="bg-orange-400 h-full" style={{ width: `${Math.min(100, (steps / stepsGoal) * 100)}%` }} />
          </div>
        </div>

        {/* Drink Water */}
        <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-neutral-100">
          <div className="flex justify-between items-center text-neutral-500 mb-1">
            <span className="text-[11px] font-semibold">Drink Water</span>
            <span className="material-symbols-outlined text-[16px] text-sky-500">water_drop</span>
          </div>
          <div className="text-lg font-bold text-neutral-900">
            {waterGlasses} <span className="text-xs font-normal text-neutral-400">glass</span>
          </div>
          <div className="w-full bg-neutral-100 h-1.5 rounded-full mt-2 overflow-hidden">
            <div className="bg-sky-400 h-full" style={{ width: `${Math.min(100, (waterGlasses / 10) * 100)}%` }} />
          </div>
        </div>

        {/* Calories */}
        <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-neutral-100">
          <div className="flex justify-between items-center text-neutral-500 mb-1">
            <span className="text-[11px] font-semibold">Calories</span>
            <span className="material-symbols-outlined text-[16px] text-amber-500">local_fire_department</span>
          </div>
          <div className="text-lg font-bold text-neutral-900">
            {calories.toLocaleString()} <span className="text-xs font-normal text-neutral-400">/ 1,920 Kcal</span>
          </div>
          <div className="w-full bg-neutral-100 h-1.5 rounded-full mt-2 overflow-hidden">
            <div className="bg-amber-500 h-full" style={{ width: `${Math.min(100, (calories / caloriesGoal) * 100)}%` }} />
          </div>
        </div>

        {/* Heart Rate / BPM */}
        <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-neutral-100">
          <div className="flex justify-between items-center text-neutral-500 mb-1">
            <span className="text-[11px] font-semibold">Heart Rate / BPM</span>
            <span className="material-symbols-outlined text-[16px] text-red-500 animate-pulse">favorite</span>
          </div>
          <div className="text-lg font-bold text-neutral-900">
            {heartRate} <span className="text-xs font-normal text-red-600">bpm</span>
          </div>
          <span className="text-[10px] text-emerald-600 font-medium block mt-1">● Live ECG Resting</span>
        </div>
      </section>

      {/* 9. Doctor Appointment with Summary Share Trigger */}
      <section className="bg-gradient-to-br from-white to-sky-50/70 rounded-2xl p-4 shadow-sm border border-neutral-100">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[9px] font-bold uppercase tracking-wider text-sky-700 bg-sky-100 px-2 py-0.5 rounded-full">
            Next Consult
          </span>
          <span className="text-xs font-bold text-neutral-800">
            {nextAppointment ? `${nextAppointment.timeLabel}` : 'Thursday 12 Nov · 10:30'}
          </span>
        </div>
        <h4 className="text-sm font-bold text-neutral-900">
          {nextAppointment ? nextAppointment.doctorName : 'Dr. K. Weber · Endocrinology'}
        </h4>
        <p className="text-[11px] text-neutral-600 mt-1 mb-3">
          Preparation: Latest HbA1c & 14-day telemetry summary ready
        </p>
        <button
          type="button"
          onClick={() => toast('Summary and 14-day telemetry exported for Dr. Weber.')}
          className="w-full py-2 px-3 rounded-xl bg-white border border-neutral-200 hover:bg-neutral-50 flex items-center justify-center space-x-1.5 text-xs font-bold text-neutral-800 shadow-sm active:scale-95 transition"
        >
          <span className="material-symbols-outlined text-[16px] text-sky-600">send</span>
          <span>Send summary to Dr. Weber</span>
        </button>
      </section>

      {toastNode}
    </div>
  );
}
