// Comprehensive API Client for Wellness & MediBot Health Platform
// Connects seamlessly to backend at http://localhost:4000 (via Vite proxy or direct URL)
import { toNative } from '../native/nativeBridge';

export function mealFallbackImage(meal = {}) {
  const t = `${meal.title || ''} ${meal.mealType || ''}`.toLowerCase();
  if (/khichdi|dal|rice|lunch|thali/.test(t)) return './images/diets/dash-balanced-thali.jpg';
  if (/soup|salad|dinner|roti|paneer/.test(t)) return './images/diets/clean-salad-soup-dinner.jpg';
  if (/smoothie|shake|oat|banana|nut|almond|snack/.test(t)) return './images/diets/weight-gain-smoothie-nuts.jpg';
  if (/tea|coffee|water|infusion|kadha/.test(t)) return './images/diets/cough-cold-warm-infusion.jpg';
  return './images/diets/diabetic-chilla-plate.jpg';
}

export function resolveMediaUrl(url) {
  if (!url || typeof url !== 'string') return null;
  if (/^(https?:|data:|blob:|file:)/i.test(url)) return url;
  // Diet photos ship inside the app; never fetch them from a server that may not host them.
  if (url.startsWith('/images/')) return `.${url}`;
  if (url.startsWith('/')) {
    return BASE_URL ? `${BASE_URL}${url}` : url;
  }
  return url;
}

const BASE_URL = (typeof window !== 'undefined' && window.location?.protocol === 'file:')
  ? 'https://health-app-4qiu.onrender.com'
  : (import.meta.env?.VITE_API_URL || ''); // Relative path uses Vite proxy to localhost:4000

let nativeScanCounter = 0;
function nativeUploadOnce(endpoint, dataUrl, mime, filename, dishHint = '') {
  return new Promise((resolve, reject) => {
    nativeScanCounter += 1;
    const id = nativeScanCounter;
    const timer = setTimeout(() => {
      window.removeEventListener('nativeScanResult', onResult);
      reject(new Error('Meal photo upload timed out. Please try again.'));
    }, 78_000);
    const onResult = (ev) => {
      const d = ev?.detail;
      if (!d || d.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener('nativeScanResult', onResult);
      if (d.status >= 200 && d.status < 300 && d.data) resolve(d.data);
      else reject(new Error(d.error || 'Could not analyze the meal photo right now.'));
    };
    window.addEventListener('nativeScanResult', onResult);
    toNative('NATIVE_SCAN_FOOD', {
      id,
      endpoint,
      token: getAuthToken(),
      base64: dataUrl,
      mime: mime || 'image/jpeg',
      filename: filename || 'meal.jpg',
      dishHint,
    });
  });
}

function nativeUploadScan(endpoint, blob, dishHint = '') {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the photo for upload.'));
    reader.onloadend = async () => {
      const dataUrl = String(reader.result || '');
      const mime = blob?.type || 'image/jpeg';
      const filename = blob?.name || 'meal.jpg';
      try {
        resolve(await nativeUploadOnce(endpoint, dataUrl, mime, filename, dishHint));
      } catch (err) {
        if (/reset|pipe|socket|eof|network|connect/i.test(String(err?.message || ''))) {
          try {
            await new Promise((r) => setTimeout(r, 350));
            resolve(await nativeUploadOnce(endpoint, dataUrl, mime, filename, dishHint));
            return;
          } catch (retryErr) {
            reject(retryErr);
            return;
          }
        }
        reject(err);
      }
    };
    reader.readAsDataURL(blob);
  });
}

function getAuthToken() {
  return localStorage.getItem('wellness_token') || '';
}

const memSwrCache = new Map();
const inFlightGets = new Map();
const SWR_STORAGE_PREFIX = 'fitsure_swr_v1:';

const swrScope = () => {
  const t = getAuthToken();
  return t ? t.slice(-16) : 'anon';
};

const isCacheableGetEndpoint = (endpoint = '') => {
  if (!endpoint || endpoint.startsWith('/notifications/stream') || endpoint.includes('/file') || endpoint.includes('/verify-email')) {
    return false;
  }
  return endpoint.startsWith('/me/') || endpoint === '/me/records' || endpoint.startsWith('/notifications') || endpoint.startsWith('/medibot/patients/me') || endpoint.startsWith('/medibot/documents');
};

function readSwr(endpoint) {
  const fullKey = `${swrScope()}:${endpoint}`;
  const mem = memSwrCache.get(fullKey);
  if (mem !== undefined) return mem;
  try {
    const raw = sessionStorage.getItem(`${SWR_STORAGE_PREFIX}${fullKey}`);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    memSwrCache.set(fullKey, parsed);
    return parsed;
  } catch {
    return undefined;
  }
}

function writeSwr(endpoint, value) {
  const fullKey = `${swrScope()}:${endpoint}`;
  memSwrCache.set(fullKey, value);
  try {
    sessionStorage.setItem(`${SWR_STORAGE_PREFIX}${fullKey}`, JSON.stringify(value));
  } catch {
    // Ignore sessionStorage quota overflow cleanly
  }
}

export function clearSwrByPrefixes(prefixes = []) {
  const scopePrefix = `${swrScope()}:`;
  for (const key of memSwrCache.keys()) {
    if (!prefixes.length || prefixes.some((p) => key.startsWith(`${scopePrefix}${p}`))) {
      memSwrCache.delete(key);
    }
  }
  try {
    const remove = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(SWR_STORAGE_PREFIX)) {
        const rest = k.slice(SWR_STORAGE_PREFIX.length);
        if (!prefixes.length || prefixes.some((p) => rest.startsWith(`${scopePrefix}${p}`))) {
          remove.push(k);
        }
      }
    }
    for (const k of remove) sessionStorage.removeItem(k);
  } catch {}
}

