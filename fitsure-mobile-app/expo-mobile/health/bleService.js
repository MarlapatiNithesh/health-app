import { BleManager, State, ScanMode } from 'react-native-ble-plx';
import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { Buffer } from 'buffer';
import {
  GATT_SERVICES,
  GATT_CHARACTERISTICS,
  matchesUuid,
  inspectGattCapabilities,
  parseHeartRateMeasurement,
  parsePulseOximeterMeasurement,
  parseTemperatureMeasurement,
  parseBloodPressureMeasurement,
  parseGlucoseMeasurement,
  parseWeightMeasurement,
  parseBatteryLevel,
} from './gattParser.js';
import { identifyManufacturer } from './manufacturerAdapters.js';
import { resolveBleDisplayName, isGenericBleName, formatMacSuffix } from './bleDeviceName.js';

let manager = null;
const getManager = () => {
  if (!NativeModules?.BlePlx && !NativeModules?.BleClientManager) {
    throw new Error('BLE_NATIVE_MODULE_MISSING');
  }
  try {
    return (manager ||= new BleManager());
  } catch {
    throw new Error('BLE_NATIVE_MODULE_MISSING');
  }
};

let connected = null; // Device
let activeSubs = [];
let discSub = null;
let connectInFlight = null;
let connectEpoch = 0;
let activeConnectTargetId = null;
let manualDisconnect = false;
let reconnectTimer = null;
let rangeWatchTimer = null;
let reconnectAttempts = 0;
let lastConnectArgs = null;
let inOutOfRangeMode = false;

function withTimeout(promise, ms, errCode = 'GATT_CONNECT_TIMEOUT') {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      t = setTimeout(() => reject(new Error(errCode)), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

const MAX_FAST_RECONNECT_ATTEMPTS = 2;
const BASE_RECONNECT_MS = 3000;
const RANGE_WATCH_INTERVAL_MS = 45_000;
const RANGE_SCAN_WINDOW_MS = 4000;

function clearRangeWatcher() {
  if (rangeWatchTimer) {
    clearInterval(rangeWatchTimer);
    rangeWatchTimer = null;
  }
}

function startRangeWatcher() {
  clearRangeWatcher();
  if (manualDisconnect || !lastConnectArgs) return;
  inOutOfRangeMode = true;
  rangeWatchTimer = setInterval(() => {
    nudgeOutOfRangeReconnect({ passiveScanOnly: true });
  }, RANGE_WATCH_INTERVAL_MS);
}

/**
 * Checks whether an out-of-range watch has come back within BLE range (~10-30 m)
 * and automatically reconnects when its advertisement is detected.
 */
export async function nudgeOutOfRangeReconnect({ passiveScanOnly = false } = {}) {
  if (manualDisconnect || !lastConnectArgs || connected || connectInFlight) return false;
  const { id, callbacks } = lastConnectArgs;
  try {
    if (!(await ensureBlePermissions()) || !(await waitForPoweredOn(2500))) return false;
    if (!passiveScanOnly) {
      clearRangeWatcher();
      inOutOfRangeMode = false;
      callbacks?.onState?.('reconnecting');
      await connect(id, callbacks, { isReconnect: true });
      return true;
    }
    const found = await new Promise((resolve) => {
      let done = false;
      const mgr = getManager();
      const finish = (ok) => {
        if (done) return;
        done = true;
        try { mgr.stopDeviceScan(); } catch {}
        clearTimeout(t);
        resolve(ok);
      };
      const t = setTimeout(() => finish(false), RANGE_SCAN_WINDOW_MS);
      try {
        mgr.startDeviceScan(null, { allowDuplicates: false }, (err, d) => {
          if (err || !d) return;
          if (String(d.id).toUpperCase() === String(id).toUpperCase()) {
            finish(true);
          }
        });
      } catch {
        finish(false);
      }
    });
    if (found && !manualDisconnect && !connected && !connectInFlight) {
      clearRangeWatcher();
      inOutOfRangeMode = false;
      callbacks?.onState?.('reconnecting');
      await connect(id, callbacks, { isReconnect: true });
      return true;
    }
  } catch (e) {
    if (inOutOfRangeMode && !manualDisconnect && !connected) {
      callbacks?.onState?.('out_of_range');
      startRangeWatcher();
    }
  }
  return false;
}

export async function retryReconnectNow() {
  if (!lastConnectArgs || connected || connectInFlight) return false;
  manualDisconnect = false;
  clearReconnectTimer();
  clearRangeWatcher();
  inOutOfRangeMode = false;
  reconnectAttempts = 0;
  return nudgeOutOfRangeReconnect({ passiveScanOnly: false });
}

function clearSubscriptions() {
  for (const sub of activeSubs) {
    try { sub?.remove?.(); } catch {}
  }
  activeSubs = [];
  try { discSub?.remove?.(); } catch {}
  discSub = null;
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

export async function ensureBlePermissions() {
  if (Platform.OS !== 'android') return true; // iOS prompts automatically on first scan
  if (Platform.Version >= 31) { // Android 12/13/14+
    const r = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    ]);
    const scanGranted = r[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN] === PermissionsAndroid.RESULTS.GRANTED;
    const connectGranted = r[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] === PermissionsAndroid.RESULTS.GRANTED;
    return scanGranted && connectGranted;
  }
  const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
  return r === PermissionsAndroid.RESULTS.GRANTED;
}

export function waitForPoweredOn(timeoutMs = 8000) {
  const m = getManager();
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (!done) {
        done = true;
        sub?.remove?.();
        clearTimeout(t);
        resolve(ok);
      }
    };
    const sub = m.onStateChange((s) => {
      if (s === State.PoweredOn) finish(true);
      if (s === State.Unsupported) finish(false);
    }, true);
    const t = setTimeout(() => finish(false), timeoutMs);
  });
}

