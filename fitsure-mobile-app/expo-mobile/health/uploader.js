// health/uploader.js — uploads phone health and BLE wearable data to the backend
// Includes persistent offline queue (SecureStore) and automatic retry on transient failure.
import { NativeModules, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const QUEUE_KEY = 'health_offline_upload_queue_v1';
const MAX_QUEUED_SAMPLES = 500;
let memoryQueueFallback = [];

const extractHost = (val) => {
  if (!val || typeof val !== 'string') return null;
  const match = val.match(/^https?:\/\/([^:/]+)/) || val.match(/^([^:/]+)/);
  const host = match ? match[1] : null;
  return host && host !== 'localhost' && host !== '127.0.0.1' && host !== '0.0.0.0' ? host : null;
};

const getDevServerHost = () => {
  try {
    const fromPlatform = extractHost(Platform?.constants?.ServerHost) ||
                         extractHost(NativeModules?.PlatformConstants?.ServerHost);
    if (fromPlatform) return fromPlatform;

    const fromScript = extractHost(NativeModules?.SourceCode?.scriptURL);
    if (fromScript) return fromScript;

    const fromDev = extractHost(NativeModules?.DevSettings?.reloadWithLauncherUrl);
    if (fromDev) return fromDev;

    const expoConstants = NativeModules?.ExponentConstants;
    const manifest = expoConstants?.manifest || expoConstants?.manifest2;
    const fromManifest = extractHost(manifest?.debuggerHost || manifest?.extra?.expoClient?.hostUri || manifest?.extra?.expoGo?.debuggerHost);
    if (fromManifest) return fromManifest;

    return null;
  } catch {
    return null;
  }
};

let cachedWorkingBase = null;

async function call(apiBase, token, method, path, body, extraHeaders = {}) {
  const isAndroid = Platform.OS === 'android';
  const devHost = getDevServerHost();
  const validDevHost = devHost && devHost !== 'localhost' && devHost !== '127.0.0.1';

  const candidateSet = new Set();
  if (cachedWorkingBase) candidateSet.add(cachedWorkingBase);
  if (validDevHost) candidateSet.add(`http://${devHost}:4000`);

  const devMachineIp = process.env.EXPO_PUBLIC_DEV_MACHINE_IP;
  if (devMachineIp && devMachineIp !== 'localhost' && devMachineIp !== '127.0.0.1') {
    candidateSet.add(`http://${devMachineIp}:4000`);
  }

  if (isAndroid) candidateSet.add('http://127.0.0.1:4000');

  if (apiBase && typeof apiBase === 'string') {
    const clean = apiBase.trim().replace(/\/+$/, '');
    if (clean) candidateSet.add(clean);
  }

  if (isAndroid) candidateSet.add('http://10.0.2.2:4000');
  candidateSet.add('http://127.0.0.1:4000');
  candidateSet.add('http://localhost:4000');

  const candidates = Array.from(candidateSet);

  let lastErr = null;
  for (const base of candidates) {
    let timerId = null;
    try {
      const controller = new AbortController();
      timerId = setTimeout(() => controller.abort(), 4500);

      const res = await fetch(`${base}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...extraHeaders,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      if (timerId) clearTimeout(timerId);

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
      }

      cachedWorkingBase = base;
      return await res.json().catch(() => ({}));
    } catch (err) {
      if (timerId) clearTimeout(timerId);
      lastErr = err;
      if (cachedWorkingBase === base) cachedWorkingBase = null;
      if (err.message && err.message.includes('→')) throw err;
    }
  }
  throw lastErr || new Error('Network request failed');
}

function uuidv4() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function readQueue() {
  try {
    const raw = await SecureStore.getItemAsync(QUEUE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch { /* fall back to memory */ }
  return [...memoryQueueFallback];
}

async function writeQueue(items) {
  const capped = items.slice(-MAX_QUEUED_SAMPLES);
  memoryQueueFallback = capped;
  try {
    await SecureStore.setItemAsync(QUEUE_KEY, JSON.stringify(capped));
  } catch { /* keep memory fallback */ }
}

export async function enqueueOfflineSamples(samples = []) {
  if (!Array.isArray(samples) || samples.length === 0) return 0;
  const current = await readQueue();
  const seen = new Set(current.map((s) => `${s.provider}:${s.externalId}`));
  for (const s of samples) {
    const key = `${s.provider}:${s.externalId}`;
    if (!seen.has(key)) {
      seen.add(key);
      current.push(s);
    }
  }
  await writeQueue(current);
  return current.length;
}

export async function getOfflineQueueSize() {
  const q = await readQueue();
  return q.length;
}

export async function refreshAuth({ apiBase, refreshToken }) {
  if (!refreshToken) return null;
  try {
    const data = await call(apiBase, '', 'POST', '/auth/refresh', { refreshToken });
    return data?.accessToken ? { accessToken: data.accessToken, refreshToken: data.refreshToken || refreshToken } : null;
  } catch (err) {
    console.log('[Uploader] token refresh failed:', err?.message);
    return null;
  }
}

export async function uploadHealth({ apiBase, token, samples, permissions }) {
  if (!token) {
    if (Array.isArray(samples) && samples.length > 0) {
      await enqueueOfflineSamples(samples);
    }
    return { skipped: 'NO_TOKEN' };
  }

  // Combine previously queued offline samples with any new samples
  const queued = await readQueue();
  const combinedMap = new Map();
  for (const s of [...queued, ...(Array.isArray(samples) ? samples : [])]) {
    if (s && s.provider && s.externalId) {
      combinedMap.set(`${s.provider}:${s.externalId}`, s);
    }
  }
  const allSamples = Array.from(combinedMap.values());

  if (allSamples.length === 0) {
    return { skipped: 'NO_SAMPLES' };
  }

  const groups = new Map();
  for (const sample of allSamples) {
    const group = groups.get(sample.provider) || [];
    group.push(sample);
    groups.set(sample.provider, group);
  }

  const BATCH = 200;
  let uploaded = 0;
  let accepted = 0;
  const activeProviders = [];
  const remainingFailed = [];

  for (const [provider, providerSamples] of groups) {
    const sampleMetrics = [...new Set(providerSamples.map((sample) => sample.metric))];
    const providerPermissions = provider === 'phone_pedometer'
      ? ['steps']
      : (Array.isArray(permissions) && permissions.length > 0 ? permissions : sampleMetrics);

    try {
      // Only register phone SDK connection for non-BLE phone sources so ble_watch preserves connection_type='ble'
      if (provider !== 'ble_watch') {
        await call(apiBase, token, 'PUT', '/me/phone-health/connection', {
          provider,
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
          deviceId: provider === 'phone_pedometer' ? 'phone-motion-sensor' : undefined,
          status: 'connected',
          permissions: providerPermissions,
        });
      }

      for (let i = 0; i < providerSamples.length; i += BATCH) {
        const chunk = providerSamples.slice(i, i + BATCH);
        const idempotencyKey = uuidv4();
        const result = await call(
          apiBase,
          token,
          'POST',
          '/me/phone-health/sync',
          { samples: chunk },
          { 'Idempotency-Key': idempotencyKey },
        );
        uploaded += chunk.length;
        accepted += Number(result?.accepted ?? 0);
        console.log(`[Uploader] Synced ${uploaded}/${allSamples.length} samples (${provider})`);
      }

      activeProviders.push(provider);
    } catch (err) {
      // Auth/401 must bubble up so uploadWithRefresh can refresh JWT and retry immediately
      if (String(err?.message || '').includes('→ 401')) {
        await writeQueue([...remainingFailed, ...providerSamples]);
        throw err;
      }
      // Network or 5xx: preserve unsent samples in offline queue
      if (!String(err?.message || '').includes('→ 4')) {
        remainingFailed.push(...providerSamples);
        console.log(`[Uploader] Deferred ${providerSamples.length} ${provider} samples to offline queue:`, err?.message);
      } else {
        console.log(`[Uploader] Validation/client error for ${provider}:`, err?.message);
        throw err;
      }
    }
  }

  await writeQueue(remainingFailed);

  if (remainingFailed.length > 0 && uploaded === 0) {
    throw new Error('Offline: samples queued for retry');
  }

  return { uploaded, accepted, queued: remainingFailed.length, platform: Platform.OS, sources: activeProviders };
}
