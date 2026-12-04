import React from 'react';
import { kindOf } from '../../native/useBleWatch';
import { toNative } from '../../native/nativeBridge';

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
  const tryingThis = working && ble.watch?.id === d.id;
  const suffix = d.macSuffix || (d.id ? String(d.id).replace(/[^0-9A-Fa-f]/g, '').slice(-4).replace(/(.{2})(.{2})/, '$1:$2').toUpperCase() : '');
  const subParts = [
    d.manufacturerHint,
    kind.label,
    on ? 'Connected to phone' : signal(d.rssi),
    suffix,
  ].filter(Boolean);
  return (
    <div className="flex items-center justify-between gap-2.5 rounded-xl border border-neutral-100 bg-neutral-50 px-3 py-2">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${kind.key === 'watch' ? 'bg-lime-100 text-lime-800' : 'bg-neutral-200 text-neutral-600'}`}>
          <span className="material-symbols-outlined text-[18px]">{kind.icon}</span>
        </span>
        <div className="min-w-0">
          <p className="text-xs font-bold text-neutral-900 truncate">{d.name}</p>
          <p className="text-[10px] text-neutral-500 truncate">{subParts.join(' · ')}</p>
        </div>
      </div>
      <button type="button" disabled={mine || tryingThis} onClick={() => ble.connect(d.id, d.name)} className="px-3 py-1.5 rounded-lg bg-neutral-900 text-white font-bold text-xs shrink-0 disabled:opacity-40 cursor-pointer">
        {mine ? 'Connected' : tryingThis ? 'Connecting…' : 'Connect'}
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
  const activeServerWatch = serverWatch?.status === 'connected' ? serverWatch : null;
  const outOfRange = ble.state === 'out_of_range' && Boolean(ble.watch || activeServerWatch);
  const connected = ble.watch && ['connected', 'connected_no_heart_rate', 'paired', 'reconnecting', 'out_of_range'].includes(ble.state);
  const working = ['connecting', 'discovering', 'pairing_may_prompt', 'reconnecting'].includes(ble.state);
  const live = Boolean(ble.watch) && ['connected', 'connected_no_heart_rate'].includes(ble.state);
  const pairedOnly = !live && !working && !outOfRange && (ble.state === 'paired' || (Boolean(activeServerWatch) && !(activeServerWatch?.metrics || []).includes('heart_rate')));
  const deviceName = ble.watch?.name || activeServerWatch?.model || '';
  const sharesHr = ble.watch ? ble.watch.heartRate !== false : (activeServerWatch?.metrics || []).includes('heart_rate');
  const mfr = ble.manufacturer;
  const cap = ble.capabilities;
  const rows = [
    ble.heartRate
      ? { label: 'Heart rate', value: `${ble.heartRate.bpm} bpm, live`, ok: true, note: 'Live over BLE GATT (0x180D).' }
      : latest.hr
        ? { label: 'Heart rate', value: `${latest.hr.value} bpm, ${when(latest.hr.recordedAt)}`, ok: true, note: sharesHr ? 'Last reading saved to your health record.' : 'Synced from your phone health bridge.' }
        : { label: 'Heart rate', value: 'no reading yet', ok: false, note: sharesHr ? 'Waiting for the watch to send HR notifications.' : (mfr?.diagnosis || mfr?.setupSteps || 'Enable Heart Rate Broadcast on your watch or link via Health Connect / Apple Health.') },
    (ble.heartRate?.hrvMs != null || latest.hrv)
      ? { label: 'HRV (RMSSD)', value: ble.heartRate?.hrvMs != null ? `${ble.heartRate.hrvMs} ms, live` : `${latest.hrv.value} ms, ${when(latest.hrv.recordedAt)}`, ok: true, note: ble.heartRate?.hrvMs != null ? 'Derived live from BLE RR-intervals.' : 'Saved to your health record.' }
      : null,
    ble.spo2?.percent != null
      ? { label: 'Blood oxygen', value: `${ble.spo2.percent}%, live`, ok: true, note: 'Live via BLE Pulse Oximeter (0x1822).' }
      : latest.spo2
        ? { label: 'Blood oxygen', value: `${latest.spo2.value}%, ${when(latest.spo2.recordedAt)}`, ok: true, note: 'Last reading saved to your health record.' }
        : { label: 'Blood oxygen', value: 'no reading yet', ok: false, note: cap?.hasSpo2 ? 'Waiting for spot-check or continuous PLX packet.' : 'Not exposed over standard BLE here — share via Health Connect / Apple Health in your watch app.' },
    ble.vitals?.temperature
      ? { label: 'Temperature', value: `${ble.vitals.temperature.value} °C, live`, ok: true, note: 'Live via BLE Health Thermometer (0x1809).' }
      : latest.temperature
        ? { label: 'Temperature', value: `${latest.temperature.value} ${latest.temperature.unit || '°C'}, ${when(latest.temperature.recordedAt)}`, ok: true, note: 'Saved to your health record.' }
        : null,
    ble.vitals?.bloodPressure
      ? { label: 'Blood pressure', value: `${ble.vitals.bloodPressure.systolic}/${ble.vitals.bloodPressure.diastolic} mmHg, live`, ok: true, note: 'Live via BLE Blood Pressure (0x1810).' }
      : null,
    ble.vitals?.blood_glucose
      ? { label: 'Blood glucose', value: `${ble.vitals.blood_glucose.value} mg/dL, live`, ok: true, note: 'Live via BLE Glucose (0x1808).' }
      : null,
    ble.vitals?.weight
      ? { label: 'Weight', value: `${ble.vitals.weight.value} kg, live`, ok: true, note: 'Live via BLE Weight Scale (0x181D).' }
      : null,
    latest.sleep
      ? { label: 'Sleep', value: latest.sleep.label, ok: true, note: 'Synced via Health Connect / Apple Health.' }
      : { label: 'Sleep', value: 'no reading yet', ok: false, note: 'Synced automatically via Health Connect / Apple Health.' },
    latest.steps
      ? { label: 'Steps today', value: Number(latest.steps.value).toLocaleString(), ok: true, note: 'Synced via Health Connect / phone sensor.' }
      : { label: 'Steps today', value: 'no reading yet', ok: false, note: 'Comes from your phone sensor or watch companion -> Health Connect.' },
  ].filter(Boolean);
  const mine = [...ble.savedDevices, ...ble.already.filter((a) => !ble.savedDevices.some((s) => s.id === a.id))]
    .filter((d) => kindOf(d).key === 'watch');
  const mineIds = new Set(mine.map((d) => d.id));
  // Show strictly smartwatch / fitness band / health sensor devices only
  const scannedWatches = ble.devices.filter((d) => !mineIds.has(d.id) && kindOf(d).key === 'watch');

  if (!ble.available) {
    return (
      <div className="bg-white rounded-2xl p-4 shadow-soft border border-neutral-100 space-y-1.5">
        <h3 className="text-xs font-bold text-neutral-900">Bluetooth LE Watch Sync</h3>
        <p className="text-[11px] text-neutral-600 leading-snug">Open the installed FitSure mobile app on your phone to scan, pair, and sync health metrics live from your BLE watch.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* My watch: which device, and what it is really sending */}
      <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-neutral-900">My watch</h3>
          <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full ${live ? 'bg-emerald-100 text-emerald-800' : outOfRange ? 'bg-amber-100 text-amber-900' : (working && deviceName) ? 'bg-amber-100 text-amber-800' : pairedOnly ? 'bg-sky-100 text-sky-800' : 'bg-neutral-100 text-neutral-500'}`}>
            {live ? 'Connected' : outOfRange ? 'Out of range' : (working && deviceName) ? 'Connecting' : pairedOnly ? 'Paired' : 'Not connected'}
          </span>
        </div>

        {deviceName ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold text-neutral-900 truncate">{deviceName}</p>
                <p className="text-[10px] text-neutral-500">{pairedOnly ? 'Paired with your phone' : ble.stateText}{ble.battery != null ? ` · Battery ${ble.battery}%` : activeServerWatch?.batteryPct != null ? ` · Battery ${activeServerWatch.batteryPct}%` : ''}</p>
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

            {(!cap?.hasSpo2 || !live.sleep?.hours) && (
              <div className="rounded-xl bg-lime-50/70 border border-lime-200 px-3 py-2.5 space-y-1">
                <p className="text-[11px] font-black text-emerald-950">Get SpO2, Sleep &amp; Exercise from your watch</p>
                <ol className="text-[10px] text-neutral-700 space-y-0.5 list-decimal list-inside leading-snug">
                  <li>Install &amp; open your watch&apos;s companion app ({mfr?.name || 'Da Fit / Fire-Boltt / NoiseFit'}).</li>
                  <li>Turn on <strong>Auto Heart Rate, SpO2, Sleep &amp; Exercise</strong> tracking.</li>
                  <li>Enable <strong>Health Connect</strong> sync in the watch app so FitSure reads them automatically.</li>
                </ol>
              </div>
            )}

            {(mfr?.diagnosis || mfr?.setupSteps) && cap?.proprietaryOnly && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-2.5 py-2 text-[10px] text-amber-950 leading-snug">
                <span className="font-bold">{mfr.name}: </span>{mfr.diagnosis || mfr.setupSteps}
              </div>
            )}

            {cap && cap.standardServiceIds?.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {cap.hasHeartRate && <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">BLE HR (0x180D)</span>}
                {cap.hasSpo2 && <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-cyan-50 text-cyan-800 border border-cyan-200">BLE SpO2 (0x1822)</span>}
                {cap.hasThermometer && <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-orange-50 text-orange-800 border border-orange-200">Temp (0x1809)</span>}
                {cap.hasBloodPressure && <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200">BP (0x1810)</span>}
              </div>
            )}

            {outOfRange && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-2.5 py-2 text-[10px] text-amber-950 leading-snug space-y-1">
                <p className="font-bold">Watch and phone are out of Bluetooth range (e.g. 2+ km apart)</p>
                <p>Bluetooth LE works within ~10–30 m. Keep wearing your watch—measurements remain saved on the watch and any Health Connect / cloud sync continues when online. FitSure checks passively and reconnects automatically as soon as both come back nearby.</p>
              </div>
            )}

            {live && <p className="text-[10px] text-neutral-500">First reading syncs at once, then updates every 15 seconds{ble.saved ? ` · last saved ${ago(ble.saved)}` : ''}.</p>}
            <div className="flex gap-2">
              {outOfRange && (
                <button type="button" onClick={ble.reconnect} className="flex-1 py-2 rounded-xl bg-neutral-900 text-white font-bold text-xs cursor-pointer">Check nearby & reconnect</button>
              )}
              <button type="button" onClick={ble.disconnect} className="flex-1 py-2 rounded-xl bg-white border border-neutral-300 text-neutral-700 font-bold text-xs cursor-pointer">{live || pairedOnly || outOfRange ? 'Disconnect' : 'Forget this watch'}</button>
            </div>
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

      {/* Available watches: only real smartwatches / fitness bands / BLE health sensors */}
      <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-xs font-bold text-neutral-900">Available watches</h3>
            <p className="text-[10px] text-neutral-500">{ble.scanning ? 'Searching for nearby watches…' : scannedWatches.length ? `${scannedWatches.length} watch${scannedWatches.length === 1 ? '' : 'es'} found` : 'Tap Scan to search'}</p>
          </div>
          <button type="button" onClick={ble.scanning ? ble.stop : ble.scan} className={`px-3 py-1.5 rounded-xl font-bold text-xs cursor-pointer ${ble.scanning ? 'bg-white border border-neutral-300 text-neutral-700' : 'bg-[#97E432] text-neutral-950 shadow-xs'}`}>
            {ble.scanning ? 'Stop' : scannedWatches.length ? 'Scan again' : 'Scan'}
          </button>
        </div>

        {ble.error && <p className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-[11px] font-bold text-amber-950 leading-snug">{ble.error}</p>}

        {scannedWatches.map((d) => <DeviceRow key={d.id} d={d} ble={ble} working={working} connected={connected} />)}

        {!ble.scanning && scannedWatches.length === 0 && !ble.error && (
          <p className="text-[11px] text-neutral-500 leading-snug">Turn on Bluetooth, wake your watch and keep it next to the phone. If it is connected to another phone or companion app, disconnect it there first, then tap Scan.</p>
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

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => toNative('SYNC_MOBILE_HEALTH', {})}
          className="flex-1 py-2.5 rounded-xl bg-[#97E432] text-neutral-950 font-bold text-xs shadow-xs cursor-pointer"
        >
          Sync Watch & Phone Health Now
        </button>
      </div>

      <p className="text-[10px] text-neutral-400 leading-snug px-1">FitSure collects standard BLE health telemetry (0x180D HR/RR, 0x1822 SpO2, 0x1809 Temp, 0x1810 BP, 0x1808 Glucose, 0x181D Weight) directly over Bluetooth, and combines it with Health Connect / Apple Health data from your watch app.</p>
    </div>
  );
}