function invalidateSwrForMutation(endpoint = '') {
  if (endpoint.startsWith('/notifications')) {
    clearSwrByPrefixes(['/notifications']);
    return;
  }
  if (endpoint.startsWith('/me/vitals')) {
    clearSwrByPrefixes(['/me/vitals', '/me/today', '/me/identity', '/me/nutrition']);
    return;
  }
  if (endpoint.startsWith('/me/nutrition')) {
    clearSwrByPrefixes(['/me/nutrition', '/me/today', '/me/vitals', '/me/care']);
    return;
  }
  if (endpoint.startsWith('/me/care')) {
    clearSwrByPrefixes(['/me/care', '/me/today', '/me/identity', '/me/records', '/notifications']);
    return;
  }
  if (endpoint.startsWith('/me/records') || endpoint.startsWith('/medibot/')) {
    clearSwrByPrefixes(['/me/records', '/me/care', '/me/today', '/me/identity', '/medibot/']);
    return;
  }
  if (endpoint.startsWith('/me/guardians') || endpoint.startsWith('/me/emergency')) {
    clearSwrByPrefixes([]);
    return;
  }
  clearSwrByPrefixes(['/me/', '/notifications']);
}

export function getCachedEndpoint(endpoint) {
  return isCacheableGetEndpoint(endpoint) ? readSwr(endpoint) : undefined;
}

export async function prefetchEndpoints(endpoints = []) {
  if (!getAuthToken()) return;
  for (const ep of endpoints) {
    if (readSwr(ep) !== undefined) continue;
    await request(ep).catch(() => null);
  }
}

// Access tokens last one hour. A 30-day refresh token quietly gets a new one, so people stay signed in
// and the phone keeps syncing health data. Many requests can fail at once: they share one refresh.
let refreshing = null;