// Scan: lists advertising BLE peripherals via BleManager.startDeviceScan so every listed ID is BLE-connectable
export async function startScan(onDevice, onError, onDiag) {
  const diag = (stage, extra = {}) => {
    console.log('[BLE diag]', stage, extra);
    onDiag?.({ stage, ...extra });
  };

  // Fail fast with a clear error when running inside Expo Go (no BlePlx native module)
  const mgr = getManager();

  diag('requesting_permissions');
  if (!(await ensureBlePermissions())) throw new Error('BLE_PERMISSION_DENIED');
  diag('permissions_ok');

  if (!(await waitForPoweredOn())) throw new Error('BLUETOOTH_OFF');
  diag('bluetooth_on');

  let bondedMap = new Map();
  try {
    const { getBondedDevices } = require('../modules/fitsure-bluetooth');
    const bonded = await getBondedDevices();
    for (const b of bonded || []) {
      if (b?.id) bondedMap.set(String(b.id).toUpperCase(), b);
    }
  } catch {}

  const seen = new Map();
  const lookedUp = new Set();
  const emitScanned = (d, extraKnown = null) => {
    const uuids = d.serviceUUIDs || [];
    const hasStdHealthUuid = uuids.some((u) => ['180d', '1822', '1809', '1810', '1808', '181d'].some((p) => matchesUuid(u, p)));
    const hasWearableVendorUuid = uuids.some((u) => ['fee7', 'fee0', 'feea', 'fff0'].some((p) => matchesUuid(u, p)));
    const hasHealthUuid = hasStdHealthUuid || hasWearableVendorUuid;
    const key = String(d.id || '').toUpperCase();
    const known = extraKnown || bondedMap.get(key) || null;
    const resolved = resolveBleDisplayName({
      id: d.id,
      localName: d.localName,
      name: d.name,
      bondedAlias: known?.alias,
      bondedName: known?.name,
      manufacturerData: d.manufacturerData,
    });
    const suffix = resolved.macSuffix || formatMacSuffix(d.id);
    // Only list devices with a real advertised/bonded name or genuine standard BLE Health GATT services (no synthetic Apple/beacon dummies)
    const name = resolved.name || (hasStdHealthUuid ? `${resolved.manufacturerHint ? `${resolved.manufacturerHint} Health Sensor` : 'BLE Health Sensor'} (${suffix})` : '');
    if (!name) return;

    const prev = seen.get(d.id);
    const sigKey = `${name}|${uuids.length}|${resolved.manufacturerHint || ''}`;
    if (prev && prev.sigKey === sigKey && Math.abs((prev.rssi ?? -100) - (d.rssi ?? -100)) < 8) return;

    if (!prev || prev.name !== name || prev.uuidCount !== uuids.length) {
      console.log('[BLE scan raw]', {
        id: d.id,
        name: d.name || null,
        localName: d.localName || null,
        knownAlias: known?.alias || null,
        knownName: known?.name || null,
        mfr: resolved.manufacturerHint || resolved.companyHex || null,
        chosen: name,
        uuids: uuids.map((u) => String(u).slice(0, 8)),
      });
    }

    seen.set(d.id, { name, rssi: d.rssi, uuidCount: uuids.length, sigKey });
    onDevice({
      id: d.id,
      name,
      rawName: (d.localName || d.name || name).trim(),
      isGenericName: resolved.isGeneric,
      manufacturerHint: resolved.manufacturerHint,
      companyHex: resolved.companyHex,
      macSuffix: suffix,
      major: known?.major ?? null,
      rssi: d.rssi,
      serviceUUIDs: uuids,
      transport: 'ble',
      hasHealthUuid,
      hasHeartRate: uuids.some((u) => matchesUuid(u, '180d')),
      hasSpo2: uuids.some((u) => matchesUuid(u, '1822')),
    });
    diag('device_found', { count: seen.size });

    // For devices still showing generic names ("Watch"), ask Android BT stack once for any cached alias/name
    if (isGenericBleName(name) && Platform.OS === 'android' && !lookedUp.has(d.id)) {
      lookedUp.add(d.id);
      try {
        const { lookupDevice } = require('../modules/fitsure-bluetooth');
        lookupDevice?.(d.id)?.then((info) => {
          if (info && (info.alias || (info.name && !isGenericBleName(info.name)) || info.major)) {
            bondedMap.set(key, { ...(known || {}), ...info });
            emitScanned(d, bondedMap.get(key));
          }
        }).catch(() => {});
      } catch {}
    }
  };

  mgr.startDeviceScan(
    null,
    { allowDuplicates: true, scanMode: ScanMode?.LowLatency ?? 2 },
    (err, d) => {
      if (err) {
        diag('scan_error', { message: err.message });
        return onError?.(err);
      }
      if (!d) return;
      emitScanned(d);
    },
  );
  diag('scanning');
}

