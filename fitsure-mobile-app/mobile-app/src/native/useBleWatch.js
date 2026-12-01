import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { isNative, toNative } from './nativeBridge';

// The watch over Bluetooth, as the screen needs it: scan, the watches found, connect, live heart rate and battery.
// The phone app does the Bluetooth work and saves the heart rate to the server; this only shows it and remembers the watch.
const STATE_TEXT = {
  connecting: 'Connecting…',
  discovering: 'Discovering GATT health services…',
  pairing_may_prompt: 'Accept the pairing request on your phone',
  connected: 'Connected',
  connected_no_heart_rate: 'Connected (no standard BLE Health GATT services exposed)',
  reconnecting: 'Reconnecting to watch…',
  out_of_range: 'Out of Bluetooth range (>10–30 m away)',
  disconnected: 'Not connected',
  paired: 'Paired with your phone',
};
const ERROR_TEXT = {
  BLE_NATIVE_MODULE_MISSING: 'Expo Go cannot use Bluetooth LE. Open the installed FitSure / GOQii Health app on your phone instead.',
  BLE_PERMISSION_DENIED: 'Allow Nearby devices (Bluetooth) for FitSure in the phone settings, then try again.',
  BLUETOOTH_OFF: 'Bluetooth is off. Turn it on and try again.',
  GATT_CONNECT_FAILED: 'Could not establish a GATT health connection. Keep the wearable awake and close to your phone, then try again.',
  GATT_CONNECT_TIMEOUT: 'Watch did not answer Bluetooth GATT. Wake the watch, disconnect it from any other phone or companion app, and retry — or sync HR/SpO2/Steps via Health Connect.',
  PAIR_FAILED: 'The device did not connect. Keep it close, switch it on, accept any pairing prompt and try again.',
};