function refreshSession() {
  const refreshToken = localStorage.getItem('wellness_refresh');
  if (!refreshToken) return Promise.resolve(null);
  if (!refreshing) {
    refreshing = fetch(`${BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ refreshToken }),
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        if (!data?.accessToken) return null;
        localStorage.setItem('wellness_token', data.accessToken);
        if (data.refreshToken) localStorage.setItem('wellness_refresh', data.refreshToken);
        try {
          window.dispatchEvent(new CustomEvent('auth:refreshed', { detail: { token: data.accessToken } }));
          // the phone's own uploader needs the new login too
          toNative('SAVE_AUTH_SESSION', { token: data.accessToken, refreshToken: data.refreshToken || refreshToken });
        } catch {}
        return data.accessToken;
      })
      .catch(() => null)
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

async function request(endpoint, options = {}, retried = false) {
  const token = getAuthToken();
  const method = String(options.method || 'GET').toUpperCase();
  const isCoalesceableGet = method === 'GET' && !retried && isCacheableGetEndpoint(endpoint);
  const flightKey = isCoalesceableGet ? `${token.slice(-16)}:${endpoint}` : null;
  if (flightKey && inFlightGets.has(flightKey)) {
    return inFlightGets.get(flightKey);
  }

  const runFetch = async () => {
    const headers = {
      'Accept': 'application/json',
      ...(options.headers || {}),
    };

    if (token && !headers['Authorization']) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    let body = options.body;
    if (body !== undefined && body !== null && !(body instanceof FormData) && typeof body !== 'string') {
      body = JSON.stringify(body);
    }

    if (body && !(body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    let response;
    try {
      response = await fetch(`${BASE_URL}${endpoint}`, {
        ...options,
        headers,
        ...(body !== undefined ? { body } : {}),
      });
    } catch (networkErr) {
      if (!retried) {
        await new Promise((r) => setTimeout(r, 550));
        return request(endpoint, options, true);
      }
      const err = new Error('Could not reach the FitSure server. Check your connection and try again.');
      err.isNetworkError = true;
      err.cause = networkErr;
      throw err;
    }

    const contentType = response.headers.get('content-type') || '';
    let data = null;
    if (contentType.includes('application/json')) {
      data = await response.json();
    } else {
      data = await response.text();
    }
    if (response.status === 401 && !retried && !endpoint.startsWith('/auth/') && !endpoint.startsWith('/phone/')) {
      const fresh = await refreshSession();
      if (fresh) {
        const retryHeaders = { ...(options.headers || {}) };
        delete retryHeaders.Authorization;
        return request(endpoint, { ...options, headers: retryHeaders }, true);
      }
    }

    if (!response.ok) {
      const errorMsg = data?.error?.message || data?.message || `HTTP error ${response.status}`;
      const lowerMsg = String(errorMsg).toLowerCase();
      const isInactiveOrDeleted = response.status === 401 ||
        (response.status === 403 && (lowerMsg.includes('deleted') || lowerMsg.includes('inactive') || data?.error?.code === 'member_inactive')) ||
        (response.status === 404 && lowerMsg.includes('user not found'));

      // Auto-clean zombie session if user was deleted or token expired
      if (isInactiveOrDeleted && !endpoint.startsWith('/phone/')) {
        try {
          localStorage.removeItem('wellness_token');
          localStorage.removeItem('wellness_refresh');
          localStorage.removeItem('wellness_member');
          clearSwrByPrefixes([]);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('auth:expired', { detail: { message: errorMsg } }));
          }
        } catch {}
      }

      const err = new Error(errorMsg);
      err.status = response.status;
      err.details = data?.error?.details || data;
      throw err;
    }

    if (method === 'GET' && isCacheableGetEndpoint(endpoint) && data && typeof data === 'object') {
      writeSwr(endpoint, data);
    }

    // A saved change anywhere (dose taken, reading logged, meal added...) tells the active screen to reload.
    if (method !== 'GET' && typeof window !== 'undefined') {
      invalidateSwrForMutation(endpoint);
      if (endpoint.startsWith('/me') || endpoint.startsWith('/medibot')) {
        window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { endpoint, method } }));
      }
    }

    return data;
  };

  if (!flightKey) return runFetch();
  const promise = runFetch().finally(() => {
    inFlightGets.delete(flightKey);
  });
  inFlightGets.set(flightKey, promise);
  return promise;
}

export const DATA_CHANGED_EVENT = 'fitsure:data-changed';

/** Today's date as YYYY-MM-DD on the phone's own clock (not UTC, which is a day off for part of every night). */
export function localDateKey(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const api = {
  // ── Generic HTTP Methods ──
  post: (endpoint, body, options = {}) =>
    request(endpoint, {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      ...options,
    }),

  get: (endpoint, options = {}) =>
    request(endpoint, {
      method: 'GET',
      ...options,
    }),

  // ── Authentication Endpoints ──
  signup: (payload) =>
    request('/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  recordConsent: (payload) =>
    request('/me/consents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePhoneHealthConnection: (payload) =>
    request('/me/phone-health/connection', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  login: (email, password) =>
    request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  verifyEmail: (token) =>
    request('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  resendVerification: (email) =>
    request('/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  sendMyVerificationCode: () =>
    request('/auth/me/verify-email/send', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  forgotPassword: (email) =>
    request('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  verifyResetCode: (email, code) =>
    request('/auth/verify-reset-code', {
      method: 'POST',
      body: JSON.stringify({ email, code }),
    }),

  resetPassword: (resetToken, newPassword) =>
    request('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ resetToken, newPassword }),
    }),

  getOAuthUrl: (provider) =>
    request(`/auth/oauth/${provider}/url`),

  loginWithGoogle: (idToken) =>
    request('/auth/oauth/google', {
      method: 'POST',
      body: JSON.stringify({ idToken, acceptTerms: true }),
    }),

  loginWithFacebook: (accessToken) =>
    request('/auth/oauth/facebook', {
      method: 'POST',
      body: JSON.stringify({ accessToken, acceptTerms: true }),
    }),

  uploadHealthSamples: (samples) =>
    request('/me/phone-health/sync', {
      method: 'POST',
      body: JSON.stringify(Array.isArray(samples) ? { samples } : samples),
    }),

  // ── 1. Phone Authentication ──
  sendOtp: (phone, channel = 'sms') => 
    request('/phone/send-otp', {
      method: 'POST',
      body: JSON.stringify({ phone, channel }),
    }),

  verifyOtp: (phone, code, profile = {}) =>
    request('/phone/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ phone, code, ...profile }),
    }),

  // ── 2. Member Profile & Health ──
  getProfile: () => request('/me/profile'),

  updateProfile: (data) =>
    request('/me/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  updateMemberProfile: (data) =>
    request('/me/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  getDailySummary: () => request('/me/daily-summary'),

  getProfileHistory: () => request('/me/profile/history'),

  getWeightProgress: () => request('/me/profile/weight-progress'),

  recordMemberConsent: (type = 'health_data', granted = true, version = '1.0') =>
    request('/me/consents', {
      method: 'POST',
      body: JSON.stringify({ type, granted, version }),
    }),
  getMemberConsent: (type = 'health_data') => request(`/me/consents/${type}`),

  getPhoneHealthConnection: () => request('/me/phone-health/connection'),

  updatePhoneHealthConnection: (data = {}) => {
    const isIOS = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent || '');
    return request('/me/phone-health/connection', {
      method: 'PUT',
      body: JSON.stringify({
        provider: isIOS ? 'apple_health' : 'health_connect',
        platform: isIOS ? 'ios' : 'android',
        permissions: ['steps', 'heart_rate', 'sleep', 'hydration', 'blood_glucose', 'blood_pressure_systolic', 'spo2', 'temperature', 'weight'],
        status: 'connected',
        ...data,
      }),
    });
  },

  syncPhoneHealth: (samples) =>
    request('/me/phone-health/sync', {
      method: 'POST',
      body: JSON.stringify(Array.isArray(samples) ? { samples } : samples),
    }),
  logManualHealthSamples: (samples) =>
    request('/me/health/manual', {
      method: 'POST',
      body: JSON.stringify({ samples }),
    }),

  deleteAccount: () => request('/me', { method: 'DELETE' }),

  // ── OpenWearables Provider Integration ──
  getWearableProviders: () => request('/wearables/providers'),
  getWearableConnections: () => request('/wearables/connections'),
  createWearableConnectSession: (brand, redirectUrl) =>
    request('/wearables/connect-session', {
      method: 'POST',
      body: JSON.stringify({ brand, redirectUrl }),
    }),
  connectWearableProvider: (provider, options = {}) =>
    request(`/wearables/connections/${encodeURIComponent(provider)}/connect`, {
      method: 'POST',
      body: JSON.stringify(options),
    }),
  syncWearableProvider: (provider, options = {}) =>
    request(`/wearables/connections/${encodeURIComponent(provider)}/sync`, {
      method: 'POST',
      body: JSON.stringify(options),
    }),
  disconnectWearableProvider: (provider) =>
    request(`/wearables/connections/${encodeURIComponent(provider)}`, {
      method: 'DELETE',
    }),
  disconnectAllWearableProviders: () =>
    request('/wearables/connections', {
      method: 'DELETE',
    }),
  getWearableDevices: () => request('/wearables/devices'),
  createWearableSdkSession: () => request('/wearables/sdk-session', { method: 'POST' }),
  syncWearableSdkData: () => request('/wearables/sdk-sync', { method: 'POST' }),
  disconnectWearableSdkProvider: (provider) =>
    request(`/wearables/sdk-connection/${encodeURIComponent(provider)}`, { method: 'DELETE' }),
  getWearableSyncRuns: () => request('/wearables/sync/runs'),
  getWearableSyncRecent: (limit = 50) => request(`/wearables/sync/recent?limit=${limit}`),
  getWearableTimeseries: (params = {}) => request(`/wearables/timeseries?${new URLSearchParams(params).toString()}`),
  getWearableWorkouts: (params = {}) => request(`/wearables/workouts?${new URLSearchParams(params).toString()}`),
  getWearableSleep: (params = {}) => request(`/wearables/sleep?${new URLSearchParams(params).toString()}`),
  getWearableHealthScores: (params = {}) => request(`/wearables/health-scores?${new URLSearchParams(params).toString()}`),
  getWearableWomensHealth: (params = {}) => request(`/wearables/womens-health?${new URLSearchParams(params).toString()}`),
  importAppleXml: async (file, onProgress) => {
    const token = getAuthToken();
    const filename = file?.name || 'export.xml';
    const headers = {
      'Content-Type': 'application/octet-stream',
      'X-Filename': filename,
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    if (typeof XMLHttpRequest !== 'undefined' && typeof onProgress === 'function') {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${BASE_URL}/wearables/import/apple/xml?filename=${encodeURIComponent(filename)}`);
        Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));

        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            const percent = Math.round((evt.loaded / evt.total) * 100);
            onProgress(percent, evt.loaded, evt.total);
          }
        };

        xhr.onload = () => {
          try {
            const json = JSON.parse(xhr.responseText);
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve(json);
            } else {
              reject(new Error(json?.error?.message || json?.message || `Upload failed with status ${xhr.status}`));
            }
          } catch {
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve({ status: 'completed' });
            } else {
              reject(new Error(`Upload failed with status ${xhr.status}`));
            }
          }
        };

        xhr.onerror = () => reject(new Error('Network error during Apple Health XML upload'));
        xhr.send(file);
      });
    }

    const response = await fetch(`${BASE_URL}/wearables/import/apple/xml?filename=${encodeURIComponent(filename)}`, {
      method: 'POST',
      headers,
      body: file,
    });

    if (!response.ok) {
      const errText = await response.text();
      let errJson;
      try { errJson = JSON.parse(errText); } catch { errJson = { message: errText }; }
      throw new Error(errJson?.error?.message || errJson?.message || `HTTP error ${response.status}`);
    }

    return response.json();
  },

  // ── 3. Clinical Consents ──
  setGlobalConsent: (scope = 'global', granted = true, version = '1.0') =>
    request('/medibot/consents', {
      method: 'POST',
      body: JSON.stringify({ scope, granted, version }),
    }),

  setScopedConsent: (scope, granted = true) =>
    request(`/medibot/consents/${scope}`, {
      method: 'POST',
      body: JSON.stringify({ granted }),
    }),

  getScopedConsent: (scope) => request(`/medibot/consents/${scope}`),

  getScopedConsents: async () => {
    try {
      const [ai, doc, health] = await Promise.all([
        request('/medibot/consents/ai_processing').catch(() => ({ consent: { granted: true } })),
        request('/medibot/consents/document_upload').catch(() => ({ consent: { granted: true } })),
        request('/me/consents/health_data').catch(() => ({ consent: { granted: false } })),
      ]);
      return {
        consents: {
          ai_processing: ai?.consent?.granted ?? true,
          document_upload: doc?.consent?.granted ?? true,
          health_data: health?.consent?.granted ?? false,
          global: true,
          data_access: true,
        },
      };
    } catch {
      return {
        consents: {
          ai_processing: true,
          document_upload: true,
          health_data: false,
          global: true,
          data_access: true,
        },
      };
    }
  },

  // ── 4. Clinical Documents & OCR Vault ──
  // docType is optional: left out, the server decides from what it reads in the file
  uploadDocument: (file, docType = null, { background = false } = {}) => {
    const formData = new FormData();
    formData.append('file', file);
    if (docType) formData.append('docType', docType);
    if (background) formData.append('background', 'true');
    return request(background ? '/medibot/documents?background=1' : '/medibot/documents', {
      method: 'POST',
      body: formData,
    });
  },

  listDocuments: () => request('/medibot/documents'),

  getDocument: (id) => request(`/medibot/documents/${id}`),

  commitDocumentFields: (id, fieldIds = []) =>
    request(`/medibot/documents/${id}/commit`, {
      method: 'POST',
      body: JSON.stringify({ fieldIds }),
    }),

  // ── 5. Clinical Encounters ──
  createEncounter: ({ intent = 'symptom', riskLevel = 'low', chiefComplaint, symptoms = [] }) =>
    request('/medibot/encounters', {
      method: 'POST',
      body: JSON.stringify({ intent, riskLevel, chiefComplaint, symptoms }),
    }),

  listEncounters: () => request('/medibot/encounters'),

  getEncounter: (id) => request(`/medibot/encounters/${id}`),

  postEncounterMessage: (id, role = 'patient', content, meta = {}) =>
    request(`/medibot/encounters/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ role, content, meta }),
    }),

  updateEncounterStatus: (id, data) =>
    request(`/medibot/encounters/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  getSymptomState: (id) => request(`/medibot/encounters/${id}/symptom-state`),

  updateSymptomState: (id, data) =>
    request(`/medibot/encounters/${id}/symptom-state`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  // ── 6. MediBot AI Clinical Services ──
  // share any file in the chat (photo, PDF, text...): the assistant reads it with the question
  chatAttachment: (file, message = '', encounterId = null) => {
    const fd = new FormData();
    fd.append('file', file);
    if (message) fd.append('message', message);
    if (encounterId) fd.append('encounterId', encounterId);
    return request('/medibot/chat/attachment', { method: 'POST', body: fd });
  },

  chatTriage: (message, encounterId = null, model = 'gemini', extra = {}) =>
    request('/medibot/chat', {
      method: 'POST',
      body: JSON.stringify({ message, ...(encounterId ? { encounterId } : {}), model, ...extra }),
    }),

  chatTriageStream: async ({ message, encounterId = null, model = 'gemini', language = null, voiceMode = false, signal = undefined, onProgress, onComplete, onError }) => {
    const token = getAuthToken();
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'text/event-stream',
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    try {
      const response = await fetch(`${BASE_URL}/medibot/chat`, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({
          message,
          encounterId,
          model,
          ...(language ? { language } : {}),
          ...(voiceMode ? { voiceMode: true } : {}),
          stream: true,
        }),
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`HTTP ${response.status}: ${errText}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop(); // keep last incomplete line in buffer

        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith('data:')) {
            try {
              const payload = JSON.parse(trimmed.slice(5).trim());
              if (payload.event === 'progress' && onProgress) {
                onProgress(payload.message);
              } else if (payload.event === 'complete' && onComplete) {
                onComplete(payload.data);
              } else if (payload.event === 'error' && onError) {
                onError(new Error(payload.message));
              }
            } catch {}
          }
        }
      }
    } catch (err) {
      if (onError) onError(err);
      else throw err;
    }
  },

  submitChatFeedback: ({ messageId, encounterId = null, rating, feedbackText = null, tags = [] }) => {
    const normalizedRating = (rating === 1 || rating === 'thumbs_up' || rating === 'up') ? 'thumbs_up' : 'thumbs_down';
    return request('/medibot/chat/feedback', {
      method: 'POST',
      body: JSON.stringify({ messageId, encounterId, rating: normalizedRating, feedbackText, tags }),
    });
  },

  summarizeChat: (encounterId) =>
    request('/medibot/chat/summarize', {
      method: 'POST',
      body: JSON.stringify({ encounterId }),
    }),

  ragQuery: (query, limit = 5) =>
    request('/medibot/rag', {
      method: 'POST',
      body: JSON.stringify({ query, limit }),
    }),

  validateDrugRules: (medication, patientAllergies = [], existingConditions = []) =>
    request('/medibot/rules/validate', {
      method: 'POST',
      body: JSON.stringify({
        medication,
        drug: medication,
        patientAllergies,
        existingConditions,
      }),
    }),

  getMediBotStatus: () => request('/medibot/status'),

  // ── 7. Patient 360 & Longitudinal Records ──
  getPatientChart: (patientId) => request(`/medibot/patients/${patientId}`),

  updatePatientProfile: (patientId, data) =>
    request(`/medibot/patients/${patientId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  getAllergies: (patientId) => request(`/medibot/patients/${patientId}/allergies`),

  recordAllergy: (patientId, data) =>
    request(`/medibot/patients/${patientId}/allergies`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getConditions: (patientId) => request(`/medibot/patients/${patientId}/conditions`),

  recordCondition: (patientId, data) =>
    request(`/medibot/patients/${patientId}/conditions`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getClinicalContext: (patientId) => request(`/medibot/patients/${patientId}/context`),

  getLabs: (patientId) => request(`/medibot/patients/${patientId}/labs`),

  recordLab: (patientId, data) =>
    request(`/medibot/patients/${patientId}/labs`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getMedications: (patientId) => request(`/medibot/patients/${patientId}/medications`),

  recordMedication: (patientId, data) =>
    request(`/medibot/patients/${patientId}/medications`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getTimeline: (patientId) => request(`/medibot/patients/${patientId}/timeline`),

  getProactiveInsights: (patientId = 'me') => request(`/medibot/patients/${patientId}/proactive-insights`),

  // Health Summary PDF Generation & Download
  getHealthSummaryPdfUrl: (patientId = 'me') => {
    const safePid = (!patientId || patientId === 'undefined' || patientId === 'null') ? 'me' : patientId;
    const token = getAuthToken();
    const origin = (typeof window !== 'undefined' && window.location?.origin) ? window.location.origin : '';
    const prefix = BASE_URL || origin;
    return `${prefix}/medibot/patients/${safePid}/summary-pdf${token ? `?token=${encodeURIComponent(token)}` : ''}`;
  },

  downloadHealthSummaryPdf: async (patientId = 'me') => {
    const safePid = (!patientId || patientId === 'undefined' || patientId === 'null') ? 'me' : patientId;
    const token = getAuthToken();
    const origin = (typeof window !== 'undefined' && window.location?.origin) ? window.location.origin : '';
    const directUrl = `${origin}${BASE_URL}/medibot/patients/${safePid}/summary-pdf${token ? `?token=${encodeURIComponent(token)}` : ''}`;
    
    // Safety abort timeout of 20 seconds so download state never hangs indefinitely
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);

    // If running inside React Native WebView (Expo app), notify native shell to invoke Linking.openURL
    if (typeof window !== 'undefined' && (window.ReactNativeWebView || window.__IS_NATIVE_APP__)) {
      toNative('DOWNLOAD_PDF', { url: directUrl, filename: 'Patient_Health_Summary.pdf' });
    }

    try {
      const headers = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(`${BASE_URL}/medibot/patients/${safePid}/summary-pdf`, {
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!res.ok) {
        let errBody = '';
        try { errBody = await res.text(); } catch (_) {}
        throw new Error(`Server returned status ${res.status}: ${errBody || 'Unable to generate PDF'}`);
      }

      const blobData = await res.blob();
      const contentDisposition = res.headers.get('content-disposition') || '';
      let filename = 'Patient_Health_Summary.pdf';
      const match = contentDisposition.match(/filename="?([^"]+)"?/);
      if (match && match[1]) {
        filename = match[1];
      }

      const pdfBlob = new Blob([blobData], { type: 'application/pdf' });
      const blobUrl = window.URL.createObjectURL(pdfBlob);

      // Trigger standard browser download
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();

      setTimeout(() => {
        try {
          document.body.removeChild(link);
          window.URL.revokeObjectURL(blobUrl);
        } catch (_) {}
      }, 5000);

      return { success: true, filename, directUrl, blobUrl };
    } catch (err) {
      clearTimeout(timeoutId);
      console.warn('Direct blob fetch failed or timed out, trying direct browser open:', err);

      // Mobile or fallback: attempt opening direct URL
      const link = document.createElement('a');
      link.href = directUrl;
      link.download = 'Patient_Health_Summary.pdf';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        try { document.body.removeChild(link); } catch (_) {}
      }, 3000);

      if (err.name === 'AbortError') {
        throw new Error('Download timed out after 20 seconds. Please try the direct link or check server connection.');
      }
      throw err;
    }
  },

  // Phone health sample sync
  getSystemHealth: () => request('/health'),

  // ── AI Health Notification System (4 Streams: Emergency, Circadian, MediBot Regimen, Sleep Guard) ──
  getNotifications: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return request(`/notifications${q ? `?${q}` : ''}`);
  },
  getNotificationStats: (days = 7) => request(`/notifications/stats?days=${days}`),
  getStreamsSummary: () => request('/notifications/streams/summary'),
  recordNotificationEngagement: (id, eventType) =>
    request(`/notifications/${id}/engage`, {
      method: 'POST',
      body: { eventType },
    }),
  executeNotificationAction: (id, actionLabel, payload = {}) =>
    request(`/notifications/${id}/action`, {
      method: 'POST',
      body: { actionLabel, payload },
    }),
  markAllNotificationsRead: () =>
    request('/notifications/mark-all-read', { method: 'POST', body: {} }),
  simulateNotificationStream: (streamKey, options = {}) =>
    request('/notifications/simulate-stream', {
      method: 'POST',
      body: { streamKey, options },
    }),
  createChronoRegimen: (payload = {}) =>
    request('/notifications/chrono-regimen', {
      method: 'POST',
      body: payload,
    }),
  getNotificationPreferences: () => request('/notifications/preferences'),
  updateNotificationPreference: (category, pref) =>
    request(`/notifications/preferences/${category}`, {
      method: 'PUT',
      body: pref,
    }),
  registerDeviceToken: (data) =>
    request('/notifications/tokens', {
      method: 'POST',
      body: data,
    }),

  // ── Today Dashboard & Essentials Endpoints ──
  getTodayDashboard: () => request('/me/today'),
  markTodayTask: (taskId, status = 'done') =>
    request(`/me/today/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  // ── Care Plan & Medication Refill APIs ──
  getCarePlan: () => request('/me/care/plan'),
  takeCareDose: async (id, body = {}) => {
    const res = await request(`/me/care/doses/${id}/take`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (typeof window !== 'undefined') {
      toNative('CANCEL_DOSE_ALARMS', { doseId: id });
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { sourceRefId: id } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      window.dispatchEvent(new CustomEvent('fitsure:care-updated'));
    }
    return res;
  },
  snoozeCareDose: async (id, minutes = 15) => {
    const res = await request(`/me/care/doses/${id}/snooze`, {
      method: 'POST',
      body: JSON.stringify({ minutes }),
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { sourceRefId: id } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      window.dispatchEvent(new CustomEvent('fitsure:care-updated'));
    }
    return res;
  },
  skipCareDose: async (id) => {
    const res = await request(`/me/care/doses/${id}/skip`, {
      method: 'POST',
    });
    if (typeof window !== 'undefined') {
      toNative('CANCEL_DOSE_ALARMS', { doseId: id });
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { sourceRefId: id } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      window.dispatchEvent(new CustomEvent('fitsure:care-updated'));
    }
    return res;
  },
  completeCareMeal: async (id) => {
    const res = await request(`/me/care/meals/${id}/complete`, {
      method: 'POST',
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { sourceRefId: id } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      window.dispatchEvent(new CustomEvent('fitsure:care-updated'));
    }
    return res;
  },
  snoozeCareMeal: async (id, minutes = 15) => {
    const res = await request(`/me/care/meals/${id}/snooze`, {
      method: 'POST',
      body: JSON.stringify({ minutes }),
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { sourceRefId: id } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      window.dispatchEvent(new CustomEvent('fitsure:care-updated'));
    }
    return res;
  },
  skipCareMeal: async (id) => {
    const res = await request(`/me/care/meals/${id}/skip`, {
      method: 'POST',
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { sourceRefId: id } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      window.dispatchEvent(new CustomEvent('fitsure:care-updated'));
    }
    return res;
  },
  getAlarms: () => request('/me/alarms'),
  updateAlarms: (body) =>
    request('/me/alarms', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  requestRefills: (medicationIds) =>
    request('/me/care/refills', {
      method: 'POST',
      body: JSON.stringify({ medicationIds }),
    }),
  requestMedicationRefill: (id) =>
    request(`/me/care/medications/${id}/refill`, {
      method: 'POST',
    }),
  listCareMedications: () => request('/me/care/medications'),
  createCareMedication: (payload) =>
    request('/me/care/medications', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCareMedication: (id, patch) =>
    request(`/me/care/medications/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  respondCareMedicationContinuation: (id, payload) =>
    request(`/me/care/medications/${id}/continuation`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  renewCareMedication: (id, payload) =>
    request(`/me/care/medications/${id}/renew`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getCareHistory: (days = 14) => request(`/me/care/history?days=${days}`),
  scanMedicineLabel: (imageFileOrBlob) => {
    const formData = new FormData();
    formData.append('image', imageFileOrBlob);
    return request('/me/medicine-scan', { method: 'POST', body: formData });
  },

  // ── Health readings (blood pressure, glucose, weight, heart rate, SpO2, walking) ──
  getVitals: () => request('/me/vitals'),
  getVitalsSeries: (metric, range = 'W', date = null) =>
    request(`/me/vitals/series?metric=${encodeURIComponent(metric)}&range=${range}${date ? `&date=${date}` : ''}`),
  getVitalsHistory: (metric, days = 30) =>
    request(`/me/vitals/history?metric=${encodeURIComponent(metric)}&days=${days}`),
  acceptVitalsInsight: (key) =>
    request('/me/vitals/insight/accept', {
      method: 'POST',
      body: JSON.stringify({ key }),
    }),
  getDevices: () => request('/me/devices'),
  getIdentityHub: () => request('/me/identity'),
  setGoal: (goal) => request('/me/goal', { method: 'PUT', body: JSON.stringify({ goal }) }),
  uploadAvatar: async (file) => {
    let prepared = file;
    try {
      if (typeof document !== 'undefined' && file && file.size > 900 * 1024) {
        const url = URL.createObjectURL(file);
        try {
          const img = await new Promise((res, rej) => {
            const el = new Image();
            el.onload = () => res(el);
            el.onerror = rej;
            el.src = url;
          });
          const maxDim = 960;
          const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round((img.width || maxDim) * scale));
          canvas.height = Math.max(1, Math.round((img.height || maxDim) * scale));
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
          const jpegBlob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.86));
          if (jpegBlob && jpegBlob.size > 0 && jpegBlob.size < file.size) {
            prepared = new File([jpegBlob], 'avatar.jpg', { type: 'image/jpeg' });
          }
        } finally {
          URL.revokeObjectURL(url);
        }
      }
    } catch {}
    const fd = new FormData();
    fd.append('image', prepared, prepared?.name || 'avatar.jpg');
    try {
      return await request('/me/avatar', { method: 'POST', body: fd });
    } catch (err) {
      if (err?.isNetworkError && typeof window !== 'undefined' && window.ReactNativeWebView) {
        return nativeUploadScan('/me/avatar', prepared, '');
      }
      throw err;
    }
  },
  getGuardians: () => request('/me/guardians'),
  addGuardian: (g) => request('/me/guardians', { method: 'POST', body: JSON.stringify(g) }),
  removeGuardian: (id) => request(`/me/guardians/${id}`, { method: 'DELETE' }),
  setGuardianTriggers: (t) => request('/me/guardians/triggers', { method: 'PUT', body: JSON.stringify(t) }),
  acceptGuardianInvite: (token) => request('/me/guardians/invites/accept', { method: 'POST', body: JSON.stringify({ token }) }),
  dispatchGuardianRefill: (data = {}) => request('/me/guardians/refill-dispatch', { method: 'POST', body: JSON.stringify(data) }),
  listGuardianRefills: () => request('/me/guardians/refill-requests'),
  getGuardedPatients: () => request('/me/guardians/watching'),
  getGuardianPatientOverview: (patientId) => request(`/me/guardians/watching/${patientId}/overview`),
  acknowledgeGuardianAlert: (patientId, data) => request(`/me/guardians/watching/${patientId}/acknowledge`, { method: 'POST', body: JSON.stringify(data) }),
  assistedTakeDose: (patientId, doseId) => request(`/me/guardians/watching/${patientId}/doses/${doseId}/take`, { method: 'POST', body: '{}' }),
  assistedCompleteMeal: (patientId, mealTaskId) => request(`/me/guardians/watching/${patientId}/meals/${mealTaskId}/complete`, { method: 'POST', body: '{}' }),
  startGuardianOrderForPatient: (patientId, data = {}) => request(`/me/guardians/watching/${patientId}/refill`, { method: 'POST', body: JSON.stringify(data) }),
  deliverWatchingRefill: (patientId, refillId) => request(`/me/guardians/watching/${patientId}/refills/${refillId}/deliver`, { method: 'POST', body: '{}' }),
  getGuardianRefillByToken: (token) => request(`/shared/guardian/refill/${token}`),
  confirmGuardianRefillOrder: (token, data = {}) => request(`/shared/guardian/refill/${token}/confirm`, { method: 'POST', body: JSON.stringify(data) }),
  deliverGuardianRefillOrder: (token) => request(`/shared/guardian/refill/${token}/deliver`, { method: 'POST', body: '{}' }),
  getMyAddresses: () => request('/me/guardians/addresses'),
  addMyAddress: (data) => request('/me/guardians/addresses', { method: 'POST', body: JSON.stringify(data) }),
  deleteMyAddress: (id) => request(`/me/guardians/addresses/${id}`, { method: 'DELETE' }),
  addPatientAddressAsGuardian: (patientId, data) => request(`/me/guardians/watching/${patientId}/addresses`, { method: 'POST', body: JSON.stringify(data) }),
  getNearbyPharmacies: (patientId, { lat = null, lng = null, pincode = null } = {}) => {
    const q = new URLSearchParams();
    if (lat != null) q.set('lat', String(lat));
    if (lng != null) q.set('lng', String(lng));
    if (pincode) q.set('pincode', String(pincode));
    const qs = q.toString();
    return request(`/me/guardians/watching/${patientId}/pharmacies/nearby${qs ? `?${qs}` : ''}`);
  },
  savePatientPharmacy: (patientId, store) => request(`/me/guardians/watching/${patientId}/pharmacies`, { method: 'POST', body: JSON.stringify(store) }),
  getEmergency: () => request('/me/emergency'),
  saveWatch: (watch) => request('/me/devices/watch', { method: 'PUT', body: JSON.stringify(watch) }),
  forgetWatch: () => request('/me/devices/watch', { method: 'DELETE' }),
  sendEmergencyAlert: (body) => request('/me/emergency/alerts', { method: 'POST', body: JSON.stringify(body) }),
  getRecordsOverview: () => request('/me/records'),
  getRecordsCalendar: (from, to) => request(`/me/records/calendar?from=${from}&to=${to}`),
  getRecordsDay: (date) => request(`/me/records/day?date=${date}`),
  // The summary PDF as a file the app can save (with the member's own login)
  downloadRecordsPdf: async (from, to) => {
    const res = await fetch(`${BASE_URL}/me/records/range-summary.pdf?from=${from}&to=${to}`, { headers: { Authorization: `Bearer ${getAuthToken()}` } });
    if (!res.ok) throw new Error('Could not make the PDF. Please try again.');
    return res.blob();
  },
  getRecordsRangeSummary: (from, to) => request(`/me/records/range-summary?from=${from}&to=${to}`),
  getRecordsReading: (id) => request(`/me/records/documents/${id}/reading`),
  rereadRecord: (id) => request(`/me/records/documents/${id}/reread`, { method: 'POST' }),
  confirmRecordMedicines: (id, items) =>
    request(`/me/records/documents/${id}/medicines/confirm`, { method: 'POST', body: JSON.stringify({ items }) }),
  stopCareMedication: (id) => request(`/me/care/medications/${id}`, { method: 'DELETE' }),
  sendRecordsSummary: ({ from, to, name, email }) =>
    request('/me/records/range-summary/send', { method: 'POST', body: JSON.stringify({ from, to, name, email }) }),
  createRecordsSummaryLink: (from, to) =>
    request('/me/records/range-summary/link', { method: 'POST', body: JSON.stringify({ from, to }) }),
  logVitalReading: (reading) =>
    request('/me/vitals/readings', {
      method: 'POST',
      body: JSON.stringify(reading),
    }),

  // ── Metabolic Pacing, Caloric Budgeting & Nutrition (PostgreSQL Backend) ──
  getNutritionDay: (date) =>
    request(`/me/nutrition/day${date ? `?date=${encodeURIComponent(date)}` : ''}`),
  getNutritionHistory: (days = 30) =>
    request(`/me/nutrition/history?days=${days}`),
  getNutritionStats: (days = 7) =>
    request(`/me/nutrition/stats?days=${days}`),
  logNutritionMeal: (payload) =>
    request('/me/nutrition/meals', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateNutritionMeal: (id, patch) =>
    request(`/me/nutrition/meals/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteNutritionMeal: (id) =>
    request(`/me/nutrition/meals/${id}`, {
      method: 'DELETE',
    }),
  // The server wants glasses OR millilitres, never both.
  logNutritionWater: (glasses = 1, ml = null) =>
    request('/me/nutrition/water', {
      method: 'POST',
      body: JSON.stringify(ml != null ? { ml } : { glasses }),
    }),
  scanFoodPhoto: async (imageFileOrBlob, dishHint = '') => {
    const formData = new FormData();
    formData.append('image', imageFileOrBlob, imageFileOrBlob?.name || 'meal.jpg');
    if (dishHint) formData.append('dishHint', dishHint);
    try {
      return await request('/me/nutrition/scan/photo', {
        method: 'POST',
        body: formData,
      });
    } catch (err) {
      if (err?.isNetworkError && typeof window !== 'undefined' && window.ReactNativeWebView) {
        return nativeUploadScan('/me/nutrition/scan/photo', imageFileOrBlob, dishHint);
      }
      throw err;
    }
  },
  scanFoodLabel: async (imageFileOrBlob) => {
    const formData = new FormData();
    formData.append('image', imageFileOrBlob, imageFileOrBlob?.name || 'label.jpg');
    try {
      return await request('/me/nutrition/scan/label', {
        method: 'POST',
        body: formData,
      });
    } catch (err) {
      if (err?.isNetworkError && typeof window !== 'undefined' && window.ReactNativeWebView) {
        return nativeUploadScan('/me/nutrition/scan/label', imageFileOrBlob, '');
      }
      throw err;
    }
  },
  searchFoodDatabase: (q) =>
    request(`/me/nutrition/search?q=${encodeURIComponent(q)}`),
  calculateFoodNutrition: (foods) =>
    request('/me/nutrition/calculate', {
      method: 'POST',
      body: JSON.stringify({ foods }),
    }),
  getNutritionPlans: () => request('/me/nutrition/plans'),
  saveNutritionPlan: (data) =>
    request('/me/nutrition/plan', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  // ── Wearables & Telemetry Anomalies ──
  evaluateTelemetryAnomaly: (payload) =>
    request('/wearables/telemetry/evaluate-anomaly', {
      method: 'POST',
      body: payload,
    }),
  getActiveAnomalies: () => request('/wearables/anomalies/active'),

  subscribeNotificationStream: async ({ signal, onNotification, onError } = {}) => {
    const token = getAuthToken();
    if (!token) return;
    const headers = { Accept: 'text/event-stream', Authorization: `Bearer ${token}` };
    try {
      const response = await fetch(`${BASE_URL}/notifications/stream`, { method: 'GET', headers, signal });
      if (!response.ok || !response.body) {
        throw new Error(`Stream HTTP ${response.status}`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let currentEvent = 'message';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) {
            currentEvent = 'message';
            continue;
          }
          if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:') && currentEvent === 'notification') {
            try {
              const parsed = JSON.parse(line.slice(5).trim());
              if (parsed && onNotification) onNotification(parsed);
            } catch {}
          }
        }
      }
    } catch (err) {
      if (err?.name !== 'AbortError' && onError) onError(err);
    }
  },
};

export { wearableApi, getSteps, getSleepAndWorkouts, connectOAuthProvider } from './wearableApi.js';