export async function listConnected() {
  try {
    if (!(await ensureBlePermissions())) return [];
    if (!(await waitForPoweredOn(3000))) return [];
    const found = await getManager().connectedDevices([
      GATT_SERVICES.HEART_RATE,
      GATT_SERVICES.PULSE_OXIMETER,
      GATT_SERVICES.BATTERY,
      GATT_SERVICES.HEALTH_THERMOMETER,
      GATT_SERVICES.BLOOD_PRESSURE,
      GATT_SERVICES.DEVICE_INFO,
      GATT_SERVICES.GENERIC_ACCESS,
    ]);
    return (found || [])
      .map((d) => {
        const resolved = resolveBleDisplayName({ id: d.id, localName: d.localName, name: d.name, manufacturerData: d.manufacturerData });
        if (!resolved.name) return null;
        return {
          id: d.id,
          name: resolved.name,
          rawName: resolved.name,
          macSuffix: resolved.macSuffix,
          manufacturerHint: resolved.manufacturerHint,
          rssi: d.rssi ?? null,
          hasHeartRate: false,
          alreadyConnected: true,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function listSaved() {
  try {
    if (!(await ensureBlePermissions())) return [];
    const { getBondedDevices } = require('../modules/fitsure-bluetooth');
    const list = await getBondedDevices();
    return list
      .filter((d) => d.alias || d.name)
      .map((d) => {
        const resolved = resolveBleDisplayName({ id: d.id, bondedAlias: d.alias, bondedName: d.name });
        return {
          id: d.id,
          name: resolved.name || String(d.alias || d.name).trim(),
          rawName: String(d.name || d.alias || '').trim(),
          macSuffix: formatMacSuffix(d.id),
          saved: true,
          major: d.major ?? null,
        };
      });
  } catch {
    return [];
  }
}

export async function pair(id) {
  try { return await require('../modules/fitsure-bluetooth').pairDevice(id); } catch { return 'failed'; }
}

export const stopScan = () => {
  try { require('../modules/fitsure-bluetooth').stopDiscovery(); } catch {}
  try { getManager().stopDeviceScan(); } catch {}
};

async function readTextChar(dev, serviceUuid, charUuid) {
  try {
    const ch = await dev.readCharacteristicForService(serviceUuid, charUuid);
    if (!ch?.value) return null;
    const decoded = Buffer.from(ch.value, 'base64').toString('utf8').replace(/\0/g, '').trim();
    return decoded || null;
  } catch {
    return null;
  }
}

async function connectGattWithRetry(id, myEpoch) {
  let lastError = null;
  const attempts = [
    {
      timeout: 8_000,
      autoConnect: false,
      ...(Platform.OS === 'android' ? { refreshGatt: 'OnConnected' } : {}),
    },
    {
      timeout: 10_000,
      autoConnect: true,
    },
  ];
  for (let i = 0; i < attempts.length; i += 1) {
    if (myEpoch !== connectEpoch) throw new Error('BLE_CONNECT_CANCELLED');
    try {
      const dev = await withTimeout(
        getManager().connectToDevice(id, attempts[i]),
        attempts[i].timeout + 1500,
        'GATT_CONNECT_TIMEOUT',
      );
      if (myEpoch !== connectEpoch) {
        try { await dev.cancelConnection(); } catch {}
        throw new Error('BLE_CONNECT_CANCELLED');
      }
      if (Platform.OS === 'android' && typeof dev.requestMTU === 'function') {
        await withTimeout(dev.requestMTU(185), 3000, 'MTU_TIMEOUT').catch(() => {});
      }
      await withTimeout(dev.discoverAllServicesAndCharacteristics(), 10_000, 'GATT_DISCOVER_TIMEOUT');
      return dev;
    } catch (err) {
      lastError = err;
      try { await getManager().cancelDeviceConnection(id); } catch {}
      if (myEpoch !== connectEpoch) throw new Error('BLE_CONNECT_CANCELLED');
      if (i === 0) {
        // Give Android's BT controller time to clear failed direct-connect state before autoConnect fallback
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }
  const msg = String(lastError?.message || '');
  if (/timeout|timed out/i.test(msg)) throw new Error('GATT_CONNECT_TIMEOUT');
  throw lastError || new Error('GATT_CONNECT_FAILED');
}

function scheduleReconnect() {
  if (manualDisconnect || !lastConnectArgs) return;
  clearReconnectTimer();
  const { id, callbacks } = lastConnectArgs;
  if (reconnectAttempts >= MAX_FAST_RECONNECT_ATTEMPTS) {
    console.log('[BLE] Watch out of Bluetooth range; entering passive range watcher for', id);
    callbacks?.onState?.('out_of_range');
    startRangeWatcher();
    return;
  }
  const delayMs = BASE_RECONNECT_MS * (2 ** reconnectAttempts);
  reconnectAttempts += 1;
  callbacks?.onState?.('reconnecting');
  reconnectTimer = setTimeout(() => {
    if (manualDisconnect) return;
    connect(id, callbacks, { isReconnect: true }).catch(() => {
      scheduleReconnect();
    });
  }, delayMs);
}

/**
 * Connects to a BLE peripheral, discovers GATT services & characteristics,
 * reads device info & battery, and subscribes to all supported health characteristics.
 */
export async function connect(id, callbacks = {}, { isReconnect = false } = {}) {
  if (connectInFlight && activeConnectTargetId === id) return connectInFlight;

  const myEpoch = ++connectEpoch;
  if (activeConnectTargetId && activeConnectTargetId !== id) {
    try { await getManager().cancelDeviceConnection(activeConnectTargetId); } catch {}
  }
  activeConnectTargetId = id;

  const { onHeartRate, onBattery, onState, onServices, onSpo2, onVital } = callbacks;

  const run = (async () => {
    manualDisconnect = false;
    inOutOfRangeMode = false;
    clearReconnectTimer();
    clearRangeWatcher();
    lastConnectArgs = { id, callbacks };
    if (!isReconnect) reconnectAttempts = 0;

    stopScan();
    await disconnect({ keepReconnect: true, cancelPending: false });
    if (myEpoch !== connectEpoch) throw new Error('BLE_CONNECT_CANCELLED');
    // Yield radio after stopping Classic + BLE discovery so Android GATT open doesn't race
    await new Promise((r) => setTimeout(r, 350));
    if (myEpoch !== connectEpoch) throw new Error('BLE_CONNECT_CANCELLED');

    if (!(await ensureBlePermissions())) throw new Error('BLE_PERMISSION_DENIED');
    if (!(await waitForPoweredOn(5000))) throw new Error('BLUETOOTH_OFF');
    if (myEpoch !== connectEpoch) throw new Error('BLE_CONNECT_CANCELLED');

    onState?.('connecting');
    const dev = await connectGattWithRetry(id, myEpoch);
    if (myEpoch !== connectEpoch) {
      try { await dev.cancelConnection(); } catch {}
      throw new Error('BLE_CONNECT_CANCELLED');
    }
    onState?.('discovering');

    connected = dev;
    reconnectAttempts = 0;

    discSub = dev.onDisconnected((err) => {
      connected = null;
      clearSubscriptions();
      if (!manualDisconnect) {
        console.log('[BLE] Connection dropped, checking range / reconnecting:', err?.message);
        scheduleReconnect();
      } else {
        onState?.('disconnected');
      }
    });

    // Read Device Name & Device Information Service (0x180A)
    const services = await dev.services();
    const list = [];
    const charMetaMap = new Map();
    const charDiag = [];
    for (const s of services) {
      const chars = await s.characteristics().catch(() => []);
      list.push({
        service: s.uuid,
        characteristics: chars.map((c) => {
          charMetaMap.set(`${s.uuid.toLowerCase()}:${c.uuid.toLowerCase()}`, c);
          charDiag.push({
            s: s.uuid.slice(0, 8),
            c: c.uuid.slice(0, 8),
            r: Boolean(c.isReadable),
            n: Boolean(c.isNotifiable),
            i: Boolean(c.isIndicatable),
            w: Boolean(c.isWritableWithResponse || c.isWritableWithoutResponse),
          });
          return c.uuid;
        }),
      });
    }
    console.log('[BLE] characteristics:', charDiag);

    const capabilities = inspectGattCapabilities(list);

    let gapName = null;
    if (capabilities.standardServiceIds.includes('1800')) {
      gapName = await readTextChar(dev, GATT_SERVICES.GENERIC_ACCESS, GATT_CHARACTERISTICS.DEVICE_NAME);
    }

    const deviceInfo = {};
    if (capabilities.hasDeviceInfo) {
      deviceInfo.manufacturer = await readTextChar(dev, GATT_SERVICES.DEVICE_INFO, GATT_CHARACTERISTICS.MANUFACTURER_NAME);
      deviceInfo.model = await readTextChar(dev, GATT_SERVICES.DEVICE_INFO, GATT_CHARACTERISTICS.MODEL_NUMBER);
      deviceInfo.serialNumber = await readTextChar(dev, GATT_SERVICES.DEVICE_INFO, GATT_CHARACTERISTICS.SERIAL_NUMBER);
      deviceInfo.firmwareRevision = await readTextChar(dev, GATT_SERVICES.DEVICE_INFO, GATT_CHARACTERISTICS.FIRMWARE_REVISION);
    }

    let knownDevice = null;
    if (Platform.OS === 'android') {
      try {
        knownDevice = await require('../modules/fitsure-bluetooth').lookupDevice(dev.id);
      } catch {}
    }

    const bestName = resolveBleDisplayName({
      id: dev.id,
      localName: dev.localName,
      name: dev.name,
      bondedAlias: knownDevice?.alias,
      bondedName: knownDevice?.name,
      gapName,
      modelNumber: deviceInfo.model,
      manufacturerData: dev.manufacturerData,
    });
    const resolvedName = bestName.name || gapName || deviceInfo.model || dev.localName || dev.name || `BLE Watch (${formatMacSuffix(dev.id)})`;

    const manufacturer = identifyManufacturer({
      name: resolvedName,
      manufacturerName: deviceInfo.manufacturer || bestName.manufacturerHint || '',
      modelNumber: deviceInfo.model || '',
      capabilities,
    });

    console.log('[BLE] connected GATT:', {
      id: dev.id,
      resolvedName,
      gapName,
      model: deviceInfo.model,
      mfr: deviceInfo.manufacturer || manufacturer?.name,
      hasHr: capabilities.hasHeartRate,
      hasSpo2: capabilities.hasSpo2,
      servicesCount: list.length,
    });

    onServices?.({ services: list, capabilities, manufacturer, deviceInfo, deviceName: resolvedName });

    // Helper to subscribe only if characteristic exists and supports notify/indicate
    const monitorChar = (servicePrefix, charPrefix, handler) => {
      for (const s of list) {
        if (!matchesUuid(s.service, servicePrefix)) continue;
        for (const cUuid of s.characteristics) {
          if (!matchesUuid(cUuid, charPrefix)) continue;
          const meta = charMetaMap.get(`${s.service.toLowerCase()}:${cUuid.toLowerCase()}`);
          if (meta && meta.isNotifiable === false && meta.isIndicatable === false) continue;
          try {
            const sub = dev.monitorCharacteristicForService(s.service, cUuid, (err, ch) => {
              if (err) {
                console.log(`[BLE] monitor ${charPrefix} error:`, err?.message);
                return;
              }
              if (ch?.value) handler(ch.value, cUuid);
            });
            activeSubs.push(sub);
            return true;
          } catch (err) {
            console.log(`[BLE] subscribe failed for ${charPrefix}:`, err?.message);
          }
        }
      }
      return false;
    };

    // 1. Battery Service (0x180F -> 0x2A19)
    if (capabilities.hasBattery) {
      try {
        const c = await dev.readCharacteristicForService(GATT_SERVICES.BATTERY, GATT_CHARACTERISTICS.BATTERY_LEVEL);
        const batLvl = parseBatteryLevel(c?.value);
        if (batLvl != null) onBattery?.({ battery: batLvl, ts: Date.now() });
      } catch {}
      monitorChar('180f', '2a19', (val) => {
        const batLvl = parseBatteryLevel(val);
        if (batLvl != null) onBattery?.({ battery: batLvl, ts: Date.now() });
      });
    }

    // 2. Pulse Oximeter Service (0x1822 -> 0x2A5F Continuous & 0x2A5E Spot-Check)
    if (capabilities.hasSpo2) {
      const handlePlx = (continuous) => (val, cUuid) => {
        const parsed = parsePulseOximeterMeasurement(val, { continuous });
        if (!parsed) return;
        if (parsed.percent != null) {
          onSpo2?.({ percent: parsed.percent, pulseRate: parsed.pulseRate, ts: parsed.ts, characteristicUuid: cUuid });
        }
        if (parsed.pulseRate != null && !capabilities.hasHeartRate) {
          onHeartRate?.({ bpm: parsed.pulseRate, ts: parsed.ts, characteristicUuid: cUuid });
        }
      };
      monitorChar('1822', '2a5f', handlePlx(true));
      monitorChar('1822', '2a5e', handlePlx(false));
      try {
        const spot = await dev.readCharacteristicForService(GATT_SERVICES.PULSE_OXIMETER, GATT_CHARACTERISTICS.PLX_SPOT_CHECK);
        if (spot?.value) handlePlx(false)(spot.value, GATT_CHARACTERISTICS.PLX_SPOT_CHECK);
      } catch {}
    }

    // 3. Health Thermometer Service (0x1809 -> 0x2A1C / 0x2A1E)
    if (capabilities.hasThermometer) {
      const onTemp = (val, cUuid) => {
        const parsed = parseTemperatureMeasurement(val);
        if (parsed) onVital?.({ metric: 'temperature', value: parsed.celsius, unit: '°C', ts: parsed.ts, characteristicUuid: cUuid });
      };
      monitorChar('1809', '2a1c', onTemp);
      monitorChar('1809', '2a1e', onTemp);
    }

    // 4. Blood Pressure Service (0x1810 -> 0x2A35)
    if (capabilities.hasBloodPressure) {
      monitorChar('1810', '2a35', (val, cUuid) => {
        const parsed = parseBloodPressureMeasurement(val);
        if (parsed) {
          onVital?.({
            metric: 'blood_pressure',
            systolic: parsed.systolic,
            diastolic: parsed.diastolic,
            pulseRate: parsed.pulseRate,
            ts: parsed.ts,
            characteristicUuid: cUuid,
          });
        }
      });
    }

    // 5. Glucose Service (0x1808 -> 0x2A18)
    if (capabilities.hasGlucose) {
      monitorChar('1808', '2a18', (val, cUuid) => {
        const parsed = parseGlucoseMeasurement(val);
        if (parsed) onVital?.({ metric: 'blood_glucose', value: parsed.mgDl, unit: 'mg/dL', ts: parsed.ts, characteristicUuid: cUuid });
      });
    }

    // 6. Weight Scale Service (0x181D -> 0x2A9D)
    if (capabilities.hasWeightScale) {
      monitorChar('181d', '2a9d', (val, cUuid) => {
        const parsed = parseWeightMeasurement(val);
        if (parsed) onVital?.({ metric: 'weight', value: parsed.kg, unit: 'kg', ts: parsed.ts, characteristicUuid: cUuid });
      });
    }

    // 7. Heart Rate Service (0x180D -> 0x2A37, including RR-intervals for HRV RMSSD)
    let hrSubscribed = false;
    if (capabilities.hasHeartRate) {
      hrSubscribed = monitorChar('180d', '2a37', (val, cUuid) => {
        const parsed = parseHeartRateMeasurement(val);
        if (parsed) {
          onState?.('connected');
          onHeartRate?.({ ...parsed, characteristicUuid: cUuid });
        }
      });
    }

    if (capabilities.proprietaryOnly) {
      console.log('[BLE] Connected without standard health GATT services. Discovered:', list.map((s) => s.service));
      onState?.('connected_no_heart_rate');
    } else {
      onState?.('connected');
    }

    return {
      id: dev.id,
      name: resolvedName || dev.name || 'Smartwatch',
      heartRate: hrSubscribed,
      spo2: capabilities.hasSpo2,
      capabilities,
      manufacturer,
      deviceInfo,
      services: list,
    };
  })();

  connectInFlight = run;
  try {
    return await run;
  } finally {
    if (connectInFlight === run) {
      connectInFlight = null;
      activeConnectTargetId = null;
    }
  }
}

export function isConnected() {
  return Boolean(connected);
}

export async function disconnect({ keepReconnect = false, cancelPending = true } = {}) {
  if (!keepReconnect) {
    manualDisconnect = true;
    inOutOfRangeMode = false;
    clearReconnectTimer();
    clearRangeWatcher();
    lastConnectArgs = null;
  }
  if (cancelPending) {
    connectEpoch += 1;
    const pendingId = activeConnectTargetId;
    connectInFlight = null;
    activeConnectTargetId = null;
    if (pendingId) {
      try { await getManager().cancelDeviceConnection(pendingId); } catch {}
    }
  }
  clearSubscriptions();
  if (connected) {
    try { await connected.cancelConnection(); } catch {}
    connected = null;
  }
}
