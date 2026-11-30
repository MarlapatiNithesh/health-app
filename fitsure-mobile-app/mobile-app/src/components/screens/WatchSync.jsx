import React from 'react';
import { kindOf } from '../../native/useBleWatch';

const signal = (rssi) => (rssi == null ? '' : rssi >= -55 ? 'Very close' : rssi >= -70 ? 'Near' : 'Far');
const ago = (ts) => {
  if (!ts) return '';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return s < 60 ? 'just now' : `${Math.round(s / 60)} min ago`;
};

// Device Sync: connect a watch over Bluetooth. Heart rate arrives live; sleep, steps and more come from the watch's own
// app through Health Connect, which FitSure already reads.
function DeviceRow({ d, ble, working, connected, on }) {
  const kind = kindOf(d);
  const mine = ble.watch?.id === d.id && connected;
  return (
    <div className="flex items-center justify-between gap-2.5 rounded-xl border border-neutral-100 bg-neutral-50 px-3 py-2">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${kind.key === 'watch' ? 'bg-lime-100 text-lime-800' : 'bg-neutral-200 text-neutral-600'}`}>
          <span className="material-symbols-outlined text-[18px]">{kind.icon}</span>
        </span>
        <div className="min-w-0">
          <p className="text-xs font-bold text-neutral-900 truncate">{d.name}</p>
          <p className="text-[10px] text-neutral-500">{[kind.label, on ? 'Connected to phone' : signal(d.rssi)].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      <button type="button" disabled={working || mine} onClick={() => ble.connect(d.id, d.name)} className="px-3 py-1.5 rounded-lg bg-neutral-900 text-white font-bold text-xs shrink-0 disabled:opacity-40 cursor-pointer">
        {mine ? 'Connected' : 'Connect'}
      </button>
    </div>
  );
}

const when = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `today ${t}` : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${t}`;
};

export function WatchSync({ ble, serverWatch, otherDevices = [], latest = {} }) {
  const connected = ble.watch && ['connected', 'connected_no_heart_rate', 'paired'].includes(ble.state);
  const working = ['connecting', 'discovering', 'pairing_may_prompt'].includes(ble.state);
  const live = Boolean(ble.watch) && ['connected', 'connected_no_heart_rate'].includes(ble.state);
  const pairedOnly = !live && !working && (ble.state === 'paired' || (serverWatch?.status === 'connected' && !(serverWatch?.metrics || []).includes('heart_rate')));
  const deviceName = ble.watch?.name || serverWatch?.model || '';
  const sharesHr = ble.watch ? ble.watch.heartRate !== false : (serverWatch?.metrics || []).includes('heart_rate');
  const rows = [
    ble.heartRate
      ? { label: 'Heart rate', value: `${ble.heartRate.bpm} bpm, live`, ok: true, note: 'Measured by the watch right now.' }
      : latest.hr
        ? { label: 'Heart rate', value: `${latest.hr.value} bpm, ${when(latest.hr.recordedAt)}`, ok: true, note: sharesHr ? 'The last reading saved to your health record.' : 'The last reading saved from your phone or watch app.' }
        : { label: 'Heart rate', value: 'nothing saved yet', ok: false, note: sharesHr ? 'Waiting for the watch. Keep it on your wrist and near the phone.' : 'This watch does not send heart rate over Bluetooth. Turn on Health Connect sharing in the watch app to get it.' },
    latest.spo2
      ? { label: 'Blood oxygen', value: `${latest.spo2.value}%, ${when(latest.spo2.recordedAt)}`, ok: true, note: 'The last reading saved to your health record.' }
      : { label: 'Blood oxygen', value: 'nothing saved yet', ok: false, note: 'Most watches keep blood oxygen in their own app. Turn on Health Connect sharing there and it appears here.' },
    latest.sleep
      ? { label: 'Sleep', value: latest.sleep.label, ok: true, note: 'Read from Health Connect.' }
      : { label: 'Sleep', value: 'nothing saved yet', ok: false, note: 'Comes from the watch app through Health Connect.' },
    latest.steps
      ? { label: 'Steps today', value: Number(latest.steps.value).toLocaleString(), ok: true, note: 'Read from Health Connect.' }
      : { label: 'Steps today', value: 'nothing saved yet', ok: false, note: 'Comes from your phone or the watch app through Health Connect.' },
  ];
  const mine = [...ble.savedDevices, ...ble.already.filter((a) => !ble.savedDevices.some((s) => s.id === a.id))];
  const mineIds = new Set(mine.map((d) => d.id));

  if (!ble.available) {
    return (
      <div className="bg-white rounded-2xl p-4 shadow-soft border border-neutral-100 space-y-1.5">
        <h3 className="text-xs font-bold text-neutral-900">Connect a watch</h3>
        <p className="text-[11px] text-neutral-600 leading-snug">Open the FitSure app on your phone to connect a watch over Bluetooth.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* My watch: which device, and what it is really sending */}
      <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-neutral-900">My watch</h3>
          <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full ${live ? 'bg-emerald-100 text-emerald-800' : working ? 'bg-amber-100 text-amber-800' : pairedOnly ? 'bg-sky-100 text-sky-800' : 'bg-neutral-100 text-neutral-500'}`}>
            {live ? 'Connected' : working ? 'Connecting' : pairedOnly ? 'Paired' : 'Not connected'}
          </span>
        </div>

        {deviceName ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold text-neutral-900 truncate">{deviceName}</p>
                <p className="text-[10px] text-neutral-500">{pairedOnly ? 'Paired with your phone' : ble.stateText}{ble.battery != null ? ` · Battery ${ble.battery}%` : serverWatch?.batteryPct != null ? ` · Battery ${serverWatch.batteryPct}%` : ''}</p>
              </div>
              {ble.heartRate && (
                <div className="text-right shrink-0">
                  <p className="text-xl font-black text-neutral-900 leading-none">{ble.heartRate.bpm}<span className="text-[10px] font-semibold text-neutral-400 ml-0.5">bpm</span></p>
                  <p className="text-[9px] font-semibold text-red-500 flex items-center justify-end gap-0.5"><span className="material-symbols-outlined text-[11px] animate-pulse">favorite</span>live</p>
                </div>
              )}
            </div>

            {/* What is arriving from it */}
            <div className="space-y-1.5">
              {rows.map((r) => (
                <div key={r.label} className="flex items-start gap-2 rounded-xl bg-neutral-50 border border-neutral-100 px-2.5 py-2">
                  <span className={`material-symbols-outlined text-[16px] mt-0.5 ${r.ok ? 'text-emerald-600' : 'text-neutral-400'}`}>{r.ok ? 'check_circle' : 'info'}</span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-neutral-900">{r.label}: <span className={r.ok ? 'text-neutral-900' : 'text-neutral-500'}>{r.value}</span></p>
                    <p className="text-[10px] text-neutral-500 leading-snug">{r.note}</p>
                  </div>
                </div>
              ))}
            </div>

            {live && <p className="text-[10px] text-neutral-500">Heart rate is saved to your health record every 30 seconds{ble.saved ? ` · last saved ${ago(ble.saved)}` : ''}.</p>}
            <button type="button" onClick={ble.disconnect} className="w-full py-2 rounded-xl bg-white border border-neutral-300 text-neutral-700 font-bold text-xs cursor-pointer">{live || pairedOnly ? 'Disconnect' : 'Forget this watch'}</button>
          </>
        ) : (
          <p className="text-[11px] text-neutral-500">No watch is connected yet. Choose one below.</p>
        )}
      </section>

      {/* My devices: saved in the phone's Bluetooth settings, like the phone's own list */}
      {mine.length > 0 && (
        <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 space-y-2">
          <h3 className="text-xs font-bold text-neutral-900">My devices</h3>
          <p className="text-[10px] text-neutral-500 -mt-1">Saved in your phone's Bluetooth</p>
          {mine.map((d) => <DeviceRow key={d.id} d={d} ble={ble} working={working} connected={connected} on={ble.already.some((a) => a.id === d.id)} />)}
        </section>
      )}

      {/* Available devices: what the phone's Bluetooth sees, with their own names */}
      <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-xs font-bold text-neutral-900">Available devices</h3>
            <p className="text-[10px] text-neutral-500">{ble.scanning ? 'Searching…' : ble.devices.length ? `${ble.devices.length} found` : 'Tap Scan to search'}</p>
          </div>
          <button type="button" onClick={ble.scanning ? ble.stop : ble.scan} className={`px-3 py-1.5 rounded-xl font-bold text-xs cursor-pointer ${ble.scanning ? 'bg-white border border-neutral-300 text-neutral-700' : 'bg-[#97E432] text-neutral-950 shadow-xs'}`}>
            {ble.scanning ? 'Stop' : ble.devices.length ? 'Scan again' : 'Scan'}
          </button>
        </div>

        {ble.error && <p className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-[11px] font-bold text-amber-950 leading-snug">{ble.error}</p>}

        {ble.devices.filter((d) => !mineIds.has(d.id)).map((d) => <DeviceRow key={d.id} d={d} ble={ble} working={working} connected={connected} />)}

        {!ble.scanning && ble.devices.length === 0 && !ble.error && (
          <p className="text-[11px] text-neutral-500 leading-snug">Turn on Bluetooth, wake the watch and keep it next to the phone. If it is connected to another phone, disconnect it there first. Then tap Scan.</p>
        )}
      </section>

      {/* Other paired sensors (glucose meters and so on) */}
      {otherDevices.length > 0 && (
        <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 space-y-1.5">
          <h3 className="text-xs font-bold text-neutral-900">Other devices</h3>
          {otherDevices.map((d) => (
            <div key={d.id} className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-neutral-800 truncate">{d.model || d.provider}</span>
              <span className="text-neutral-500 shrink-0">{d.lastSyncAt ? `synced ${new Date(d.lastSyncAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'not synced yet'}</span>
            </div>
          ))}
        </section>
      )}

      <p className="text-[10px] text-neutral-400 leading-snug px-1">Over Bluetooth FitSure gets your heart rate live. Steps, sleep and blood oxygen from the watch come through the watch's own app and Health Connect, and are read automatically.</p>
    </div>
  );
}
