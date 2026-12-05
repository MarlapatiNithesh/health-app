import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  LogBox,
  NativeModules,
  PermissionsAndroid,
  Share,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import * as Battery from 'expo-battery';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as SecureStore from 'expo-secure-store';
import {
  SOURCE,
  buildSamples,
  nativeHealthState,
  observeHealthUpdates,
  readStepHistory,
  readHourlyToday,
  buildHourlySamples,
  readToday,
  requestHealthPermissions,
  startLiveSteps,
} from './health/healthService';
import { uploadHealth, refreshAuth } from './health/uploader';
import { buildBleUnifiedSample } from './health/unifiedHealthEngine';
import { buildWebCandidates, getDefaultApiHost } from './health/devHost';
import * as ble from './health/bleService';

LogBox.ignoreAllLogs(true);

let Constants = null;
try {
  Constants = require('expo-constants')?.default || require('expo-constants');
} catch {
  Constants = null;
}

const isExpoGo =
  Constants?.executionEnvironment === 'storeClient' ||
  Constants?.appOwnership === 'expo' ||
  Constants?.appOwnership === 'guest';

let Notifications = null;
try {
  Notifications = require('expo-notifications');
  if (Notifications?.setNotificationHandler) {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
        priority: Notifications.AndroidNotificationPriority?.MAX,
      }),
    });
  }
} catch (e) {
  console.log('[App] expo-notifications load notice:', e?.message);
}

async function setupNotificationChannels() {
  if (!Notifications || Platform.OS !== 'android') return;
  if (isExpoGo || typeof Notifications?.setNotificationChannelAsync !== 'function') {
    return;
  }
  try {
    await Notifications.setNotificationChannelAsync('critical-health-alerts', {
      name: 'Critical Health Alerts (Emergency 0s Bypass)',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#FF0055',
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      bypassDnd: true,
            enableVibrate: true,
      showBadge: true,
    });

    await Notifications.setNotificationChannelAsync('pacing-health-alerts', {
      name: 'Daily Pacing & Medication Reminders',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 200],
      lightColor: '#00D1FF',
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      bypassDnd: false,
            enableVibrate: true,
      showBadge: true,
    });
    console.log('[App] Notification channels configured');
  } catch (e) {
    console.log('[App] setupNotificationChannels err:', e?.message);
  }
}

async function popHeadsUpNotification({ title, body, priority = 'normal', category = 'circadian_goal', data = {} }) {
  if (!Notifications) {
    console.log('[App] Notifications module not available for popup');
    return;
  }
  try {
    const isCritical = priority === 'critical' || category === 'emergency_protocol';
    await Notifications.scheduleNotificationAsync({
      content: {
        title: title || '⚡ Health Telemetry Update',
        body: body || '',
        data: data || {},
        ...(Platform.OS === 'android' && Notifications.AndroidNotificationPriority?.MAX
          ? { priority: Notifications.AndroidNotificationPriority.MAX }
          : {}),
        color: isCritical ? '#FF0055' : '#00E5FF',
      },
      trigger: null,
      ...(Platform.OS === 'android'
        ? { channelId: isCritical ? 'critical-health-alerts' : 'pacing-health-alerts' }
        : {}),
    });
    console.log('[App] Heads-up pop notification dispatched to OS lockscreen & tray:', title);
  } catch (e) {
    console.warn('[App] popHeadsUpNotification error:', e?.message);
  }
}

const ALL_HEALTH_METRICS = [
  'steps',
  'distance',
  'calories',
  'heart_rate',
  'hrv',
  'spo2',
  'blood_pressure_systolic',
  'blood_pressure_diastolic',
  'blood_glucose',
  'respiratory_rate',
  'temperature',
  'weight',
  'sleep',
];

