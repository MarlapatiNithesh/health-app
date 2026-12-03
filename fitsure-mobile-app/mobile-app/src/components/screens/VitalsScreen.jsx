import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useLiveData } from '../../hooks/useLiveData';
import { MetricDetailScreen } from './MetricDetailScreen';
import { WatchSync } from './WatchSync';
import { useBleWatch } from '../../native/useBleWatch';

// How a reading's status from the server (good / watch / high / low / urgent) is coloured
const LEVEL_STYLE = {
  good: 'text-emerald-700 bg-emerald-50',
  watch: 'text-amber-600 bg-amber-50',
  low: 'text-amber-600 bg-amber-50',
  high: 'text-red-700 bg-red-50',
  urgent: 'text-red-700 bg-red-50',
};


export function VitalsScreen({ openLogVitals, onOpenScreen }) {
  const [subTab, setSubTab] = useState('overview'); // 'overview' | 'devices'
  const [toastMsg, setToastMsg] = useState('');
  const [metricOpen, setMetricOpen] = useState(null); // which number's history is open
  const ble = useBleWatch(); // the watch over Bluetooth; lives here so it keeps running while other tabs are open

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3000);
  };

  // Everything on this screen comes from the server and reloads whenever something is saved
  const { data, loading, error, reload } = useLiveData(async () => {
    const [vitals, today, stats, day, bp, glucose, phone, devices, calSeries, distSeries] = await Promise.all([
      api.getVitals(),
      api.getTodayDashboard().catch(() => null),
      api.getNutritionStats(7).catch(() => null),
      api.getNutritionDay().catch(() => null),
      api.getVitalsHistory('blood_pressure', 30).catch(() => null),
      api.getVitalsHistory('blood_glucose', 30).catch(() => null),
      api.getPhoneHealthConnection().catch(() => null),
      api.getDevices().catch(() => null),
      api.getVitalsSeries('calories', 'D').catch(() => null),
      api.getVitalsSeries('distance', 'D').catch(() => null),
    ]);
    return { vitals, today, stats, day, bp, glucose, phone: phone?.connection ?? phone?.data ?? null, devices, calToday: calSeries?.summary?.headline ?? null, distToday: distSeries?.summary?.headline ?? null };
  }, [], { cacheKey: 'vitals_screen_overview' });

  const vitals = data?.vitals ?? null;
  const today = data?.today ?? null;
  const stats = data?.stats ?? null;
  const day = data?.day ?? null;
  const deviceItems = data?.devices?.items ?? [];

  const loggedBp = vitals?.logged?.find((r) => r.metric === 'blood_pressure') ?? null;
  const loggedGlucose = vitals?.logged?.find((r) => r.metric === 'blood_glucose') ?? null;
  const bpStatus = data?.bp?.summary?.latest ?? null;
  const glucoseStatus = data?.glucose?.summary?.latest ?? null;
  const watch = vitals?.watch ?? {};
  const insight = vitals?.insight ?? null;
  const heartBpm = ble.heartRate?.bpm ?? today?.heartRate?.bpm ?? watch.restingHeartRate?.value ?? null;
  const liveSpo2 = ble.spo2?.percent ?? watch.spo2?.value ?? null;
  const liveHrv = ble.heartRate?.hrvMs ?? watch.hrv?.value ?? null;
  const liveTemp = ble.vitals?.temperature?.value ?? watch.temperature?.value ?? null;
  const liveBpLabel = ble.vitals?.bloodPressure
    ? `${ble.vitals.bloodPressure.systolic} / ${ble.vitals.bloodPressure.diastolic}`
    : (loggedBp ? loggedBp.value.replace('/', ' / ') : '– / –');
  const liveGlucoseVal = ble.vitals?.blood_glucose?.value ?? loggedGlucose?.value ?? '–';
  const steps = watch.steps?.value ?? today?.recentActivity?.steps ?? 0;
  const stepsGoal = watch.steps?.goal ?? today?.weeklyProgress?.stepsGoal ?? 8000;

  const targetGlasses = day?.water?.targetGlasses ?? stats?.targetWaterGlasses ?? 8;
  const glasses = day?.water?.glasses ?? 0;

  // Drink Water on Home opens the water screen here: the person picks how much, nothing is added on its own
  useEffect(() => {
    const apply = () => {
      let focus = null;
      try { focus = sessionStorage.getItem('fitsure:vitals-focus'); sessionStorage.removeItem('fitsure:vitals-focus'); } catch { /* ignore */ }
      if (focus === 'water') { setSubTab('overview'); setMetricOpen('hydration'); }
    };
    apply();
    window.addEventListener('fitsure:vitals-focus', apply); // the tab stays open, so Home tells it
    const onDevicesChanged = () => reload?.();
    window.addEventListener('fitsure:devices-changed', onDevicesChanged);
    return () => {
      window.removeEventListener('fitsure:vitals-focus', apply);
      window.removeEventListener('fitsure:devices-changed', onDevicesChanged);
    };
  }, [reload]);

  const handleAcceptInsight = async () => {
    try {
      await api.acceptVitalsInsight(insight.suggestion.key);
      showToast(`${insight.suggestion.label} added to today`);
    } catch (err) {
      showToast(err?.message || 'Could not add it to today');
    }
  };


  if (metricOpen) {
    return <MetricDetailScreen metric={metricOpen} onBack={() => setMetricOpen(null)} openLogVitals={openLogVitals} />;
  }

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
          <h2 className="text-base font-black text-neutral-900 leading-tight">Vitals & Telemetry</h2>
          <p className="text-[11px] text-neutral-500">
            {ble.watch && ['connected', 'connected_no_heart_rate'].includes(ble.state)
              ? `Live BLE connected: ${ble.watch.name}`
              : ble.watch && ble.state === 'out_of_range'
                ? `${ble.watch.name} out of Bluetooth range · showing last synced data`
                : (vitals?.syncedLabel ?? (loading ? 'Loading…' : 'No watch connected'))}
          </p>
        </div>
        <button
          onClick={() => openLogVitals('glucose')}
          className="px-2.5 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-bold text-[11px] flex items-center space-x-1 active:scale-95 transition cursor-pointer"
        >
          <span className="material-symbols-outlined text-[14px]">edit</span>
          <span>Manual Entry</span>
        </button>
      </div>

      {error && !vitals && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-3 flex items-center justify-between">
          <span className="text-xs font-bold text-red-800">Could not reach FitSure. Check your internet.</span>
          <button
            onClick={reload}
            className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-bold active:scale-95 transition cursor-pointer"
          >
            Try again
          </button>
        </div>
      )}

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
          {insight && (
            <div className="bg-limeSoft rounded-2xl p-3 border border-limeBright/30 shadow-soft">
              <div className="flex items-center space-x-2 mb-1">
                <span className="material-symbols-outlined text-emerald-800 text-[18px]">smart_toy</span>
                <span className="text-[11px] font-bold text-emerald-900 uppercase">AI Clinical Telemetry</span>
              </div>
              <p className="text-xs text-neutral-800 leading-snug font-medium">
                <strong>{insight.title}.</strong> {insight.body}
              </p>
              {insight.suggestion && (
                <button
                  onClick={handleAcceptInsight}
                  disabled={insight.accepted}
                  className="mt-2 px-2.5 py-1 bg-white text-emerald-900 rounded-lg text-[11px] font-bold shadow-sm active:scale-95 transition cursor-pointer disabled:opacity-70"
                >
                  {insight.accepted ? 'Added to today ✓' : `Add ${insight.suggestion.label} to today`}
                </button>
              )}
            </div>
          )}

          {/* Every number is a button: it opens that number's history (Day, Week, Month, 3 Months, Year) */}
          {(() => {
            const Tile = ({ id, label, icon, tone, value, unit, note, noteTone = 'text-neutral-400', onClick }) => (
              <button type="button" onClick={onClick || (() => setMetricOpen(id))} className="text-left bg-white p-3 rounded-2xl border border-neutral-100 shadow-soft active:scale-95 transition cursor-pointer">
                <div className="flex justify-between items-center text-neutral-400 mb-1">
                  <span className="text-[11px] font-semibold">{label}</span>
                  <span className={`material-symbols-outlined text-[14px] ${tone}`}>{icon}</span>
                </div>
                <div className="text-base font-black text-neutral-900">{value} <span className="text-[11px] font-normal text-neutral-400">{unit}</span></div>
                <span className={`text-[10px] font-medium ${noteTone}`}>{note}</span>
              </button>
            );
            return (
              <div className="grid grid-cols-2 gap-2.5">
                <Tile id="steps" label="Steps" icon="directions_walk" tone="text-orange-500" value={steps.toLocaleString()} unit="steps" note={`${Math.min(100, Math.round((steps / stepsGoal) * 100))}% of goal`} />
                <Tile id="calories" label="Calories burned" icon="local_fire_department" tone="text-amber-500" value={data?.calToday != null ? Math.round(data.calToday).toLocaleString() : '–'} unit="kcal" note={data?.calToday != null ? 'From your phone today' : 'No data yet'} />
                <Tile id="heart_rate" label="Heart rate" icon="favorite" tone="text-red-500" value={ble.heartRate ? ble.heartRate.bpm : (watch.restingHeartRate ? watch.restingHeartRate.value : (heartBpm ?? '–'))} unit="bpm" note={ble.heartRate ? 'Live from BLE watch' : (watch.restingHeartRate?.note || (heartBpm ? 'Latest reading' : 'No data yet'))} noteTone={ble.heartRate ? 'text-emerald-600' : 'text-neutral-400'} />
                <Tile id="blood_glucose" label={loggedGlucose?.label || 'Blood glucose'} icon="bloodtype" tone="text-violet-500" value={liveGlucoseVal} unit="mg/dL" note={ble.vitals?.blood_glucose ? 'Live from BLE sensor' : (loggedGlucose ? (glucoseStatus?.statusLabel || loggedGlucose.when) : 'Tap to see history')} noteTone={ble.vitals?.blood_glucose ? 'text-emerald-600' : (LEVEL_STYLE[glucoseStatus?.status] ? '' : 'text-neutral-400')} />
                <Tile id="spo2" label="Blood oxygen" icon="air" tone="text-sky-500" value={liveSpo2 != null ? `${liveSpo2}%` : '–'} unit="SpO2" note={ble.spo2 ? 'Live from BLE watch' : (watch.spo2?.note || 'No data yet')} noteTone={watch.spo2?.status === 'out_of_range' ? 'text-amber-600' : 'text-emerald-600'} />
                <Tile id="sleep" label="Sleep" icon="bedtime" tone="text-indigo-500" value={watch.sleep ? watch.sleep.label : '–'} unit="" note={watch.sleep?.deltaLabel || 'No sleep data yet'} noteTone="text-emerald-600" />
                <Tile id="distance" label="Distance" icon="route" tone="text-teal-500" value={data?.distToday != null ? (data.distToday / 1000).toFixed(1) : '–'} unit="km" note={data?.distToday != null ? 'From your phone today' : 'No data yet'} />
                <Tile id="hydration" label="Water" icon="water_drop" tone="text-sky-500" value={glasses} unit={`/ ${targetGlasses} glasses`} note={`${Math.min(100, Math.round((glasses / targetGlasses) * 100))}% of goal`} />
                <Tile id="bp" label="Blood pressure" icon="monitor_heart" tone="text-rose-500" value={liveBpLabel} unit="mmHg" note={ble.vitals?.bloodPressure ? 'Live from BLE cuff' : (loggedBp ? (bpStatus?.statusLabel || loggedBp.when) : 'Tap to log')} onClick={() => openLogVitals('bp')} />
                {(liveHrv != null || ble.watch) && (
                  <Tile id="hrv" label="HRV" icon="ecg_heart" tone="text-fuchsia-500" value={liveHrv ?? '–'} unit="ms" note={ble.heartRate?.hrvMs != null ? 'Live RMSSD over BLE' : (liveHrv != null ? 'Latest RMSSD/SDNN' : 'Waiting for RR intervals')} onClick={() => setSubTab('devices')} />
                )}
                {(liveTemp != null || ble.watch) && (
                  <Tile id="temperature" label="Body temp" icon="device_thermostat" tone="text-amber-500" value={liveTemp ?? '–'} unit="°C" note={ble.vitals?.temperature ? 'Live from BLE thermometer' : (liveTemp != null ? 'Latest reading' : 'Not broadcast by watch')} onClick={() => setSubTab('devices')} />
                )}
              </div>
            );
          })()}
          {!watch.restingHeartRate && !watch.spo2 && !watch.sleep && heartBpm == null && liveSpo2 == null && (
            <div className="rounded-2xl bg-white border border-neutral-100 shadow-soft p-3.5 space-y-1.5">
              <p className="text-xs font-bold text-neutral-900">Why are heart rate, oxygen and sleep empty?</p>
              <p className="text-[11px] text-neutral-600 leading-snug">FitSure only shows what your phone or watch really measured. Your watch keeps these in its own app. Open that app, find Health Connect in its settings and turn sharing on for heart rate, blood oxygen and sleep. They then appear here by themselves.</p>
              <button type="button" onClick={() => setSubTab('devices')} className="text-[11px] font-bold text-neutral-800 underline cursor-pointer">Or connect the watch over Bluetooth</button>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: DEVICE SYNC: connect a watch over Bluetooth */}
      {subTab === 'devices' && (
        <WatchSync
          ble={ble}
          serverWatch={deviceItems.find((d) => d.provider === 'ble_watch') ?? null}
          latest={{ hr: watch.restingHeartRate, spo2: watch.spo2, hrv: watch.hrv, temperature: watch.temperature, sleep: watch.sleep, steps: watch.steps }}
          otherDevices={deviceItems.filter((d) => d.provider !== 'ble_watch')}
        />
      )}
    </div>
  );
}
