import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { isNative, toNative } from './nativeBridge';

// The watch over Bluetooth, as the screen needs it: scan, the watches found, connect, live heart rate and battery.
// The phone app does the Bluetooth work and saves the heart rate to the server; this only shows it and remembers the watch.
const STATE_TEXT = {
  connecting: 'Connecting…',
  discovering: 'Reading the watch…',
  pairing_may_prompt: 'Accept the pairing request on your phone',
  connected: 'Connected',
  connected_no_heart_rate: 'Connected. This watch does not share heart rate over Bluetooth',
  disconnected: 'Not connected',
  paired: 'Paired with your phone',
};
const ERROR_TEXT = {
  BLE_PERMISSION_DENIED: 'Allow Nearby devices (Bluetooth) for FitSure in the phone settings, then try again.',
  BLUETOOTH_OFF: 'Bluetooth is off. Turn it on and try again.',
  PAIR_FAILED: 'The device did not pair. Keep it close, switch it on, accept the pairing question on your phone and try again.',
};

// What a device probably is, from its name (a guess, shown as a small label and an icon only)
export function kindOf(d) {
  const n = String(d?.name || '');
  if (d?.hasHeartRate || /watch|band|fit\b|fitbit|amazfit|garmin|polar|whoop|oura|ring|smartwatch|galaxy ?(fit|watch)|forerunner|versa|charge ?\d|mi ?smart|honor ?band|huawei|noise ?fit|wave ?(astra|call|beat|pro|elite|genesis|ultima|lite|neo|style|fusion)/i.test(n) && !/buds|tws|earbud/i.test(n)) return { key: 'watch', label: 'Watch or band', icon: 'watch', rank: 3 };
  if (d?.major === 1792) return { key: 'watch', label: 'Watch or band', icon: 'watch', rank: 3 };
  if (/buds|earbud|airdope|airpod|rockerz|headphone|headset|speaker|jbl|soundcore|tws|wave200|boom|echo/i.test(n)) return { key: 'audio', label: 'Headphones or speaker', icon: 'headphones', rank: 1 };
  if (/laptop|desktop|macbook|\bpc\b|notebook|computer/i.test(n)) return { key: 'computer', label: 'Computer', icon: 'laptop', rank: 1 };
  if (/\btv\b|tvs|bravia|smart ?tv|fire ?tv|chromecast|roku/i.test(n)) return { key: 'tv', label: 'TV', icon: 'tv', rank: 1 };
  if (d?.major === 1024) return { key: 'audio', label: 'Headphones or speaker', icon: 'headphones', rank: 1 };
  return { key: 'other', label: 'Bluetooth device', icon: 'bluetooth', rank: 2 };
}

export function useBleWatch() {
  const [devices, setDevices] = useState([]);
  const [already, setAlready] = useState([]); // devices already connected to this phone
  const [savedList, setSavedList] = useState([]);   // devices saved in the phone's Bluetooth settings
  const [scanning, setScanning] = useState(false);
  const [state, setState] = useState('disconnected');
  const [watch, setWatch] = useState(null);      // { id, name, heartRate } once connected
  const [heartRate, setHeartRate] = useState(null); // { bpm, ts }
  const [battery, setBattery] = useState(null);
  const [saved, setSaved] = useState(null);      // last time a heart rate was saved to the server
  const [error, setError] = useState('');
  const watchRef = useRef(null);
  const lastBattery = useRef(0);

  useEffect(() => {
    if (!isNative) return undefined;
    const onEvent = async (e) => {
      const { event, data } = e.detail || {};
      if (event === 'scanState') setScanning(Boolean(data?.scanning));
      else if (event === 'paired') {
        const w = { id: data.id, name: data.name || 'Device', heartRate: false };
        watchRef.current = w; setWatch(w); setState('paired'); setError('');
        api.saveWatch({ name: w.name, bleId: w.id, heartRate: false }).catch(() => {});
      }
      else if (event === 'savedList') setSavedList(Array.isArray(data) ? data : []);
      else if (event === 'connectedList') setAlready(Array.isArray(data) ? data : []);
      else if (event === 'device') {
        setDevices((prev) => {
          const rest = prev.filter((d) => d.id !== data.id);
          const old = prev.find((d) => d.id === data.id);
          return [...rest, { ...old, ...data, major: data.major ?? old?.major }].sort((a, b) => (kindOf(b).rank - kindOf(a).rank) || (b.rssi ?? -100) - (a.rssi ?? -100));
        });
      } else if (event === 'error') {
        const msg = String(data?.message || '');
        setError(ERROR_TEXT[msg] || msg || 'Bluetooth did not work. Please try again.');
        setScanning(false);
      } else if (event === 'state') {
        const st = String(data?.state || '');
        if (st.startsWith('hr_error')) setError('The watch did not share its heart rate. Check its heart rate setting.');
        else { setState(st); if (st === 'disconnected') { setHeartRate(null); } }
      } else if (event === 'heartRate') {
        setHeartRate(data);
      } else if (event === 'battery') {
        setBattery(data?.battery ?? null);
        const w = watchRef.current;
        if (w && Date.now() - lastBattery.current > 60_000) {
          lastBattery.current = Date.now();
          api.saveWatch({ name: w.name, bleId: w.id, batteryPct: data.battery, heartRate: w.heartRate }).catch(() => {});
        }
      } else if (event === 'saved') {
        setSaved(data?.ts ?? Date.now());
      } else if (event === 'connectedDevice') {
        const w = { id: data.id, name: data.name || 'Smartwatch', heartRate: data.heartRate !== false };
        watchRef.current = w;
        setWatch(w); setError('');
        // remember the watch on the server, so it shows up in the list and in the health record
        api.saveWatch({ name: w.name, bleId: w.id, heartRate: w.heartRate }).catch(() => {});
      }
    };
    window.addEventListener('nativeBle', onEvent);
    return () => window.removeEventListener('nativeBle', onEvent);
  }, []);

  useEffect(() => { if (isNative) { toNative('BLE_LIST_SAVED', {}); toNative('BLE_LIST_CONNECTED', {}); } }, []);

  const scan = useCallback(() => { setDevices([]); setError(''); setScanning(true); toNative('BLE_LIST_SAVED', {}); toNative('BLE_LIST_CONNECTED', {}); toNative('BLE_SCAN_START', {}); }, []);
  const stop = useCallback(() => { toNative('BLE_SCAN_STOP', {}); setScanning(false); }, []);
  const connect = useCallback((id, name) => { setError(''); setState('connecting'); toNative('BLE_CONNECT', { deviceId: id, name }); }, []);
  const disconnect = useCallback(async () => {
    toNative('BLE_DISCONNECT', {});
    watchRef.current = null;
    setWatch(null); setHeartRate(null); setState('disconnected'); setBattery(null);
    try { await api.forgetWatch(); } catch { /* the phone is disconnected either way */ }
  }, []);

  return { available: isNative, devices, already, savedDevices: savedList, scanning, state, stateText: STATE_TEXT[state] || state, watch, heartRate, battery, saved, error, scan, stop, connect, disconnect };
}