const API_URL = getDefaultApiHost();
const SYNC_EVERY_MS = 5 * 60 * 1000; // foreground refresh; native OS SDK schedules background work
const memberStorageKey = (name, memberId) => {
  const safeName = String(name).replace(/[^A-Za-z0-9._-]/g, '_');
  const value = String(memberId || 'unknown-member');
  let hashA = 2166136261;
  let hashB = 5381;
  for (const character of value) {
    const code = character.codePointAt(0);
    hashA = Math.imul(hashA ^ code, 16777619);
    hashB = Math.imul(hashB ^ code, 33);
  }
  // SecureStore keys permit only letters, digits, periods, hyphens, and underscores.
  return `${safeName}_${(hashA >>> 0).toString(36)}_${(hashB >>> 0).toString(36)}`;
};
const localDayKey = (date = new Date()) => {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

// ─── Shell Component ──────────────────────────────────────────────────────────
function Shell() {
  const insets = useSafeAreaInsets();
  const web = useRef(null);
  const webReady = useRef(false);
  const loadFailedForAttempt = useRef(false);
  const token = useRef(null);
  const refreshTokenRef = useRef(null);
  const activeMemberId = useRef(null);
  const voiceSettingsRef = useRef({ enabled: true, languageTag: 'en-IN' });
  const selectedHealthPermissions = useRef(null);
  const asked = useRef(false);    // Have we already shown the permission sheet?
  const permissionGranted = useRef(null);
  const healthStoreGranted = useRef(null);
  const pedometerGranted = useRef(false);
  const busy = useRef(false);     // Prevent concurrent syncs
  const needsYearPass = useRef(false); // the first quick read is done; the year of history follows
  const busySince = useRef(0);    // when the running sync started (a sync stuck for minutes is dropped)
  const pendingSync = useRef(null); // an explicit request (the person just allowed health access) that arrived while another sync ran
  const bleHr = useRef({ sum: 0, n: 0, since: 0, deviceId: null, hasUploadedFirst: false }); // buffers BLE heart rate, uploads first reading immediately and averages every 15s
  const bleMeta = useRef({ name: null, manufacturer: null });
  const backfillPending = useRef(null); // the year-long first read is marked done only after it was uploaded
  const healthUpdates = useRef(null);
  const sensorSyncTimer = useRef(null);
  const syncRef = useRef(null);
  const last = useRef(null);      // Last telemetry payload sent to the web app
  const live = useRef({ steps: 0, sensorSteps: 0, sleepMinutes: 0, sub: null }); // Fallback state

  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [webKey, setWebKey] = useState(0); // Increment to force WebView reload
  const [urlIndex, setUrlIndex] = useState(0);
  const activeCandidates = useMemo(() => buildWebCandidates(), [webKey]);
  const activeWebUrl = activeCandidates[urlIndex % activeCandidates.length];

  const handleUrlFailure = useCallback(() => {
    if (webReady.current) return;
    if (urlIndex < activeCandidates.length - 1) {
      console.log(`[WebView] Trying candidate ${urlIndex + 2}: ${activeCandidates[urlIndex + 1]}`);
      setUrlIndex((idx) => idx + 1);
    } else {
      console.warn('[WebView] All web candidates failed:', activeCandidates);
      setFailed(true);
      setLoading(false);
    }
  }, [urlIndex, activeCandidates]);

  // Avoid leaving the user on an indefinite splash screen when the local Vite server is unavailable.
  useEffect(() => {
    if (!loading || failed || webReady.current) return undefined;
    const timer = setTimeout(() => {
      if (!webReady.current) {
        handleUrlFailure();
      }
    }, 5000);
    return () => clearTimeout(timer);
  }, [loading, failed, urlIndex, handleUrlFailure]);

  const readBattery = async () => {
    try {
      const lvl = await Battery.getBatteryLevelAsync();
      return lvl >= 0 ? Math.round(lvl * 100) : null;
    } catch {
      return null;
    }
  };

  // ── Push payload into the web app ─────────────────────────────────────────
  // Sets window.__LATEST_HEALTH_TELEMETRY__ + dispatches 'nativeHealthTelemetry' event.
  // The web app's nativeBridge.js listens for this event.
  const push = useCallback((payload) => {
    last.current = payload;
    const js = `
      (function(){try{
        var p=${JSON.stringify(payload)};
        window.__LATEST_HEALTH_TELEMETRY__=p;
        window.dispatchEvent(new CustomEvent('nativeHealthTelemetry',{detail:p}));
        if(typeof window.onNativeHealthTelemetry==='function') window.onNativeHealthTelemetry(p);
      }catch(e){}}()); true;`;
    web.current?.injectJavaScript(js);
  }, []);

  const pushBle = useCallback((event, data) => {
    const js = `(function(){try{window.dispatchEvent(new CustomEvent('nativeBle',{detail:${JSON.stringify({ event, data })}}));}catch(e){}}()); true;`;
    web.current?.injectJavaScript(js);
  }, []);

  const flushBleHr = useCallback(() => {
    const b = bleHr.current;
    if (!b.deviceId || b.n <= 0 || !token.current) return;
    const ts = b.since || Date.now();
    const value = Math.round(b.sum / b.n);
    const meta = bleMeta.current;
    bleHr.current = { sum: 0, n: 0, since: ts, deviceId: b.deviceId, hasUploadedFirst: true };
    const sample = buildBleUnifiedSample({
      deviceId: b.deviceId,
      deviceName: meta.name,
      manufacturer: meta.manufacturer,
      metric: 'heart_rate',
      value,
      unit: 'bpm',
      ts,
      slotMs: 15_000,
    });
    if (!sample) return;
    uploadWithRefresh([sample], ['heart_rate'])
      .then(() => pushBle('saved', { bpm: value, metric: 'heart_rate', ts }))
      .catch((e) => console.log('[BLE] upload failed:', e?.message));
  }, [pushBle]);

  // Connect a watch over Bluetooth LE GATT: streams real-time metrics to UI and syncs unified samples to backend
  const connectWatch = useCallback(async (deviceId, { quiet = false, name = '' } = {}) => {
    bleMeta.current = { name: name || null, manufacturer: null };
    try {
      const dev = await ble.connect(deviceId, {
        onHeartRate: (hr) => {
          pushBle('heartRate', hr);
          const meta = bleMeta.current;
          const b = bleHr.current;
          if (!b.since || b.deviceId !== deviceId) {
            b.since = hr.ts;
            b.deviceId = deviceId;
          }
          b.sum += hr.bpm;
          b.n += 1;

          // Upload first valid reading immediately so database & dashboard reflect live connection at once
          if ((!b.hasUploadedFirst || hr.ts - b.since >= 15_000) && b.n > 0 && token.current) {
            const value = Math.round(b.sum / b.n);
            bleHr.current = { sum: 0, n: 0, since: hr.ts, deviceId, hasUploadedFirst: true };
            const samples = [];
            const hrSample = buildBleUnifiedSample({
              deviceId,
              deviceName: meta.name,
              manufacturer: meta.manufacturer,
              characteristicUuid: hr.characteristicUuid,
              metric: 'heart_rate',
              value,
              unit: 'bpm',
              ts: hr.ts,
              slotMs: b.hasUploadedFirst ? 15_000 : null,
            });
            if (hrSample) samples.push(hrSample);
            if (hr.hrvMs != null) {
              const hrvSample = buildBleUnifiedSample({
                deviceId,
                deviceName: meta.name,
                manufacturer: meta.manufacturer,
                characteristicUuid: hr.characteristicUuid,
                metric: 'hrv',
                value: hr.hrvMs,
                unit: 'ms',
                ts: hr.ts,
                slotMs: 15_000,
              });
              if (hrvSample) samples.push(hrvSample);
            }
            if (samples.length > 0) {
              uploadWithRefresh(samples, samples.map((s) => s.metric))
                .then(() => pushBle('saved', { bpm: value, hrvMs: hr.hrvMs ?? null, ts: hr.ts }))
                .catch((e) => console.log('[BLE] HR/HRV upload failed:', e?.message));
            }
          }
        },
        onSpo2: (o) => {
          pushBle('spo2', o);
          if (!token.current) return;
          const meta = bleMeta.current;
          const sample = buildBleUnifiedSample({
            deviceId,
            deviceName: meta.name,
            manufacturer: meta.manufacturer,
            characteristicUuid: o.characteristicUuid,
            metric: 'spo2',
            value: o.percent,
            unit: '%',
            ts: o.ts,
            slotMs: 60_000,
          });
          if (!sample) return;
          uploadWithRefresh([sample], ['spo2'])
            .then(() => pushBle('saved', { bpm: null, spo2: o.percent, ts: o.ts }))
            .catch((e) => console.log('[BLE] spo2 upload failed:', e?.message));
        },
        onVital: (v) => {
          pushBle('vital', v);
          if (!token.current) return;
          const meta = bleMeta.current;
          const samples = [];
          if (v.metric === 'blood_pressure') {
            const sysSample = buildBleUnifiedSample({
              deviceId,
              deviceName: meta.name,
              manufacturer: meta.manufacturer,
              characteristicUuid: v.characteristicUuid,
              metric: 'blood_pressure_systolic',
              value: v.systolic,
              unit: 'mmHg',
              ts: v.ts,
              slotMs: 60_000,
            });
            const diaSample = buildBleUnifiedSample({
              deviceId,
              deviceName: meta.name,
              manufacturer: meta.manufacturer,
              characteristicUuid: v.characteristicUuid,
              metric: 'blood_pressure_diastolic',
              value: v.diastolic,
              unit: 'mmHg',
              ts: v.ts,
              slotMs: 60_000,
            });
            if (sysSample) samples.push(sysSample);
            if (diaSample) samples.push(diaSample);
          } else {
            const single = buildBleUnifiedSample({
              deviceId,
              deviceName: meta.name,
              manufacturer: meta.manufacturer,
              characteristicUuid: v.characteristicUuid,
              metric: v.metric,
              value: v.value,
              unit: v.unit,
              ts: v.ts,
              slotMs: 60_000,
            });
            if (single) samples.push(single);
          }
          if (samples.length > 0) {
            uploadWithRefresh(samples, samples.map((s) => s.metric))
              .then(() => pushBle('saved', { metric: v.metric, ts: v.ts }))
              .catch((e) => console.log(`[BLE] ${v.metric} upload failed:`, e?.message));
          }
        },
        onBattery: (b) => pushBle('battery', b),
        onState: (st) => {
          if (st === 'disconnected' || st === 'reconnecting' || st === 'out_of_range') flushBleHr();
          if (quiet && ['connecting', 'discovering', 'reconnecting'].includes(st)) return;
          pushBle('state', { state: st });
        },
        onServices: (info) => {
          bleMeta.current = {
            name: info?.deviceName || info?.deviceInfo?.model || name || bleMeta.current.name,
            manufacturer: info?.manufacturer?.name || info?.manufacturer?.id || info?.deviceInfo?.manufacturer || bleMeta.current.manufacturer,
          };
          pushBle('services', info);
        },
      });
      bleMeta.current = {
        name: dev.name || name || null,
        manufacturer: dev.manufacturer?.name || dev.manufacturer?.id || dev.deviceInfo?.manufacturer || null,
      };
      const watchKey = memberStorageKey('ble_watch_id', activeMemberId.current || 'unknown-member');
      await SecureStore.setItemAsync(watchKey, String(deviceId)).catch(() => {});
      pushBle('connectedDevice', { ...dev, quiet });
    } catch (e) {
      if (e?.message === 'BLE_CONNECT_CANCELLED') return;
      pushBle('state', { state: 'disconnected' });
      if (!quiet) {
        pushBle('error', {
          message: e?.message || 'GATT_CONNECT_FAILED',
          deviceId,
          name,
        });
      }
    }
  }, [pushBle, flushBleHr]);

  // ── Master sync: permission → read → push → upload ────────────────────────
  const sync = useCallback(
    async ({ prompt = false, force = false, permissions = null, isInitialLogin = false, backfill = false } = {}) => {
      if (busy.current) {
        if (Date.now() - busySince.current < 90_000) {
          // never lose an explicit request such as "the person just allowed health access": run it as soon as this one ends
          if (prompt || force || (Array.isArray(permissions) && permissions.length > 0)) pendingSync.current = { prompt, force, permissions, isInitialLogin, backfill };
          return;
        }
        console.log('[Health] the last sync was stuck for over 90 seconds; starting again');
      }
      busy.current = true;
      busySince.current = Date.now();
      try {
        const battery = await readBattery();
        const base = {
          type: 'HEALTH_TELEMETRY',
          platform: Platform.OS,
          source: SOURCE,
          battery,
          fetchedAt: new Date().toISOString(),
          isNativeApp: true, // Tells the web app to hide the fake phone frame
        };

        // Until the person has chosen what to share (the permission step in the app), do not open the phone's sheet.
        const hasChoice = (Array.isArray(permissions) && permissions.length > 0)
          || (Array.isArray(selectedHealthPermissions.current) && selectedHealthPermissions.current.length > 0)
          || asked.current;
        if (!prompt && !force && !hasChoice) return;

        const state = nativeHealthState();
        let selected = (Array.isArray(permissions) && permissions.length > 0)
          ? permissions
          : (Array.isArray(selectedHealthPermissions.current) && selectedHealthPermissions.current.length > 0)
          ? selectedHealthPermissions.current
          : ALL_HEALTH_METRICS;

        if (prompt || force || !asked.current) {
          const r = await requestHealthPermissions(selected);
          selectedHealthPermissions.current = selected;
          asked.current = true;
          permissionGranted.current = r.granted;
          healthStoreGranted.current = r.healthStoreGranted;
          pedometerGranted.current = Boolean(r.pedometerGranted);
          const scope = activeMemberId.current || 'unknown-member';
          await SecureStore.setItemAsync(memberStorageKey('health_permissions_selected', scope), JSON.stringify(selected)).catch(() => {});
          await SecureStore.setItemAsync(memberStorageKey('health_asked', scope), '1').catch(() => {});
          await SecureStore.setItemAsync(memberStorageKey('health_permission_granted', scope), String(permissionGranted.current)).catch(() => {});
          await SecureStore.setItemAsync(memberStorageKey('health_store_granted', scope), String(healthStoreGranted.current)).catch(() => {});
          await SecureStore.setItemAsync(memberStorageKey('pedometer_granted', scope), String(pedometerGranted.current)).catch(() => {});
          if (!r.granted) {
            push({
              ...base,
              status: 'permission_denied',
              reason: r.reason,
              today: { steps: 0 },
              history: [],
              liveSteps: 0,
              batteryLevel: battery,
            });
            return;
          }
        }
        selected = Array.isArray(selectedHealthPermissions.current) ? selectedHealthPermissions.current : selected;
        const wantsSteps = selected.includes('steps');
        const startPedometer = async (initialStoreSteps = 0) => {
          if (!wantsSteps || !pedometerGranted.current || live.current.sub) return;
          const sensorKey = memberStorageKey(
            'phone_pedometer_steps',
            `${activeMemberId.current || 'unknown-member'}:${localDayKey()}`,
          );
          const storeNum = Number(initialStoreSteps) || 0;
          const storedSteps = Number(await SecureStore.getItemAsync(sensorKey).catch(() => '0')) || 0;
          // When Health Connect / HealthKit reports a reading, that is the authoritative baseline
          const baseline = storeNum > 0 ? storeNum : Math.max(live.current.sensorSteps || 0, storedSteps);
          live.current.sensorSteps = baseline;
          if (storeNum > 0 && activeMemberId.current) {
            SecureStore.setItemAsync(sensorKey, String(storeNum)).catch(() => {});
          }
          const subscription = await startLiveSteps((count) => {
            const previous = live.current.sensorSteps || 0;
            const next = Math.max(previous, Number(count) || 0);
            if (next <= previous) return;
            live.current.sensorSteps = next;
            if (activeMemberId.current) SecureStore.setItemAsync(sensorKey, String(next)).catch(() => {});

            const current = last.current;
            if (current) {
              const storeSteps = Number(current.today?.steps) || 0;
              const visibleSteps = Math.max(storeSteps, next);
              // calories and distance stay exactly what the phone measured; only the step count moves live
              const visibleCalories = Number(current.today?.activeCalories) || null;
              const visibleDistance = Number(current.today?.distanceM) || null;
              const useSensor = next > storeSteps;

              push({
                ...current,
                status: visibleSteps > 0 ? 'ok' : current.status,
                stepSource: useSensor ? 'phone_pedometer' : (current.stepSource || SOURCE),
                today: {
                  ...(current.today || {}),
                  steps: visibleSteps,
                  activeCalories: visibleCalories,
                  distanceM: visibleDistance,
                },
                liveSteps: visibleSteps,
                health: {
                  ...(current.health || {}),
                  steps: { today: visibleSteps, unit: 'count' },
                  calories: { activeToday: visibleCalories, unit: 'kcal' },
                  distance: { todayMeters: visibleDistance, unit: 'm' },
                },
              });
            }

            if (sensorSyncTimer.current) clearTimeout(sensorSyncTimer.current);
            sensorSyncTimer.current = setTimeout(() => syncRef.current?.(), 15_000);
          }, baseline);
          live.current.sub = subscription;
        };

        // A) Health store not usable → fallback to the phone step sensor
        if (!state.ok) {
          await startPedometer();
          const sensorSteps = live.current.sensorSteps || 0;
          // the phone's step sensor counts steps only: calories and distance are not guessed from them
          const sensorCalories = null;
          const sensorDistance = null;
          const payload = {
            ...base,
            status: sensorSteps > 0 ? 'sensor_only' : 'unavailable',
            reason: state.reason,
            source: sensorSteps > 0 ? 'phone_pedometer' : 'none',
            stepSource: 'phone_pedometer',
            today: {
              steps: sensorSteps,
              activeCalories: sensorCalories,
              distanceM: sensorDistance,
              sleepMinutes: live.current.sleepMinutes || 0,
            },
            history: [],
            liveSteps: sensorSteps,
            batteryLevel: battery,
            health: {
              steps: { today: sensorSteps, unit: 'count' },
              calories: { activeToday: sensorCalories, unit: 'kcal' },
              distance: { todayMeters: sensorDistance, unit: 'm' },
              sleep: { durationMinutes: live.current.sleepMinutes || 0, unit: 'minutes' },
              source: 'PHONE_PEDOMETER',
            },
          };
          push({
            ...payload,
          });
          if (token.current && sensorSteps > 0) {
            try {
              const samples = buildSamples(
                { steps: sensorSteps, activeCalories: sensorCalories, distanceM: sensorDistance },
                [],
                { stepProvider: 'phone_pedometer', stepDeviceId: 'phone-motion-sensor' },
              );
              const upload = await uploadWithRefresh(samples, ['steps', 'calories', 'distance']);
              push({ ...payload, databaseSync: { status: 'saved', accepted: upload.accepted, uploaded: upload.uploaded } });
            } catch (sensorErr) {
              console.log('[Health] sensor upload error:', sensorErr?.message);
              push({ ...payload, databaseSync: { status: 'error', message: sensorErr?.message || 'Sensor sync failed' } });
            }
          }
          return;
        }

        if (healthStoreGranted.current === true && !healthUpdates.current) {
          healthUpdates.current = await observeHealthUpdates(() => sync(), selectedHealthPermissions.current).catch((e) => {
            console.log('[Health] observer setup failed:', e?.message);
            return null;
          });
        }

        // C) Read real data from Google Health Connect / Apple HealthKit
        let today;
        let history;
        if (!selected.length) {
          today = {
            steps: 0, activeCalories: null, distanceM: null, heartRate: null,
            hrvMs: null, spo2: null, bloodGlucose: null, bloodPressureSystolic: null,
            bloodPressureDiastolic: null, respiratoryRate: null, weightKg: null, sleepMinutes: 0,
          };
          history = [];
        } else {
          // A null grant state means the native key has not been restored yet.
          // Incremental Sync vs Initial 30-Day Sync:
          // When a user logs in for the first time, fetch the previous 30 days.
          // On later syncs (foreground, 5-min intervals, end-of-day background sync),
          // check what was the user's lastSync from SecureStore and fetch from that day up to today.
          // Always fetch full 30-day history on every sync (auto or manual) so that
          // no past days show 0 steps and the complete 30-day timeline is persisted to the database.
          // the first sync after this update reads a whole year (so the 3-month and year views have data); later syncs read 30 days
          const memberScope = activeMemberId.current || 'unknown-member';
          const backfillKey = memberStorageKey('health_backfill_365_measured', memberScope);
          const backfilled = (await SecureStore.getItemAsync(backfillKey).catch(() => null)) === '1';
          // The first read is the last 30 days only, so today's numbers reach the screen and the server within seconds.
          // The year of history for the 3-month and year views is read straight after, in a second pass.
          const daysToFetch = backfill && !backfilled ? 365 : 30;
          needsYearPass.current = !backfilled && !backfill;

          let freshHistory = [];
          [today, freshHistory] = await Promise.all([
            readToday(selected),
            readStepHistory(daysToFetch, selected),
          ]);
          backfillPending.current = backfill && !backfilled && freshHistory.length > 30 ? backfillKey : null;

          // Merge fresh incremental history into cached in-memory history
          const mergedMap = new Map();
          if (Array.isArray(last.current?.history)) {
            for (const h of last.current.history) {
              if (h?.date) mergedMap.set(h.date, h);
            }
          }
          for (const h of freshHistory) {
            if (h?.date) mergedMap.set(h.date, h);
          }
          history = Array.from(mergedMap.values()).sort((a, b) => b.date.localeCompare(a.date));
        }

        let stepProvider = SOURCE;
        if (wantsSteps && pedometerGranted.current) {
          const storeSteps = today.steps || 0;
          await startPedometer(storeSteps);
          const sensorSteps = live.current.sensorSteps || 0;
          // When a user connects with a wearable (Fitbit, Whoop, Google Fit, Samsung Health, etc.),
          // default phone and wearable steps are NEVER added together; we choose the best reading:
          const maxSteps = Math.max(storeSteps, sensorSteps);
          today.steps = maxSteps;
          stepProvider = sensorSteps > storeSteps ? 'phone_pedometer' : SOURCE;
        }

        const hasData =
          today.steps > 0 ||
          history.some((d) => d.steps > 0) ||
          Boolean(
            today.heartRate ||
              today.hrvMs ||
              today.spo2 ||
              today.bloodGlucose ||
              today.bloodPressureSystolic ||
              today.bloodPressureDiastolic ||
              today.respiratoryRate ||
              today.temperatureC != null ||
              today.sleepMinutes ||
              today.activeCalories ||
              today.distanceM ||
              today.weightKg
          );

        const payload = {
          ...base,
          status: hasData ? 'ok' : 'no_data',
          reason: hasData
            ? null
            : Platform.OS === 'android'
            ? 'NO_SOURCE_APP'
            : 'NO_DATA_OR_DENIED',
          today,
          history,
          stepSource: stepProvider,
          // Compatibility with existing web app frontend (AuthContext + HomeScreen)
          liveSteps: today.steps,
          batteryLevel: battery,
          permissionGranted: hasData ? true : permissionGranted.current,
          healthAvailable: hasData || permissionGranted.current === true,
          healthAuthorized: hasData || permissionGranted.current === true,
          healthSource: SOURCE.toUpperCase(),
          health: {
            steps: { today: today.steps, unit: 'count' },
            calories: { activeToday: today.activeCalories ?? 0, unit: 'kcal' },
            distance: { todayMeters: today.distanceM ?? 0, unit: 'm' },
            heartRate: today.heartRate
              ? { latest: today.heartRate.latest, average: today.heartRate.avg, unit: 'bpm' }
              : null,
            hrv: today.hrvMs ? { latest: today.hrvMs, unit: 'ms' } : null,
            spo2: today.spo2 != null ? { latest: Math.round(today.spo2 <= 1 ? today.spo2 * 100 : (today.spo2 > 100 ? today.spo2 / 100 : today.spo2)), unit: '%' } : null,
            bloodGlucose: today.bloodGlucose ? { latestMgDl: today.bloodGlucose, unit: 'mg/dL' } : null,
            bloodPressure: today.bloodPressureSystolic && today.bloodPressureDiastolic
              ? { systolic: today.bloodPressureSystolic, diastolic: today.bloodPressureDiastolic, unit: 'mmHg' }
              : null,
            respiratoryRate: today.respiratoryRate ? { latest: today.respiratoryRate, unit: 'count/min' } : null,
            temperature: today.temperatureC != null ? { latest: today.temperatureC, unit: '°C' } : null,
            weight: today.weightKg ? { latestKg: today.weightKg, unit: 'kg' } : null,
            sleep: { durationMinutes: today.sleepMinutes ?? 0, unit: 'minutes' },
            source: SOURCE.toUpperCase(),
            fetchedAt: base.fetchedAt,
          },
        };

        push(payload);

        // D) Upload fresh captured samples directly to PostgreSQL database
        if (token.current) {
          const samples = buildSamples(today, history, {
            stepProvider,
            stepDeviceId: stepProvider === 'phone_pedometer' ? 'phone-motion-sensor' : null,
          });
          // today hour by hour, for the Day view of steps, calories and heart rate
          try { samples.push(...buildHourlySamples(await readHourlyToday(selectedHealthPermissions.current))); } catch (e) { console.log('[Health] hourly read:', e?.message); }
          try {
            const upload = await uploadWithRefresh(samples, selectedHealthPermissions.current);
            if (backfillPending.current) { await SecureStore.setItemAsync(backfillPending.current, '1').catch(() => {}); backfillPending.current = null; }
            if (needsYearPass.current) { needsYearPass.current = false; setTimeout(() => syncRef.current?.({ backfill: true }), 2000); }
            const memberScope = activeMemberId.current || 'unknown-member';
            await SecureStore.setItemAsync(
              memberStorageKey('last_health_sync_time', memberScope),
              new Date().toISOString()
            ).catch(() => {});
            push({ ...payload, databaseSync: { status: 'saved', accepted: upload.accepted, uploaded: upload.uploaded } });
          } catch (e) {
            console.log('[Health] upload failed:', e?.message);
            if (e?.message?.includes('member_inactive') || e?.message?.includes('user_not_found') || e?.message?.includes('401')) {
              token.current = null;
              await SecureStore.deleteItemAsync('auth_token').catch(() => {});
              await SecureStore.deleteItemAsync('auth_member_id').catch(() => {});
            }
            push({ ...payload, databaseSync: { status: 'error', message: e?.message || 'Upload failed' } });
          }
        }
        // ── Auto-Check Unread Server Notifications for Native Lockscreen / Heads-Up Popup ──
        if (token.current && API_URL && Notifications) {
          try {
            const nRes = await fetch(`${API_URL}/notifications?limit=10`, {
              headers: { Authorization: `Bearer ${token.current}` },
            });
            if (nRes.ok) {
              const nData = await nRes.json();
              const unreadList = (nData?.notifications || []).filter(
                (n) => n.status !== 'read' && n.status !== 'dismissed' && n.status !== 'suppressed' && n.status !== 'failed'
              );
              if (unreadList.length > 0) {
                const histKey = memberStorageKey('native_pop_history', activeMemberId.current || 'unknown-member');
                let hist = { ids: [], sem: {} };
                try {
                  const rawH = await SecureStore.getItemAsync(histKey);
                  if (rawH) {
                    const parsed = JSON.parse(rawH);
                    if (Array.isArray(parsed?.ids)) hist.ids = parsed.ids;
                    if (parsed?.sem && typeof parsed.sem === 'object') hist.sem = parsed.sem;
                  }
                } catch {}
                const nowMs = Date.now();
                const freshCand = unreadList.find((n) => {
                  if (!n?.id || hist.ids.includes(n.id)) return false;
                  const isCrit = n.priority === 'critical' || n.category === 'emergency_protocol';
                  const createdMs = n.createdAt ? Date.parse(n.createdAt) : nowMs;
                  if (!isCrit && Number.isFinite(createdMs) && (nowMs - createdMs) > 35 * 60_000) return false;
                  const semKey = n.sourceRefId && (n.category === 'medication_reminder' || n.category === 'chrono_regimen')
                    ? `dose:${n.sourceRefId}`
                    : `cat:${n.category}:${String(n.title || '').toLowerCase()}`;
                  const prevTs = Number(hist.sem[semKey] || 0);
                  if (!isCrit && prevTs && (nowMs - prevTs) < 60 * 60_000) return false;
                  return true;
                });

                if (freshCand) {
                  const isCrit = freshCand.priority === 'critical' || freshCand.category === 'emergency_protocol';
                  const semKey = freshCand.sourceRefId && (freshCand.category === 'medication_reminder' || freshCand.category === 'chrono_regimen')
                    ? `dose:${freshCand.sourceRefId}`
                    : `cat:${freshCand.category}:${String(freshCand.title || '').toLowerCase()}`;
                  hist.ids = [...hist.ids.filter((x) => x !== freshCand.id).slice(-99), freshCand.id];
                  hist.sem[semKey] = nowMs;
                  for (const [k, ts] of Object.entries(hist.sem)) {
                    if (nowMs - Number(ts) > 24 * 3600_000) delete hist.sem[k];
                  }
                  await SecureStore.setItemAsync(histKey, JSON.stringify(hist)).catch(() => {});

                const isCourseNotice = ['course_completed', 'course_ending_tomorrow', 'insufficient_supply', 'updated_prescription_needed'].includes(freshCand.metadata?.phase);
                const isRealDose = (freshCand.category === 'medication_reminder' || freshCand.category === 'chrono_regimen') &&
                  freshCand.sourceType === 'care_task' &&
                  freshCand.metadata?.taskKind !== 'meal' &&
                  !isCourseNotice;
                const cleanTitle = String(freshCand.title || 'FitSure Update').replace(/MediBot\s*(?:Care)?[:\-]*/gi, 'FitSure ').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ').replace(/\s+/g, ' ').trim();
                const cleanBody = String(freshCand.body || '').replace(/MediBot/gi, 'FitSure').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ').replace(/\s+/g, ' ').trim();
                const spoken = `${cleanTitle}. ${cleanBody}`.trim();
                if (Platform.OS === 'android') {
                  await require('./modules/fitsure-bluetooth').showActionableNotification({
                    title: cleanTitle,
                    body: cleanBody,
                    doseId: isRealDose ? String(freshCand.doseId || freshCand.sourceRefId || freshCand.metadata?.doseId || '') : '',
                    notifId: String(freshCand.id || ''),
                    medName: String(freshCand.metadata?.medication || cleanTitle),
                    isCritical: isCrit,
                    spokenText: voiceSettingsRef.current.enabled ? spoken : '',
                  });
                  } else {
                    await popHeadsUpNotification({
                      title: freshCand.title,
                      body: freshCand.body,
                      priority: freshCand.priority,
                      category: freshCand.category,
                      data: freshCand,
                    });
                  }
                }
              }
            }
          } catch (e) {
            console.log('[Health] Notification server check notice:', e?.message);
          }
        }
      } catch (e) {
        console.log('[Health] sync error:', e?.message);
      } finally {
        busy.current = false;
        const next = pendingSync.current;
        if (next) { pendingSync.current = null; setTimeout(() => syncRef.current?.(next), 0); }
      }
    },
    [push]
  );
  syncRef.current = sync;

  // Uploads to the server. If the login has expired (401), get a new one with the refresh token and try once more.
  const uploadWithRefresh = async (samples, permissions) => {
    try {
      return await uploadHealth({ apiBase: API_URL, token: token.current, samples, permissions });
    } catch (err) {
      if (!String(err?.message || '').includes('→ 401') || !refreshTokenRef.current) throw err;
      const fresh = await refreshAuth({ apiBase: API_URL, refreshToken: refreshTokenRef.current });
      if (!fresh) throw err;
      token.current = fresh.accessToken;
      refreshTokenRef.current = fresh.refreshToken;
      await SecureStore.setItemAsync('auth_token', fresh.accessToken).catch(() => {});
      await SecureStore.setItemAsync('auth_refresh', fresh.refreshToken).catch(() => {});
      // keep the app screens signed in with the same new login
      web.current?.injectJavaScript(`(function(){try{localStorage.setItem('wellness_token',${JSON.stringify(fresh.accessToken)});localStorage.setItem('wellness_refresh',${JSON.stringify(fresh.refreshToken)});window.dispatchEvent(new CustomEvent('auth:refreshed',{detail:{token:${JSON.stringify(fresh.accessToken)}}}));}catch(e){}})(); true;`);
      return uploadHealth({ apiBase: API_URL, token: token.current, samples, permissions });
    }
  };

  // ── Restore session and sync on startup ───────────────────────────────────
  useEffect(() => {
    setupNotificationChannels();
    if (Notifications) {
      (async () => {
        if (Platform.OS === 'android') {
          try {
            const perms = [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
            if (Platform.Version >= 33 && PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) {
              perms.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
            }
            await PermissionsAndroid.requestMultiple(perms);
          } catch {}
        }
        try {
          const { status: existingStatus } = await Notifications.getPermissionsAsync();
          let finalStatus = existingStatus;
          if (existingStatus !== 'granted') {
            const { status } = await Notifications.requestPermissionsAsync();
            finalStatus = status;
          }
          console.log('[App] Push notification permission status:', finalStatus);
        } catch (err) {
          console.log('[App] Push permission error:', err?.message);
        }
      })();

      const receivedSub = Notifications.addNotificationReceivedListener?.((notification) => {
        if (!voiceSettingsRef.current.enabled) return;
        const content = notification?.request?.content || {};
        const data = content?.data || {};
        // WebView-originated POP_NATIVE_NOTIFICATION already schedules speech directly with localized text.
        if (data?.__fromWebBanner) return;
        const cleanTitle = String(content.title || '').replace(/MediBot\s*(?:Care)?[:\-]*/gi, 'FitSure ').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ').replace(/\s+/g, ' ').trim();
        const cleanBody = String(content.body || '').replace(/MediBot/gi, 'FitSure').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ').replace(/\s+/g, ' ').trim();
        const spoken = `${cleanTitle}. ${cleanBody}`.trim();
        if (spoken) {
          setTimeout(() => {
            require('./modules/fitsure-bluetooth').speakText(
              spoken,
              voiceSettingsRef.current.languageTag || 'en-IN',
              0.95,
            ).catch(() => {});
          }, 320);
        }
      });

      const responseSub = Notifications.addNotificationResponseReceivedListener?.((response) => {
        const notifData = response?.notification?.request?.content?.data || {};
        const js = `(function(){try{window.dispatchEvent(new CustomEvent('nativeNotificationTap',{detail:${JSON.stringify(notifData)}}));}catch(e){}}()); true;`;
        web.current?.injectJavaScript(js);
      });

      return () => {
        receivedSub?.remove?.();
        responseSub?.remove?.();
      };
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        token.current = await SecureStore.getItemAsync('auth_token');
        refreshTokenRef.current = await SecureStore.getItemAsync('auth_refresh');
        activeMemberId.current = await SecureStore.getItemAsync('auth_member_id');
        const savedVoice = await SecureStore.getItemAsync('fitsure_voice_settings').catch(() => null);
        if (savedVoice) {
          try {
            const parsed = JSON.parse(savedVoice);
            voiceSettingsRef.current = {
              enabled: parsed.enabled !== false,
              languageTag: parsed.languageTag || 'en-IN',
            };
          } catch {}
        }
        require('./modules/fitsure-bluetooth').syncBackgroundConfig({
          apiUrl: API_URL,
          token: token.current,
          refreshToken: refreshTokenRef.current,
          voiceEnabled: voiceSettingsRef.current.enabled,
          voiceLang: voiceSettingsRef.current.languageTag,
        }).catch(() => {});
        const scope = activeMemberId.current || 'unknown-member';
        asked.current = (await SecureStore.getItemAsync(memberStorageKey('health_asked', scope))) === '1';
        const savedPermission = await SecureStore.getItemAsync(memberStorageKey('health_permission_granted', scope));
        permissionGranted.current = savedPermission === 'true' ? true : savedPermission === 'false' ? false : null;
        const storePermission = await SecureStore.getItemAsync(memberStorageKey('health_store_granted', scope));
        healthStoreGranted.current = storePermission === 'true' ? true : storePermission === 'false' ? false : null;
        pedometerGranted.current = (await SecureStore.getItemAsync(memberStorageKey('pedometer_granted', scope))) === 'true';
        const savedPermissions = await SecureStore.getItemAsync(memberStorageKey('health_permissions_selected', scope));
        if (savedPermissions) {
          try { selectedHealthPermissions.current = JSON.parse(savedPermissions); } catch {}
        }
        if (activeMemberId.current) {
          const sensorKey = memberStorageKey('phone_pedometer_steps', `${activeMemberId.current}:${localDayKey()}`);
          live.current.sensorSteps = Number(await SecureStore.getItemAsync(sensorKey).catch(() => '0')) || 0;
        }
        if (token.current) {
          sync();
          // Reconnect this member's previously chosen watch automatically when in range
          const watchKey = memberStorageKey('ble_watch_id', activeMemberId.current || 'unknown-member');
          const watchId = await SecureStore.getItemAsync(watchKey).catch(() => null);
          if (watchId) setTimeout(() => connectWatch(watchId, { quiet: true }), 4000);
        }
      } catch (e) {
        console.log('[Health] SecureStore restore error:', e?.message);
      }
    })();
  }, [sync, connectWatch]);

  // ── Foreground refresh + 5-min interval ──────────────────────────────────
  useEffect(() => {
    const dispatchSpeechToWeb = (payload) => {
      web.current?.injectJavaScript(
        `(function(){try{window.dispatchEvent(new CustomEvent('nativeSpeechEvent',{detail:${JSON.stringify(payload)}}));}catch(e){}}()); true;`
      );
    };
    const unsubVoice = require('./modules/fitsure-bluetooth').subscribeVoiceEvents((ev) => {
      dispatchSpeechToWeb(ev);
    });
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        sync();
        ble.nudgeOutOfRangeReconnect?.({ passiveScanOnly: true }).catch(() => {});
      } else {
        require('./modules/fitsure-bluetooth').stopSpeechRecognition?.().catch(() => {});
        require('./modules/fitsure-bluetooth').stopSpeaking?.().catch(() => {});
        dispatchSpeechToWeb({ event: 'app_background' });
      }
    });
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') sync();
    }, SYNC_EVERY_MS);

    return () => {
      unsubVoice();
      appStateSub.remove();
      clearInterval(interval);
      // Unsubscribe pedometer
      live.current.sub?.remove?.();
    };
  }, [sync]);

  // ── Messages from the web app ─────────────────────────────────────────────
  const onMessage = async (event) => {
    let m;
    try {
      m = JSON.parse(event.nativeEvent.data);
    } catch {
      return;
    }

    switch (m.type) {
      // Sent by the web app right after OTP verification succeeds
      case 'LOGIN_SUCCESS':
        token.current = m.token;
        refreshTokenRef.current = m.refreshToken || null;
        if (m.refreshToken) await SecureStore.setItemAsync('auth_refresh', m.refreshToken).catch(() => {});
        else await SecureStore.deleteItemAsync('auth_refresh').catch(() => {});
        activeMemberId.current = String(m.memberId || (m.member && m.member.id) || 'unknown-member');
        await SecureStore.setItemAsync('auth_token', m.token).catch(() => {});
        await SecureStore.setItemAsync('auth_member_id', activeMemberId.current).catch(() => {});
        if (m.member) {
          await SecureStore.setItemAsync('auth_member_data', JSON.stringify(m.member)).catch(() => {});
        }
        {
          const scope = activeMemberId.current;
          asked.current = (await SecureStore.getItemAsync(memberStorageKey('health_asked', scope))) === '1';
          const savedPermission = await SecureStore.getItemAsync(memberStorageKey('health_permission_granted', scope));
          permissionGranted.current = savedPermission === 'true' ? true : savedPermission === 'false' ? false : null;
          const storePermission = await SecureStore.getItemAsync(memberStorageKey('health_store_granted', scope));
          healthStoreGranted.current = storePermission === 'true' ? true : storePermission === 'false' ? false : null;
          pedometerGranted.current = (await SecureStore.getItemAsync(memberStorageKey('pedometer_granted', scope))) === 'true';
          const savedPermissions = await SecureStore.getItemAsync(memberStorageKey('health_permissions_selected', scope));
          try { selectedHealthPermissions.current = savedPermissions ? JSON.parse(savedPermissions) : []; } catch { selectedHealthPermissions.current = []; }
          if (Array.isArray(m.permissions)) {
            const validPermissions = m.permissions.filter((permission) =>
              ['steps', 'distance', 'calories', 'heart_rate', 'hrv', 'spo2', 'blood_pressure_systolic', 'blood_pressure_diastolic', 'blood_glucose', 'respiratory_rate', 'temperature', 'weight', 'sleep'].includes(permission)
            );
            selectedHealthPermissions.current = validPermissions;
            await SecureStore.setItemAsync(
              memberStorageKey('health_permissions_selected', scope),
              JSON.stringify(validPermissions),
            ).catch(() => {});
          }
          const sensorKey = memberStorageKey('phone_pedometer_steps', `${scope}:${localDayKey()}`);
          live.current.sensorSteps = Number(await SecureStore.getItemAsync(sensorKey).catch(() => '0')) || 0;
        }
        // Sync telemetry in background without interrupting login flow with blocking permission prompts
        await sync({ prompt: false, force: false, permissions: selectedHealthPermissions.current, isInitialLogin: true });
        break;

      case 'LOGOUT':
        require('./modules/fitsure-bluetooth').clearBackgroundSession?.().catch(() => {});
        token.current = null;
        refreshTokenRef.current = null;
        await SecureStore.deleteItemAsync('auth_refresh').catch(() => {});
        activeMemberId.current = null;
        asked.current = false;
        selectedHealthPermissions.current = null;
        permissionGranted.current = null;
        healthStoreGranted.current = null;
        pedometerGranted.current = false;
        healthUpdates.current?.remove?.();
        healthUpdates.current = null;
        await SecureStore.deleteItemAsync('auth_token').catch(() => {});
        await SecureStore.deleteItemAsync('auth_member_id').catch(() => {});
        live.current.sub?.remove?.();
        live.current.sub = null;
        if (sensorSyncTimer.current) clearTimeout(sensorSyncTimer.current);
        sensorSyncTimer.current = null;
        live.current = { steps: 0, sensorSteps: 0, sleepMinutes: 0, sub: null };
        ble.disconnect().catch(() => {});
        break;

      case 'BLE_SCAN_START':
        try {
          pushBle('scanState', { scanning: true });
          await ble.startScan(
            (d) => pushBle('device', d),
            (e) => pushBle('error', { message: e?.message }),
            (g) => pushBle('diag', g),
          );
          setTimeout(() => { ble.stopScan(); pushBle('scanState', { scanning: false }); }, 15000);
        } catch (e) {
          pushBle('scanState', { scanning: false });
          pushBle('error', { message: e?.message || 'Bluetooth scan failed' });
        }
        break;

      case 'BLE_LIST_SAVED':
        pushBle('savedList', await ble.listSaved());
        break;

      case 'BLE_LIST_CONNECTED':
        pushBle('connectedList', await ble.listConnected());
        break;

      case 'BLE_SCAN_STOP':
        ble.stopScan();
        pushBle('scanState', { scanning: false });
        break;

      case 'BLE_CONNECT':
        connectWatch(m.deviceId, { name: m.name || '' });
        break;

      case 'BLE_RECONNECT_NOW':
        ble.retryReconnectNow?.().catch(() => {});
        break;

      case 'BLE_DISCONNECT':
        flushBleHr();
        await ble.disconnect();
        await SecureStore.deleteItemAsync(memberStorageKey('ble_watch_id', activeMemberId.current || 'unknown-member')).catch(() => {});
        await SecureStore.deleteItemAsync('ble_watch_id').catch(() => {});
        bleHr.current = { sum: 0, n: 0, since: 0, deviceId: null, hasUploadedFirst: false };
        bleMeta.current = { name: null, manufacturer: null };
        pushBle('state', { state: 'disconnected' });
        break;

      case 'REQUEST_HEALTH_PERMISSIONS':
        if (m.memberId) {
          activeMemberId.current = String(m.memberId);
          await SecureStore.setItemAsync('auth_member_id', activeMemberId.current).catch(() => {});
        }
        if (m.authToken && typeof m.authToken === 'string') {
          token.current = m.authToken;
          await SecureStore.setItemAsync('auth_token', m.authToken).catch(() => {});
        }
        if (Array.isArray(m.permissions)) {
          selectedHealthPermissions.current = m.permissions;
        }
        sync({ prompt: true, force: true, permissions: m.permissions });
        break;

      case 'REVOKE_HEALTH_ACCESS':
        if (m.memberId) activeMemberId.current = String(m.memberId);
        selectedHealthPermissions.current = [];
        permissionGranted.current = false;
        healthStoreGranted.current = false;
        pedometerGranted.current = false;
        healthUpdates.current?.remove?.();
        healthUpdates.current = null;
        live.current.sub?.remove?.();
        live.current.sub = null;
        if (sensorSyncTimer.current) clearTimeout(sensorSyncTimer.current);
        sensorSyncTimer.current = null;
        {
          const scope = activeMemberId.current || 'unknown-member';
          SecureStore.setItemAsync(memberStorageKey('health_permissions_selected', scope), '[]').catch(() => {});
          SecureStore.setItemAsync(memberStorageKey('health_asked', scope), '1').catch(() => {});
          SecureStore.setItemAsync(memberStorageKey('health_permission_granted', scope), 'false').catch(() => {});
          SecureStore.setItemAsync(memberStorageKey('health_store_granted', scope), 'false').catch(() => {});
          SecureStore.setItemAsync(memberStorageKey('pedometer_granted', scope), 'false').catch(() => {});
        }
        sync();
        break;

      // The app opens the phone's camera, gallery or file picker itself and hands the file back to the page.
      // (A web page's own file chooser is unreliable inside a phone app; this always works and asks for permission properly.)
      case 'PICK_MEDIA': {
        const reply = (payload) => web.current?.injectJavaScript(
          `(function(){try{window.dispatchEvent(new CustomEvent('nativeMedia',{detail:${JSON.stringify({ id: m.id, ...payload })}}));}catch(e){}})(); true;`,
        );
        try {
          if (m.kind === 'camera') {
            let perm = await ImagePicker.getCameraPermissionsAsync();
            if (!perm.granted && perm.canAskAgain) perm = await ImagePicker.requestCameraPermissionsAsync();
            if (!perm.granted) {
              reply({ status: 'denied', canAskAgain: perm.canAskAgain });
              if (!perm.canAskAgain) Linking.openSettings().catch(() => {});
              break;
            }
            const res = await ImagePicker.launchCameraAsync({
              mediaTypes: ['images'],
              quality: 0.92,
              exif: true,
              allowsEditing: false,
              base64: true,
              cameraType: ImagePicker.CameraType.back,
            });
            const asset = res.canceled ? null : res.assets?.[0];
            reply(asset?.base64 ? { status: 'ok', base64: asset.base64, mime: asset.mimeType || 'image/jpeg', name: 'photo.jpg' } : { status: 'canceled' });
          } else if (m.kind === 'gallery') {
            const res = await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              quality: 0.92,
              exif: true,
              base64: true,
            });
            const asset = res.canceled ? null : res.assets?.[0];
            reply(asset?.base64 ? { status: 'ok', base64: asset.base64, mime: asset.mimeType || 'image/jpeg', name: asset.fileName || 'photo.jpg' } : { status: 'canceled' });
          } else {
            // a photo or a PDF from the phone's files
            const res = await DocumentPicker.getDocumentAsync({ type: m.kind === 'file' ? '*/*' : ['application/pdf', 'image/*'], copyToCacheDirectory: true });
            const asset = res.canceled ? null : res.assets?.[0];
            if (!asset) { reply({ status: 'canceled' }); break; }
            const blob = await (await fetch(asset.uri)).blob();
            const base64 = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onerror = () => reject(new Error('Could not read the file'));
              reader.onloadend = () => resolve(String(reader.result).split(',')[1] || '');
              reader.readAsDataURL(blob);
            });
            reply({ status: 'ok', base64, mime: asset.mimeType || blob.type || 'application/pdf', name: asset.name || 'document' });
          }
        } catch (e) {
          reply({ status: 'error', message: e?.message || 'Could not open it' });
        }
        break;
      }

      // The meal scanner asks for the camera. Android shows its own permission box; if it was refused for good, open Settings.
      case 'REQUEST_CAMERA_PERMISSION': {
        let status = 'granted';
        try {
          if (Platform.OS === 'android') {
            const already = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA);
            if (!already) {
              status = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA, {
                title: 'Allow the camera',
                message: 'FitSure uses the camera to scan your meals and medicines.',
                buttonPositive: 'Allow',
                buttonNegative: 'Not now',
              });
              if (status === 'never_ask_again') Linking.openSettings().catch(() => {});
            }
          }
        } catch (e) {
          status = 'error';
        }
        web.current?.injectJavaScript(`(function(){try{window.dispatchEvent(new CustomEvent('nativeCameraPermission',{detail:{status:${JSON.stringify(String(status))}}}));}catch(e){}})(); true;`);
        break;
      }

      case 'SYNC_MOBILE_HEALTH':
      case 'PULL_DOWN_SYNC':
        sync({ force: true });
        break;

      case 'GET_STORED_AUTH':
        try {
          const storedToken = await SecureStore.getItemAsync('auth_token');
          const storedMember = await SecureStore.getItemAsync('auth_member_data');
          const storedRefresh = await SecureStore.getItemAsync('auth_refresh');
          if (storedRefresh) refreshTokenRef.current = storedRefresh;
          if (storedToken) {
            token.current = storedToken;
            const js = `(function() {
              try {
                if (window.onNativeAuthRestored) {
                  window.onNativeAuthRestored(${JSON.stringify({ token: storedToken, refreshToken: storedRefresh || null, member: storedMember ? JSON.parse(storedMember) : null })});
                }
              } catch(e) {}
            })(); true;`;
            web.current?.injectJavaScript(js);
          }
        } catch(e) {
          console.log('[App] GET_STORED_AUTH err:', e?.message);
        }
        break;

      case 'SAVE_AUTH_SESSION':
        if (m.token) {
          token.current = m.token;
          if (m.refreshToken) {
            refreshTokenRef.current = m.refreshToken;
            await SecureStore.setItemAsync('auth_refresh', m.refreshToken).catch(() => {});
          }
          await SecureStore.setItemAsync('auth_token', m.token).catch(() => {});
          if (m.member) {
            activeMemberId.current = String(m.member.id || m.memberId || 'unknown-member');
            await SecureStore.setItemAsync('auth_member_id', activeMemberId.current).catch(() => {});
            await SecureStore.setItemAsync('auth_member_data', JSON.stringify(m.member)).catch(() => {});
          }
          require('./modules/fitsure-bluetooth').syncBackgroundConfig({
            apiUrl: API_URL,
            token: m.token,
            refreshToken: m.refreshToken || refreshTokenRef.current,
            voiceEnabled: voiceSettingsRef.current.enabled,
            voiceLang: voiceSettingsRef.current.languageTag,
          }).catch(() => {});
        }
        break;

      case 'REQUEST_NATIVE_TELEMETRY':
        last.current ? push(last.current) : sync();
        break;

      // Opens Android Health Connect Permissions Screen directly (bypassing general App Info)
      case 'OPEN_HEALTH_SETUP':
        if (Platform.OS === 'android') {
          Linking.openURL('intent:#Intent;action=androidx.health.ACTION_HEALTH_CONNECT_SETTINGS;end')
            .catch(() => Linking.openURL('intent:#Intent;action=android.health.connect.action.HEALTH_CONNECT_SETTINGS;end'))
            .catch(() => Linking.openURL('market://details?id=com.google.android.apps.healthdata'))
            .catch(() => Linking.openSettings());
        } else {
          Linking.openSettings();
        }
        break;

      case 'WEB_CONSOLE_ERROR':
        console.error('[WebView JS Error]:', m.message, m.stack || '');
        break;

      case 'POP_NATIVE_NOTIFICATION':
      case 'TRIGGER_HEADS_UP_NOTIFICATION': {
        const p = m.payload || {};
        const d = p.data || {};
        const isCrit = p.priority === 'critical' || p.category === 'emergency_protocol';
        const isCourseNotice = ['course_completed', 'course_ending_tomorrow', 'insufficient_supply', 'updated_prescription_needed'].includes(d.metadata?.phase);
        const isRealDose = (p.category === 'medication_reminder' || p.category === 'chrono_regimen') &&
          (d.sourceType === 'care_task' || Boolean(d.doseId || d.metadata?.doseId)) &&
          d.metadata?.taskKind !== 'meal' &&
          !isCourseNotice;
        const doseId = isRealDose ? String(d.doseId || d.sourceRefId || d.metadata?.doseId || '') : '';
        const notifId = String((d.id && !String(d.id).startsWith('dose_')) ? d.id : '');
        const medName = String(d.metadata?.medication || p.title || 'FitSure');
        try {
          const histKey = memberStorageKey('native_pop_history', activeMemberId.current || 'unknown-member');
          const rawH = await SecureStore.getItemAsync(histKey).catch(() => null);
          const hist = rawH ? JSON.parse(rawH) : { ids: [], sem: {} };
          const ids = Array.isArray(hist?.ids) ? hist.ids : [];
          const sem = hist?.sem && typeof hist.sem === 'object' ? hist.sem : {};
          const nowMs = Date.now();
          if (notifId) hist.ids = [...ids.filter((x) => x !== notifId).slice(-99), notifId];
          const semKey = doseId ? `dose:${doseId}` : `cat:${p.category || ''}:${String(p.title || '').toLowerCase()}`;
          sem[semKey] = nowMs;
          await SecureStore.setItemAsync(histKey, JSON.stringify({ ids: hist.ids || ids, sem })).catch(() => {});
        } catch {}
        if (Platform.OS === 'android') {
          require('./modules/fitsure-bluetooth').showActionableNotification({
            title: String(p.title || 'FitSure Reminder'),
            body: String(p.body || ''),
            doseId,
            notifId,
            medName,
            isCritical: isCrit,
            spokenText: p.voiceText || '',
          }).catch(() => {
            popHeadsUpNotification({ ...p, data: { ...d, __fromWebBanner: true } });
          });
        } else {
          popHeadsUpNotification({ ...p, data: { ...d, __fromWebBanner: true } });
          if (p.voiceText) {
            setTimeout(() => {
              require('./modules/fitsure-bluetooth').speakText(p.voiceText, p.languageTag || voiceSettingsRef.current.languageTag || 'en-IN', p.rate || 0.92).catch(() => {});
            }, 320);
          }
        }
        break;
      }

      case 'SAVE_VOICE_SETTINGS':
        voiceSettingsRef.current = {
          enabled: m.enabled !== false,
          languageTag: m.languageTag || voiceSettingsRef.current.languageTag || 'en-IN',
        };
        SecureStore.setItemAsync('fitsure_voice_settings', JSON.stringify(voiceSettingsRef.current)).catch(() => {});
        require('./modules/fitsure-bluetooth').syncBackgroundConfig({
          apiUrl: API_URL,
          token: token.current,
          refreshToken: refreshTokenRef.current,
          voiceEnabled: voiceSettingsRef.current.enabled,
          voiceLang: voiceSettingsRef.current.languageTag,
        }).catch(() => {});
        break;

      case 'SCHEDULE_DOSE_ALARMS':
        if (Platform.OS === 'android' && Array.isArray(m.doses)) {
          require('./modules/fitsure-bluetooth').scheduleDoseAlarms(m.doses).catch(() => {});
        }
        break;

      case 'CANCEL_DOSE_ALARMS':
        if (Platform.OS === 'android' && m.doseId) {
          require('./modules/fitsure-bluetooth').cancelDoseAlarms(String(m.doseId)).catch(() => {});
        }
        break;

      case 'NATIVE_SCAN_FOOD': {
        const replyScan = (payload) => web.current?.injectJavaScript(
          `(function(){try{window.dispatchEvent(new CustomEvent('nativeScanResult',{detail:${JSON.stringify({ id: m.id, ...payload })}}));}catch(e){}})(); true;`,
        );
        try {
          const endpoint = String(m.endpoint || '/me/nutrition/scan/photo');
          const authTok = String(m.token || token.current || '');
          const uploadRes = await require('./modules/fitsure-bluetooth').uploadMultipart({
            url: `${API_URL}${endpoint}`,
            token: authTok,
            fieldName: 'image',
            filename: m.filename || 'meal.jpg',
            mime: m.mime || 'image/jpeg',
            base64Data: String(m.base64 || ''),
            hint: String(m.dishHint || ''),
          });
          let parsed = null;
          try { parsed = JSON.parse(uploadRes.body || '{}'); } catch {}
          if (uploadRes.status >= 200 && uploadRes.status < 300 && parsed) {
            replyScan({ status: uploadRes.status, data: parsed });
          } else {
            replyScan({
              status: uploadRes.status || 500,
              error: parsed?.error?.message || parsed?.message || 'Meal photo analysis failed.',
            });
          }
        } catch (err) {
          replyScan({ status: 0, error: err?.message || 'Could not upload meal photo.' });
        }
        break;
      }

      case 'SPEAK_TEXT':
        if (m.text) {
          require('./modules/fitsure-bluetooth').speakText(m.text, m.languageTag || voiceSettingsRef.current.languageTag || 'en-IN', m.rate || 0.92).catch(() => {});
        }
        break;

      case 'STOP_SPEAKING':
        require('./modules/fitsure-bluetooth').stopSpeaking().catch(() => {});
        break;

      case 'START_SPEECH_RECOGNITION': {
        const dispatchErr = (code) => web.current?.injectJavaScript(
          `(function(){try{window.dispatchEvent(new CustomEvent('nativeSpeechEvent',{detail:${JSON.stringify({ event: 'error', code })}}));}catch(e){}}()); true;`
        );
        if (Platform.OS === 'android') {
          try {
            const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
            if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
              dispatchErr('permission_denied');
              break;
            }
          } catch {
            dispatchErr('permission_denied');
            break;
          }
        }
        const status = await require('./modules/fitsure-bluetooth').startSpeechRecognition(
          m.languageTag || voiceSettingsRef.current.languageTag || 'en-IN'
        ).catch(() => 'failed');
        if (status && status !== 'started') {
          dispatchErr(status);
        }
        break;
      }

      case 'STOP_SPEAKING_AND_LISTEN':
        await require('./modules/fitsure-bluetooth').stopSpeaking().catch(() => {});
        if (Platform.OS === 'android') {
          const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO).catch(() => 'denied');
          if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
            web.current?.injectJavaScript(
              `(function(){try{window.dispatchEvent(new CustomEvent('nativeSpeechEvent',{detail:{event:'error',code:'permission_denied'}}));}catch(e){}}()); true;`
            );
            break;
          }
        }
        await require('./modules/fitsure-bluetooth').startSpeechRecognition(
          m.languageTag || voiceSettingsRef.current.languageTag || 'en-IN'
        ).catch(() => {});
        break;

      case 'STOP_SPEECH_RECOGNITION':
        require('./modules/fitsure-bluetooth').stopSpeechRecognition?.().catch(() => {});
        break;

      // The phone's own share sheet (WhatsApp, email, messages...) with a text the page prepared
      case 'SHARE_TEXT':
        if (m.message) Share.share({ message: String(m.message).slice(0, 5000), title: m.title || 'FitSure' }).catch(() => {});
        break;

      // Save a file the page made (a PDF) into the phone's Downloads folder and tell the page, then offer to open it
      case 'SAVE_FILE': {
        let result;
        try {
          const uri = await require('./modules/fitsure-bluetooth').saveToDownloads(String(m.filename || 'FitSure.pdf'), String(m.base64 || ''), String(m.mime || 'application/pdf'));
          result = { id: m.id, status: 'ok', name: m.filename };
          Linking.openURL(uri).catch(() => {});
        } catch (e) { result = { id: m.id, status: 'error', message: e?.message || 'Could not save the file' }; }
        web.current?.injectJavaScript(`(function(){try{window.dispatchEvent(new CustomEvent('nativeFileSaved',{detail:${JSON.stringify(result)}}));}catch(e){}}()); true;`);
        break;
      }

      case 'DOWNLOAD_PDF':
      case 'OPEN_URL':
        if (m.url) {
          Linking.openURL(m.url).catch((err) => {
            console.warn('[expo-mobile] Could not open PDF URL via Linking:', err);
          });
        }
        break;

      default:
        break;
    }
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* Dark status bar to match Fitsure dark obsidian theme (#050811) */}
      <StatusBar style="light" backgroundColor="#050811" />
      <View style={styles.flex}>
        <WebView
          key={`${webKey}-${urlIndex}`}
          ref={web}
          source={{ uri: activeWebUrl }}
          style={styles.web}
          renderError={() => <View style={styles.overlay} />}
          javaScriptEnabled
          domStorageEnabled
          originWhitelist={['*']}
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          geolocationEnabled
          mixedContentMode="always"
          allowFileAccess={true}
          allowFileAccessFromFileURLs={true}
          allowUniversalAccessFromFileURLs={true}
          cacheEnabled={false}
          cacheMode="LOAD_NO_CACHE"
          androidLayerType="hardware"
          scalesPageToFit={false}
          setSupportMultipleWindows={false}
          webviewDebuggingEnabled={true}
          // Injected BEFORE first render so the web app hides the fake phone frame immediately
          injectedJavaScriptBeforeContentLoaded={`
            window.__IS_NATIVE_APP__ = true;
            window.__SAFE_BOTTOM__ = ${Math.round(insets.bottom)};
            window.useRef = window.useRef || function(initial) { return { current: initial !== undefined ? initial : null }; };
            window.onerror = function(msg, url, lineNo, columnNo, error) {
              if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
                window.ReactNativeWebView.postMessage(JSON.stringify({
                  type: 'WEB_CONSOLE_ERROR',
                  message: String(msg) + ' at ' + String(url) + ':' + lineNo,
                  stack: error ? error.stack : ''
                }));
              }
              return false;
            };
            window.onunhandledrejection = function(event) {
              if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
                window.ReactNativeWebView.postMessage(JSON.stringify({
                  type: 'WEB_CONSOLE_ERROR',
                  message: 'Unhandled Promise Rejection: ' + (event.reason ? (event.reason.message || String(event.reason)) : 'unknown')
                }));
              }
            };
            true;
          `}
          onLoadStart={() => {
            loadFailedForAttempt.current = false;
            webReady.current = false;
            setLoading(true);
            setFailed(false);
          }}
          onLoad={() => {
            loadFailedForAttempt.current = false;
            webReady.current = true;
            setLoading(false);
            setFailed(false);
          }}
          onLoadEnd={() => {
            if (loadFailedForAttempt.current) return;
            webReady.current = true;
            setLoading(false);
            // Re-send last known telemetry so the web app has data immediately on reload
            if (last.current) push(last.current);
            // Restore persistent auth token directly into web app if present
            if (token.current) {
              SecureStore.getItemAsync('auth_member_data').then((savedMem) => {
                const js = `(function() {
                  try {
                    var tok = ${JSON.stringify(token.current)};
                    var mem = ${savedMem ? JSON.stringify(savedMem) : 'null'};
                    if (!localStorage.getItem('wellness_token') && tok) {
                      localStorage.setItem('wellness_token', tok);
                      if (mem) localStorage.setItem('wellness_member', typeof mem === 'string' ? mem : JSON.stringify(mem));
                      window.dispatchEvent(new CustomEvent('nativeAuthRestored', { detail: { token: tok, member: mem } }));
                    }
                  } catch(e) {}
                })(); true;`;
                web.current?.injectJavaScript(js);
              }).catch(() => {});
            }
          }}
          onError={(syntheticEvent) => {
            const { nativeEvent } = syntheticEvent;
            console.warn('[WebView onError]:', nativeEvent?.description, nativeEvent?.url);
            loadFailedForAttempt.current = true;
            handleUrlFailure();
          }}
          onHttpError={(syntheticEvent) => {
            const { nativeEvent } = syntheticEvent;
            console.warn('[WebView onHttpError]:', nativeEvent?.statusCode, nativeEvent?.url);
            const isMainFrame = nativeEvent?.isForMainFrame !== false;
            if (isMainFrame && nativeEvent?.statusCode >= 400) {
              loadFailedForAttempt.current = true;
              handleUrlFailure();
            }
          }}
          onMessage={onMessage}
          onConsoleMessage={(event) => {
            console.log('[WebView Console]:', event.nativeEvent.message);
          }}
          onShouldStartLoadWithRequest={(request) => {
            const url = request?.url || '';
            // Hand off phone dialer, SMS, email, and geo map links cleanly to Android/iOS OS handlers
            if (/^(tel|sms|smsto|mailto|geo|whatsapp):/i.test(url)) {
              Linking.openURL(url).catch((err) => {
                console.warn('[expo-mobile] Failed to open OS URI:', url, err);
              });
              return false;
            }
            // Intercept PDF downloads or summary-pdf endpoint and launch in system browser/viewer
            if (url.includes('/summary-pdf') || url.endsWith('.pdf')) {
              Linking.openURL(url).catch((err) => {
                console.warn('[expo-mobile] Failed to open PDF URL in system handler:', err);
              });
              return false; // Prevent webview from trying to navigate to PDF binary
            }
            return true;
          }}
          bounces={false}
          overScrollMode="never"
        />

        {loading && !failed && !String(activeWebUrl || '').startsWith('file://') && (
          <View style={styles.overlay}>
            <ActivityIndicator size="large" color="#84CC16" />
            <Text style={styles.overlayTitle}>Loading FitSure…</Text>
          </View>
        )}

        {failed && (
          <View style={styles.overlay}>
            <Text style={styles.overlayTitle}>Could not reach FitSure server</Text>
            <Text style={styles.overlaySub}>
              Start the FitSure backend (port 4000) or Vite dev server (port 5173) on your PC, then tap Retry.
            </Text>
            <TouchableOpacity style={styles.retryBtn} onPress={() => { setFailed(false); setUrlIndex(0); setWebKey((k) => k + 1); }}>
              <Text style={styles.retryBtnText}>Retry Connection</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, resetCount: 0 };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[FitSure ErrorBoundary]', error?.message || error, info?.componentStack || '');
  }

  render() {
    if (this.state.error) {
      return (
        <View style={styles.overlay}>
          <Text style={styles.overlayTitle}>FitSure encountered a screen error</Text>
          <Text style={styles.overlaySub}>{String(this.state.error?.message || this.state.error)}</Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => this.setState((s) => ({ error: null, resetCount: s.resetCount + 1 }))}
          >
            <Text style={styles.retryBtnText}>Reload FitSure</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return <Shell key={this.state.resetCount} />;
  }
}

// ─── App root ─────────────────────────────────────────────────────────────────
export default function App() {
  return (
    <SafeAreaProvider>
      <ErrorBoundary />
    </SafeAreaProvider>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#FFFFFF' },
  flex: { flex: 1 },
  web: { flex: 1, backgroundColor: '#FFFFFF' },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  overlayTitle: {
    color: '#0F172A',
    fontSize: 18,
    fontWeight: '700',
    marginTop: 16,
    textAlign: 'center',
  },
  overlaySub: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 6,
    textAlign: 'center',
  },
  retryBtn: {
    backgroundColor: '#06B6D4',
    borderRadius: 14,
    paddingHorizontal: 32,
    paddingVertical: 14,
    marginTop: 20,
    shadowColor: '#06B6D4',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  retryBtnText: {
    color: '#050811',
    fontWeight: '800',
    fontSize: 15,
  },
});