// What a device probably is, from its name (a guess, shown as a small label and an icon only)
export function kindOf(d) {
  const n = String(d?.name || '');
  if (
    d?.hasHeartRate
    || d?.hasSpo2
    || d?.hasHealthUuid
    || (/watch|band|fit\b|fitbit|fit[\s_-]?pas{1,2}|fitpro|fire[-\s]?bolt{1,2}|\bfb\b|bsw\d+|phoenix|invincible|colorfit|noisefit|amazfit|garmin|polar|whoop|oura|ring|smart\s*watch|galaxy ?(fit|watch)|forerunner|versa|charge ?\d|mi ?smart|honor ?band|huawei|noise ?fit|wave ?(astra|call|beat|pro|elite|genesis|ultima|lite|neo|style|fusion)/i.test(n) && !/buds|tws|earbud|wh-|wf-/i.test(n))
  ) {
    return { key: 'watch', label: 'Watch or band', icon: 'watch', rank: 3 };
  }
  if (d?.major === 1792) return { key: 'watch', label: 'Watch or band', icon: 'watch', rank: 3 };
  if (/buds|earbud|airdope|airpod|rockerz|headphone|headset|speaker|jbl|soundcore|tws|wave200|boom|echo|\b(?:wh|wf)-[a-z0-9]+|sony|bose|sennheiser|marshall|skullcandy/i.test(n)) return { key: 'audio', label: 'Headphones or speaker', icon: 'headphones', rank: 1 };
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
  const [watch, setWatch] = useState(null);      // { id, name, heartRate, spo2, manufacturer, deviceInfo } once connected
  const [heartRate, setHeartRate] = useState(null); // { bpm, hrvMs, sensorContact, ts }
  const [spo2, setSpo2] = useState(null);        // { percent, pulseRate, ts }
  const [vitals, setVitals] = useState({});      // { temperature, bloodPressure, glucose, weight }
  const [services, setServices] = useState([]);
  const [capabilities, setCapabilities] = useState(null);
  const [manufacturer, setManufacturer] = useState(null);
  const [deviceInfo, setDeviceInfo] = useState(null);
  const [battery, setBattery] = useState(null);
  const [saved, setSaved] = useState(null);      // last time a reading was saved to the server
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
          const mergedName = old?.isGenericName && data?.isGenericName === false
            ? data.name
            : (data?.name || old?.name);
          const next = {
            ...old,
            ...data,
            name: mergedName,
            major: data.major ?? old?.major,
          };
          return [...rest, next].sort((a, b) => (kindOf(b).rank - kindOf(a).rank) || (b.rssi ?? -100) - (a.rssi ?? -100));
        });
      } else if (event === 'error') {
        const msg = String(data?.message || '');
        setError(ERROR_TEXT[msg] || msg || 'Bluetooth did not work. Please try again.');
        setState((prev) => (['connecting', 'discovering', 'pairing_may_prompt'].includes(prev) ? 'disconnected' : prev));
        setWatch((prev) => (prev?.connecting ? null : prev));
        setScanning(false);
      } else if (event === 'state') {
        const st = String(data?.state || '');
        if (st.startsWith('hr_error')) setError('The watch did not share its heart rate. Check its heart rate setting.');
        else {
          setState(st);
          if (st === 'disconnected') {
            setHeartRate(null);
            setSpo2(null);
          }
        }
      } else if (event === 'services') {
        if (Array.isArray(data)) {
          setServices(data);
        } else if (data && typeof data === 'object') {
          setServices(Array.isArray(data.services) ? data.services : []);
          if (data.capabilities) setCapabilities(data.capabilities);
          if (data.manufacturer) setManufacturer(data.manufacturer);
          if (data.deviceInfo) setDeviceInfo(data.deviceInfo);
          if (data.deviceName) {
            setWatch((prev) => (prev ? { ...prev, name: data.deviceName } : prev));
          }
        }
      } else if (event === 'heartRate') {
        setHeartRate(data);
      } else if (event === 'spo2') {
        setSpo2(data);
      } else if (event === 'vital' && data?.metric) {
        setVitals((prev) => ({
          ...prev,
          [data.metric === 'blood_pressure' ? 'bloodPressure' : data.metric]: data,
        }));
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
        const cap = data.capabilities || capabilities || {};
        const discoveredMetrics = [
          ...(data.heartRate !== false || cap.hasHeartRate ? ['heart_rate'] : []),
          ...(data.spo2 || cap.hasSpo2 ? ['spo2'] : []),
          ...(cap.hasThermometer ? ['temperature'] : []),
          ...(cap.hasBloodPressure ? ['blood_pressure_systolic', 'blood_pressure_diastolic'] : []),
          ...(cap.hasGlucose ? ['blood_glucose'] : []),
          ...(cap.hasWeightScale ? ['weight'] : []),
        ];
        const w = {
          id: data.id,
          name: data.name || 'Smartwatch',
          heartRate: data.heartRate !== false,
          spo2: Boolean(data.spo2 || cap.hasSpo2),
          manufacturer: data.manufacturer || manufacturer || null,
          deviceInfo: data.deviceInfo || deviceInfo || null,
        };
        watchRef.current = w;
        if (data.capabilities) setCapabilities(data.capabilities);
        if (data.manufacturer) setManufacturer(data.manufacturer);
        if (data.deviceInfo) setDeviceInfo(data.deviceInfo);
        if (Array.isArray(data.services)) setServices(data.services);
        setWatch(w); setError('');
        api.saveWatch({
          name: w.name,
          bleId: w.id,
          heartRate: w.heartRate,
          metrics: discoveredMetrics,
          manufacturer: w.manufacturer?.name || w.manufacturer?.id || w.deviceInfo?.manufacturer || undefined,
          firmware: w.deviceInfo?.firmwareRevision || undefined,
          capabilities: cap,
        }).then(() => {
          try { window.dispatchEvent(new Event('fitsure:devices-changed')); } catch {}
        }).catch(() => {});
      }
    };
    window.addEventListener('nativeBle', onEvent);
    return () => window.removeEventListener('nativeBle', onEvent);
  }, []);

  useEffect(() => { if (isNative) { toNative('BLE_LIST_SAVED', {}); toNative('BLE_LIST_CONNECTED', {}); } }, []);

  const scan = useCallback(() => { setDevices([]); setError(''); setScanning(true); toNative('BLE_LIST_SAVED', {}); toNative('BLE_LIST_CONNECTED', {}); toNative('BLE_SCAN_START', {}); }, []);
  const stop = useCallback(() => { toNative('BLE_SCAN_STOP', {}); setScanning(false); }, []);
  const connect = useCallback((id, name) => {
    setError('');
    setState('connecting');
    watchRef.current = null;
    setWatch({ id, name: name || 'Smartwatch', heartRate: false, connecting: true });
    setHeartRate(null);
    setSpo2(null);
    setVitals({});
    setServices([]);
    setCapabilities(null);
    setManufacturer(null);
    setDeviceInfo(null);
    setBattery(null);
    toNative('BLE_CONNECT', { deviceId: id, name });
  }, []);
  const reconnect = useCallback(() => {
    setError('');
    setState('reconnecting');
    toNative('BLE_RECONNECT_NOW', {});
  }, []);
  const disconnect = useCallback(async () => {
    toNative('BLE_DISCONNECT', {});
    watchRef.current = null;
    setWatch(null); setHeartRate(null); setSpo2(null); setVitals({}); setServices([]); setCapabilities(null); setManufacturer(null); setDeviceInfo(null); setState('disconnected'); setBattery(null);
    try { await api.forgetWatch(); } catch { /* the phone is disconnected either way */ }
    try { window.dispatchEvent(new Event('fitsure:devices-changed')); } catch {}
  }, []);

  return {
    available: isNative,
    devices,
    already,
    savedDevices: savedList,
    scanning,
    state,
    stateText: STATE_TEXT[state] || state,
    watch,
    heartRate,
    spo2,
    vitals,
    services,
    capabilities,
    manufacturer,
    deviceInfo,
    battery,
    saved,
    error,
    scan,
    stop,
    connect,
    reconnect,
    disconnect,
  };
}
