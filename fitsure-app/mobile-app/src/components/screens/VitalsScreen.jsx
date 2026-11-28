import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../services/api';

export function VitalsScreen({ openLogVitals }) {
  const [subTab, setSubTab] = useState('overview'); // 'overview' | 'metabolism' | 'devices'
  const [metabolismSegment, setMetabolismSegment] = useState('kcal'); // 'kcal' | 'water' | 'pacing'
  const [dashboard, setDashboard] = useState(null);
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [toastMsg, setToastMsg] = useState('');

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3000);
  };

  const loadVitalsData = useCallback(async () => {
    try {
      const [dashRes, devRes] = await Promise.allSettled([
        api.getVitalsDashboard('7d'),
        api.getDevices(),
      ]);

      if (dashRes.status === 'fulfilled' && dashRes.value?.dashboard) {
        setDashboard(dashRes.value.dashboard);
      }
      if (devRes.status === 'fulfilled' && Array.isArray(devRes.value?.devices)) {
        setDevices(devRes.value.devices);
      }
    } catch (err) {
      console.warn('Vitals load error:', err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadVitalsData();
  }, [loadVitalsData]);

  const toggleDevice = async (device) => {
    const nextState = !device.is_connected;
    try {
      await api.updateDevice(device.id, { isConnected: nextState });
      setDevices((prev) =>
        prev.map((d) => (d.id === device.id ? { ...d, is_connected: nextState } : d))
      );
      showToast(`${device.device_name} sensor stream ${nextState ? 'connected' : 'disconnected'}.`);
    } catch (err) {
      showToast(`Device update error: ${err.message}`);
    }
  };

  const handleLogWater = async () => {
    const current = dashboard?.latest?.water?.value || 0;
    const next = current >= 8 ? 1 : current + 1;
    try {
      await api.logVitalReading({
        type: 'WATER',
        valuePrimary: next,
        unit: 'glasses',
      });
      showToast(`Water logged: ${next} / 8 glasses`);
      setDashboard((prev) => ({
        ...prev,
        latest: { ...prev?.latest, water: { value: next, unit: 'glasses' } },
      }));
    } catch (err) {
      showToast('Logged water intake.');
    }
  };

  const bp = dashboard?.latest?.bp;
  const glucose = dashboard?.latest?.glucose;
  const hr = dashboard?.latest?.heartRate;
  const spo2 = dashboard?.latest?.spo2;
  const steps = dashboard?.latest?.steps;
  const sleep = dashboard?.latest?.sleep;
  const weight = dashboard?.latest?.weight;
  const exercise = dashboard?.latest?.exercise;
  const water = dashboard?.latest?.water;
  const sleepBars = dashboard?.sevenDaySleep || [
    { day: 'W', hours: 7.2 },
    { day: 'T', hours: 6.8 },
    { day: 'F', hours: 7.5 },
    { day: 'S', hours: 6.0 },
    { day: 'S', hours: 7.8 },
    { day: 'M', hours: 7.0 },
    { day: 'T', hours: 7.4 },
  ];

  const calorieBars = dashboard?.sevenDayCalories || [
    { day: 'Mon', percent: 44, value: 850 },
    { day: 'Tue', percent: 34, value: 650 },
    { day: 'Wed', percent: 110, value: 2110 },
    { day: 'Thu', percent: 47, value: 900 },
    { day: 'Fri', percent: 32, value: 620 },
    { day: 'Sat', percent: 79, value: 1520 },
    { day: 'Sun', percent: 24, value: 460 },
  ];

  return (
    <div className="p-4 space-y-3.5 pb-28 select-none text-charcoal bg-appBg min-h-full">
      {toastMsg && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-white text-xs font-semibold px-4 py-2 rounded-full shadow-lg border border-neutral-700 animate-fade-in flex items-center space-x-1.5">
          <span className="material-symbols-outlined text-[16px] text-[#97E432]">check_circle</span>
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-base font-bold text-neutral-900">Vitals & Telemetry</h2>
          <p className="text-[10px] text-neutral-500">Continuous Monitor & Health Connect Sync</p>
        </div>
        <button
          onClick={() => openLogVitals('glucose')}
          className="px-2.5 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-bold text-[10px] flex items-center space-x-1 active:scale-95 transition cursor-pointer"
        >
          <span className="material-symbols-outlined text-[14px]">edit</span>
          <span>Manual Entry</span>
        </button>
      </div>

      {/* Section Sub-Nav Pills */}
      <div className="bg-slate-200/70 p-1 rounded-full flex items-center shadow-inner">
        <button
          onClick={() => setSubTab('overview')}
          className={`flex-1 py-1.5 rounded-full text-xs font-bold transition text-center cursor-pointer ${
            subTab === 'overview'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          Overview
        </button>
        <button
          onClick={() => setSubTab('metabolism')}
          className={`flex-1 py-1.5 rounded-full text-xs font-bold transition text-center cursor-pointer ${
            subTab === 'metabolism'
              ? 'bg-[#97E432] text-slate-950 shadow-sm'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          Metabolism
        </button>
        <button
          onClick={() => setSubTab('devices')}
          className={`flex-1 py-1.5 rounded-full text-xs font-bold transition text-center cursor-pointer ${
            subTab === 'devices'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          Device Sync
        </button>
      </div>

      {/* SUB-TAB 1: OVERVIEW */}
      {subTab === 'overview' && (
        <div className="space-y-3.5">
          {/* Live AI Wellbeing Insight */}
          <div className="bg-limeSoft rounded-2xl p-3 border border-limeBright/30 shadow-soft">
            <div className="flex items-center space-x-2 mb-1">
              <span className="material-symbols-outlined text-emerald-800 text-[18px]">smart_toy</span>
              <span className="text-[10px] font-bold text-emerald-900 uppercase">AI Clinical Telemetry</span>
            </div>
            <p className="text-[11px] text-neutral-800 leading-snug font-medium">
              {dashboard?.clinicalInsight ||
                'Vitals stream active. Post-meal gentle walk is recommended to maintain optimal glycemic slope.'}
            </p>
            <button
              onClick={() => showToast('Walk workout initiated. Live pacing active!')}
              className="mt-2 px-2.5 py-1 bg-white text-emerald-900 rounded-lg text-[10px] font-bold shadow-sm active:scale-95 transition cursor-pointer"
            >
              Start 15m Walk
            </button>
          </div>

          {/* User Logged Readings */}
          <div className="grid grid-cols-2 gap-2.5">
            <div
              onClick={() => openLogVitals('bp')}
              className="bg-white p-3 rounded-2xl border border-neutral-100 shadow-soft cursor-pointer active:scale-95 transition"
            >
              <span className="text-[10px] font-semibold text-neutral-400 block">Blood Pressure</span>
              <div className="text-base font-bold text-neutral-900 my-0.5">
                {bp ? `${bp.valuePrimary || 128} / ${bp.valueSecondary || 82}` : '128 / 82'}{' '}
                <span className="text-[9px] font-normal text-neutral-400">mmHg</span>
              </div>
              <span className="text-[9px] text-amber-600 font-semibold bg-amber-50 px-1.5 py-0.5 rounded">
                {bp?.status || 'Controlled'}
              </span>
            </div>

            <div
              onClick={() => openLogVitals('glucose')}
              className="bg-white p-3 rounded-2xl border border-neutral-100 shadow-soft cursor-pointer active:scale-95 transition"
            >
              <span className="text-[10px] font-semibold text-neutral-400 block">Fasting Glucose</span>
              <div className="text-base font-bold text-neutral-900 my-0.5">
                {glucose ? `${glucose.valuePrimary || glucose.value || 108}` : '108'}{' '}
                <span className="text-[9px] font-normal text-neutral-400">mg/dL</span>
              </div>
              <span className="text-[9px] text-emerald-700 font-semibold bg-emerald-50 px-1.5 py-0.5 rounded">
                Optimal
              </span>
            </div>
          </div>

          {/* Continuous Sensor Grid */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="bg-white p-3 rounded-2xl border border-neutral-100 shadow-soft">
              <div className="flex justify-between items-center text-neutral-400 mb-1">
                <span className="text-[10px] font-semibold">Resting HR</span>
                <span className="material-symbols-outlined text-red-500 text-[14px]">favorite</span>
              </div>
              <div className="text-base font-bold text-neutral-900">
                {hr ? `${hr.valuePrimary || hr.value || 70}` : '70'}{' '}
                <span className="text-[10px] font-normal text-neutral-400">bpm</span>
              </div>
              <span className="text-[9px] text-neutral-400">Steady today</span>
            </div>

            <div className="bg-white p-3 rounded-2xl border border-neutral-100 shadow-soft">
              <div className="flex justify-between items-center text-neutral-400 mb-1">
                <span className="text-[10px] font-semibold">Blood Oxygen</span>
                <span className="material-symbols-outlined text-sky-500 text-[14px]">air</span>
              </div>
              <div className="text-base font-bold text-neutral-900">
                {spo2 ? `${spo2.valuePrimary || spo2.value || 98}%` : '98%'}{' '}
                <span className="text-[10px] font-normal text-neutral-400">SpO2</span>
              </div>
              <span className="text-[9px] text-emerald-600 font-medium">Optimal Range</span>
            </div>

            <div className="bg-white p-3 rounded-2xl border border-neutral-100 shadow-soft">
              <div className="flex justify-between items-center text-neutral-400 mb-1">
                <span className="text-[10px] font-semibold">Steps Tracked</span>
                <span className="material-symbols-outlined text-orange-500 text-[14px]">steps</span>
              </div>
              <div className="text-base font-bold text-neutral-900">
                {Number(steps?.valuePrimary || steps?.value || 4200).toLocaleString()}{' '}
                <span className="text-[10px] font-normal text-neutral-400">steps</span>
              </div>
              <span className="text-[9px] text-neutral-400">Live Health Connect</span>
            </div>

            <div className="bg-white p-3 rounded-2xl border border-neutral-100 shadow-soft">
              <div className="flex justify-between items-center text-neutral-400 mb-1">
                <span className="text-[10px] font-semibold">Sleep Duration</span>
                <span className="material-symbols-outlined text-indigo-500 text-[14px]">bedtime</span>
              </div>
              <div className="text-base font-bold text-neutral-900">
                {sleep?.valuePrimary ? `${Math.floor(sleep.valuePrimary)}h ${Math.round((sleep.valuePrimary % 1) * 60)}m` : '7h 15m'}
              </div>
              <span className="text-[9px] text-emerald-600 font-medium">Restful Quality</span>
            </div>
          </div>

          {/* 7-Day Sleep Chart Mini */}
          <div className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100">
            <div className="flex justify-between items-center mb-3">
              <h4 className="text-xs font-bold text-neutral-900">7-Day Sleep Telemetry</h4>
              <span className="text-[10px] font-medium text-neutral-400">Avg: 7h 12m</span>
            </div>
            <div className="flex items-end justify-between h-16 px-2">
              {sleepBars.map((bar, idx) => {
                const heightPct = Math.min(100, (Number(bar.hours) / 9) * 100);
                const isToday = idx === sleepBars.length - 1;
                return (
                  <div key={idx} className="flex flex-col items-center gap-1">
                    <div
                      className={`w-4 rounded-t transition-all ${
                        isToday ? 'bg-[#97E432]' : 'bg-indigo-200'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    ></div>
                    <span className={`text-[8px] ${isToday ? 'font-bold text-neutral-900' : 'text-neutral-400'}`}>
                      {bar.day}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: METABOLISM & CALORIES */}
      {subTab === 'metabolism' && (
        <div className="space-y-4">
          {/* Segmented Tab Pill */}
          <div className="bg-white/90 backdrop-blur p-1 rounded-full shadow-soft flex items-center justify-between border border-slate-100">
            {['kcal', 'water', 'pacing'].map((tab) => (
              <button
                key={tab}
                onClick={() => setMetabolismSegment(tab)}
                className={`flex-1 py-1.5 text-center text-xs font-bold rounded-full transition-all cursor-pointer capitalize ${
                  metabolismSegment === tab
                    ? 'bg-[#84CC16] text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab === 'kcal' ? 'Kcal' : tab === 'water' ? 'Water' : 'Pacing'}
              </button>
            ))}
          </div>

          {/* Calories Main Card */}
          <div className="bg-white rounded-3xl p-5 shadow-soft border border-slate-50 relative">
            <div className="flex justify-between items-baseline mb-4">
              <div>
                <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">Calories</span>
                <div className="flex items-baseline space-x-1.5 mt-0.5">
                  <span className="text-3xl font-extrabold text-slate-900 tracking-tight">
                    {calorieBars[2]?.value || 1250}
                  </span>
                  <span className="text-xs font-medium text-slate-400">Kcal</span>
                </div>
              </div>
              <div className="text-right">
                <span className="text-xs font-medium text-slate-400">
                  Target: <strong className="text-slate-700 font-semibold">1920 Kcal</strong>
                </span>
              </div>
            </div>

            {/* Weekly Bar Chart */}
            <div className="pt-3 pb-1">
              <div className="h-40 flex items-end justify-between px-1">
                {calorieBars.map((item, idx) => {
                  const isHighlight = item.percent >= 100;
                  return (
                    <div key={idx} className="flex flex-col items-center flex-1">
                      <span className={`text-[10px] font-semibold mb-1.5 ${isHighlight ? 'text-[#65A30D] font-bold' : 'text-slate-400'}`}>
                        {item.percent}%
                      </span>
                      <div
                        className={`w-3.5 rounded-full transition-all ${
                          isHighlight
                            ? 'bg-[#84CC16] shadow-md shadow-lime-200 ring-2 ring-lime-300'
                            : item.percent > 50
                            ? 'bg-[#D9F99D]/90'
                            : 'border border-slate-200 bg-slate-100'
                        }`}
                        style={{ height: `${Math.min(100, (item.percent / 120) * 120)}px` }}
                      ></div>
                      <span className={`text-[11px] mt-2 ${isHighlight ? 'font-bold text-slate-900' : 'font-medium text-slate-400'}`}>
                        {item.day}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Biometric 2x2 Grid */}
          <div className="grid grid-cols-2 gap-3">
            {/* Exercise */}
            <div className="bg-white rounded-2xl p-4 shadow-soft border border-slate-50 flex flex-col justify-between">
              <div className="flex items-center space-x-2">
                <div className="w-7 h-7 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <span className="material-symbols-outlined text-[15px]">fitness_center</span>
                </div>
                <span className="text-xs font-semibold text-slate-700">Exercise</span>
              </div>
              <div className="text-sm font-bold text-slate-900 my-2">
                {exercise?.valuePrimary ? (exercise.valuePrimary / 60).toFixed(1) : '1.5'}{' '}
                <span className="text-xs font-medium text-slate-400">hours</span>
              </div>
              <span className="text-[10px] text-slate-400">Heart pacing optimal</span>
            </div>

            {/* BPM */}
            <div className="bg-white rounded-2xl p-4 shadow-soft border border-slate-50 flex flex-col justify-between">
              <div className="flex items-center space-x-2">
                <div className="w-7 h-7 rounded-full bg-rose-50 text-rose-500 flex items-center justify-center">
                  <span className="material-symbols-outlined text-[15px] animate-pulse">favorite</span>
                </div>
                <span className="text-xs font-semibold text-slate-700">BPM</span>
              </div>
              <div className="text-sm font-bold text-slate-900 my-2">
                {hr?.valuePrimary || 72} <span className="text-xs font-medium text-slate-400">bpm</span>
              </div>
              <span className="text-[10px] text-emerald-600 font-medium">Resting Live Stream</span>
            </div>

            {/* Weight */}
            <div className="bg-white rounded-2xl p-4 shadow-soft border border-slate-50 flex flex-col justify-between">
              <div className="flex items-center space-x-2">
                <div className="w-7 h-7 rounded-full bg-amber-50 text-amber-500 flex items-center justify-center">
                  <span className="material-symbols-outlined text-[15px]">scale</span>
                </div>
                <span className="text-xs font-semibold text-slate-700">Weight</span>
              </div>
              <div className="my-2 flex items-baseline space-x-1.5">
                <span className="text-lg font-bold text-slate-900">{weight?.valuePrimary || 74.2}</span>
                <span className="text-xs font-medium text-slate-400">kg</span>
              </div>
              <span className="text-[10px] text-slate-400">Past 30 days loss</span>
            </div>

            {/* Water */}
            <div
              onClick={handleLogWater}
              className="bg-white rounded-2xl p-4 shadow-soft border border-slate-50 flex flex-col justify-between cursor-pointer active:scale-95 transition"
            >
              <div className="flex items-center space-x-2">
                <div className="w-7 h-7 rounded-full bg-sky-50 text-sky-500 flex items-center justify-center">
                  <span className="material-symbols-outlined text-[15px]">water_drop</span>
                </div>
                <span className="text-xs font-semibold text-slate-700">Water</span>
              </div>
              <div className="text-sm font-bold text-slate-900 my-2">
                {water?.value || water?.valuePrimary || 6}{' '}
                <span className="text-xs font-medium text-slate-400">/ 8 glasses</span>
              </div>
              <span className="text-[10px] text-sky-600 font-medium">Tap to log +1</span>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: CONNECTED DEVICES */}
      {subTab === 'devices' && (
        <div className="space-y-4">
          {/* Bento Preview */}
          <div className="bg-white rounded-2xl p-4 border border-slate-100 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#84cc16] opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#84cc16]"></span>
                </span>
                <h3 className="text-xs font-bold text-slate-800 tracking-wide uppercase">
                  Live Telemetry Pipeline
                </h3>
              </div>
              <span className="text-[10px] font-bold text-[#1a2e05] bg-[#f7fee7] border border-[#bef264] px-2 py-0.5 rounded-full">
                Health Connect Active
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="bg-[#f8fafc] rounded-xl p-3 border border-slate-100 flex flex-col items-center justify-center text-center">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">HR Stream</span>
                <div className="text-[17px] font-black text-slate-900">
                  {hr?.valuePrimary || 72} <span className="text-[11px] font-semibold text-slate-500">BPM</span>
                </div>
                <span className="text-[9px] text-emerald-600 font-semibold mt-1">Steady</span>
              </div>

              <div className="bg-[#f8fafc] rounded-xl p-3 border border-slate-100 flex flex-col items-center justify-center text-center">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">CGM Stream</span>
                <div className="text-[17px] font-black text-slate-900">
                  {glucose?.valuePrimary || 108} <span className="text-[11px] font-semibold text-slate-500">mg/dL</span>
                </div>
                <span className="text-[9px] text-[#365314] bg-[#ecfccb] px-1.5 py-0.2 rounded-full font-bold mt-1">Optimal</span>
              </div>

              <div className="bg-[#f8fafc] rounded-xl p-3 border border-slate-100 flex flex-col items-center justify-center text-center">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Recovery</span>
                <div className="text-[17px] font-black text-slate-900">91%</div>
                <span className="text-[9px] text-[#365314] bg-[#ecfccb] px-1.5 py-0.2 rounded-full font-bold mt-1">Prime</span>
              </div>
            </div>
          </div>

          {/* Sensor List */}
          <div className="bg-white rounded-2xl p-3 shadow-soft border border-neutral-100 space-y-2">
            <h4 className="text-xs font-bold text-neutral-900 mb-2">Configured Health Sensors</h4>
            {devices.map((device) => (
              <div key={device.id} className="flex items-center justify-between py-2 border-b border-neutral-50 last:border-0">
                <div className="flex items-center space-x-2.5">
                  <span className="material-symbols-outlined text-[18px] text-neutral-600">
                    {device.device_type === 'CGM'
                      ? 'bloodtype'
                      : device.device_type === 'BP_CUFF'
                      ? 'stethoscope'
                      : 'watch'}
                  </span>
                  <div>
                    <span className="text-xs font-bold text-neutral-900 block">{device.device_name}</span>
                    <span className="text-[10px] text-neutral-400 capitalize">{device.device_type.toLowerCase()}</span>
                  </div>
                </div>
                <button
                  onClick={() => toggleDevice(device)}
                  className={`w-10 h-5 rounded-full p-0.5 transition-colors cursor-pointer ${
                    device.is_connected ? 'bg-[#97E432]' : 'bg-neutral-300'
                  }`}
                >
                  <div
                    className={`w-4 h-4 rounded-full bg-white shadow-md transform transition-transform ${
                      device.is_connected ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  ></div>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
