import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useBleWatch } from '../../native/useBleWatch';
import { WatchSync } from './WatchSync';

export default function DeviceDiagnosticsScreen({ onOpenScreen }) {
  const ble = useBleWatch();
  const [toastText, setToastText] = useState('');
  const [devices, setDevices] = useState([]);
  const [vitals, setVitals] = useState(null);
  const [loading, setLoading] = useState(true);

  const showToast = (msg) => {
    setToastText(msg);
    setTimeout(() => setToastText(''), 2500);
  };

  const refreshAll = async () => {
    setLoading(true);
    try {
      const [devRes, vitRes] = await Promise.allSettled([api.getDevices(), api.getVitals()]);
      if (devRes.status === 'fulfilled') setDevices(devRes.value?.items || []);
      if (vitRes.status === 'fulfilled') setVitals(vitRes.value);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { refreshAll(); }, []);

  const serverWatch = devices.find((d) => d.provider === 'ble_watch') || null;
  const otherDevices = devices.filter((d) => d.provider !== 'ble_watch');
  const cap = ble.capabilities;
  const latest = {
    hr: vitals?.watch?.restingHeartRate,
    spo2: vitals?.watch?.spo2,
    hrv: vitals?.watch?.hrv,
    temperature: vitals?.watch?.temperature,
    sleep: vitals?.watch?.sleep,
    steps: vitals?.watch?.steps,
  };

  return (
    <div className="relative w-full max-w-[430px] mx-auto min-h-screen bg-[#faf8ff] text-[#131b2e] flex flex-col justify-between font-sans select-none overflow-x-hidden">
      {/* Header */}
      <header className="fixed top-0 w-full max-w-[430px] z-50 bg-[#faf8ff]/90 backdrop-blur-xl border-b border-slate-100 shadow-xs">
        <div className="h-16 px-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenScreen?.('wearable_sync')}
              aria-label="Go back"
              className="w-10 h-10 rounded-full flex items-center justify-center text-slate-800 hover:bg-slate-100"
            >
              <span className="material-symbols-outlined text-[24px]">arrow_back</span>
            </button>
            <div className="flex flex-col">
              <h1 className="text-[16px] font-bold text-slate-900 leading-tight">Device Diagnostics</h1>
              <span className="text-[11px] text-slate-500 flex items-center gap-1">
                <span className={`w-1.5 h-1.5 rounded-full ${ble.state === 'connected' ? 'bg-emerald-500' : 'bg-slate-400'}`}></span>
                {ble.available ? ble.stateText : (devices.some((d) => d.status === 'connected') ? 'BLE / Health Connect Linked' : 'No Live BLE Session')}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={refreshAll}
            className="w-8 h-8 rounded-full bg-lime-500 text-slate-950 font-bold flex items-center justify-center shadow-xs"
            aria-label="Refresh device diagnostics"
          >
            <span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-spin' : ''}`}>refresh</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full pt-20 pb-28 px-4 space-y-3.5 overflow-y-auto">
        {/* Live GATT & Health Capability Matrix */}
        <div className="p-4 rounded-3xl bg-white border border-slate-100 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400">GATT Capability Telemetry</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${ble.watch ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
              {ble.watch ? `${ble.services.length} GATT Services` : 'Idle'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="p-2.5 rounded-2xl bg-slate-50">
              <span className="text-[10px] text-slate-500 font-semibold">HR (0x180D)</span>
              <p className="text-sm font-black text-slate-900 mt-0.5">{ble.heartRate ? `${ble.heartRate.bpm} bpm` : (cap?.hasHeartRate ? 'Subscribed' : '—')}</p>
            </div>
            <div className="p-2.5 rounded-2xl bg-slate-50">
              <span className="text-[10px] text-slate-500 font-semibold">SpO2 (0x1822)</span>
              <p className="text-sm font-black text-slate-900 mt-0.5">{ble.spo2 ? `${ble.spo2.percent}%` : (cap?.hasSpo2 ? 'Subscribed' : '—')}</p>
            </div>
            <div className="p-2.5 rounded-2xl bg-slate-50">
              <span className="text-[10px] text-slate-500 font-semibold">Battery</span>
              <p className="text-sm font-black text-slate-900 mt-0.5">{ble.battery != null ? `${ble.battery}%` : (serverWatch?.batteryPct != null ? `${serverWatch.batteryPct}%` : '—')}</p>
            </div>
          </div>

          {ble.deviceInfo && (ble.deviceInfo.manufacturer || ble.deviceInfo.model || ble.deviceInfo.firmwareRevision) && (
            <div className="text-[11px] text-slate-600 bg-slate-50 rounded-xl px-3 py-2">
              {[ble.deviceInfo.manufacturer, ble.deviceInfo.model, ble.deviceInfo.firmwareRevision && `FW ${ble.deviceInfo.firmwareRevision}`].filter(Boolean).join(' · ')}
            </div>
          )}
        </div>

        {/* Full Live WatchSync & Cloud Connectors */}
        <WatchSync
          ble={ble}
          serverWatch={serverWatch}
          otherDevices={otherDevices}
          latest={latest}
          onWearableChanged={() => { refreshAll(); showToast('Updated wearable connection'); }}
        />

        {/* Registered Devices from Server */}
        <div className="space-y-2.5">
          <h2 className="text-xs font-black text-slate-900 uppercase tracking-wider px-1">Registered Sensors ({devices.length})</h2>
          {devices.length === 0 && (
            <div className="p-4 rounded-2xl bg-white border border-slate-100 text-xs text-slate-500 text-center">
              No wearable sensors linked yet. Pair a BLE device or connect a cloud account above.
            </div>
          )}
          {devices.map((d) => (
            <div key={d.id} className="p-3.5 rounded-2xl bg-white border border-slate-100 shadow-xs flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h4 className="text-xs font-bold text-slate-900 truncate">{d.model || d.provider}</h4>
                  <span className={`w-2 h-2 rounded-full ${d.status === 'connected' ? 'bg-emerald-500' : 'bg-slate-300'}`}></span>
                </div>
                <p className="text-[11px] text-slate-500 truncate">
                  {d.metrics?.length ? d.metrics.join(', ') : 'No active metrics'}{d.lastSyncAt ? ` · ${new Date(d.lastSyncAt).toLocaleString()}` : ''}
                </p>
              </div>
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 shrink-0">
                {d.status}
              </span>
            </div>
          ))}
        </div>
      </main>

      {/* Floating Toast */}
      {toastText && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-slate-900 text-white text-xs font-bold shadow-xl flex items-center gap-2 z-50">
          <span className="material-symbols-outlined text-lime-400 text-[18px]">info</span>
          <span>{toastText}</span>
        </div>
      )}
    </div>
  );
}

