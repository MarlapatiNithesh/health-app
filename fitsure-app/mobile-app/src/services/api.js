// Comprehensive API Client for Wellness & MediBot Health Platform
// Connects seamlessly to backend at http://localhost:4000 (via Vite proxy or direct URL)
import { toNative } from '../native/nativeBridge';

const BASE_URL = ''; // Relative path uses Vite proxy to localhost:4000

function getAuthToken() {
  return localStorage.getItem('wellness_token') || '';
}

async function request(endpoint, options = {}) {
  const token = getAuthToken();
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

  const response = await fetch(`${BASE_URL}${endpoint}`, {
    ...options,
    headers,
    ...(body !== undefined ? { body } : {}),
  });

  const contentType = response.headers.get('content-type') || '';
  let data = null;
  if (contentType.includes('application/json')) {
    data = await response.json();
  } else {
    data = await response.text();
  }
  if (!response.ok) {
    const errorMsg = data?.error?.message || data?.message || `HTTP error ${response.status}`;
    const err = new Error(errorMsg);
    err.status = response.status;
    err.details = data?.error?.details || data;
    throw err;
  }

  return data;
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

  uploadHealthSamples: (samples) =>
    request('/v1/me/phone-health/sync', {
      method: 'POST',
      body: JSON.stringify(Array.isArray(samples) ? { samples } : samples),
    }),

  syncHealth: (samples) =>
    request('/health/sync', {
      method: 'POST',
      body: JSON.stringify(Array.isArray(samples) ? { samples } : samples),
    }),

  // ── Authentication (Email & Key, Signup, Reset, Google) ──
  login: ({ email, password }) =>
    request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  signup: ({ fullName, email, password, primaryHealthGoal, goal, healthConnectEnabled, acceptTerms = true }) =>
    request('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName,
        email,
        password,
        primaryHealthGoal: primaryHealthGoal || goal || 'metabolic',
        healthConnectEnabled: Boolean(healthConnectEnabled),
        acceptTerms,
      }),
    }),

  register: ({ fullName, email, password, primaryHealthGoal, goal, healthConnectEnabled, acceptTerms = true }) =>
    request('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName,
        email,
        password,
        primaryHealthGoal: primaryHealthGoal || goal || 'metabolic',
        healthConnectEnabled: Boolean(healthConnectEnabled),
        acceptTerms,
      }),
    }),

  forgotPassword: ({ email }) =>
    request('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: ({ token, newPassword }) =>
    request('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    }),

  googleLogin: ({ idToken, acceptTerms = true }) =>
    request('/auth/oauth/google', {
      method: 'POST',
      body: JSON.stringify({ idToken, acceptTerms }),
    }),

  socialLogin: (payload) =>
    request('/auth/social', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  completeGoogleProfile: ({ idToken, email, fullName, avatarUrl, primaryHealthGoal, goal, healthConnectEnabled, acceptTerms = true }) =>
    request('/auth/google/complete-profile', {
      method: 'POST',
      body: JSON.stringify({
        idToken,
        email,
        fullName,
        avatarUrl,
        primaryHealthGoal: primaryHealthGoal || goal || 'metabolic',
        healthConnectEnabled: Boolean(healthConnectEnabled),
        acceptTerms,
      }),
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
  getProfile: () => request('/v1/me/profile'),

  updateProfile: (data) =>
    request('/v1/me/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  updateMemberProfile: (data) =>
    request('/v1/me/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  getDailySummary: () => request('/v1/me/daily-summary'),

  getProfileHistory: () => request('/v1/me/profile/history'),

  getWeightProgress: () => request('/v1/me/profile/weight-progress'),

  recordMemberConsent: (type = 'health_data', granted = true, version = '1.0') =>
    request('/v1/me/consents', {
      method: 'POST',
      body: JSON.stringify({ type, granted, version }),
    }),
  getMemberConsent: (type = 'health_data') => request(`/v1/me/consents/${type}`),

  getPhoneHealthConnection: () => request('/v1/me/phone-health/connection'),

  updatePhoneHealthConnection: (data = {}) => {
    const isIOS = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent || '');
    return request('/v1/me/phone-health/connection', {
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
    request('/v1/me/phone-health/sync', {
      method: 'POST',
      body: JSON.stringify(Array.isArray(samples) ? { samples } : samples),
    }),
  logManualHealthSamples: (samples) =>
    request('/v1/me/health/manual', {
      method: 'POST',
      body: JSON.stringify({ samples }),
    }),

  deleteAccount: () => request('/v1/me', { method: 'DELETE' }),

  // ── OpenWearables Provider Integration ──
  getWearableProviders: () => request('/v1/wearables/providers'),
  getWearableConnections: () => request('/v1/wearables/connections'),
  createWearableConnectSession: (brand, redirectUrl) =>
    request('/v1/wearables/connect-session', {
      method: 'POST',
      body: JSON.stringify({ brand, redirectUrl }),
    }),
  connectWearableProvider: (provider, options = {}) =>
    request(`/v1/wearables/connections/${encodeURIComponent(provider)}/connect`, {
      method: 'POST',
      body: JSON.stringify(options),
    }),
  syncWearableProvider: (provider, options = {}) =>
    request(`/v1/wearables/connections/${encodeURIComponent(provider)}/sync`, {
      method: 'POST',
      body: JSON.stringify(options),
    }),
  disconnectWearableProvider: (provider) =>
    request(`/v1/wearables/connections/${encodeURIComponent(provider)}`, {
      method: 'DELETE',
    }),
  disconnectAllWearableProviders: () =>
    request('/v1/wearables/connections', {
      method: 'DELETE',
    }),
  getWearableDevices: () => request('/v1/wearables/devices'),
  createWearableSdkSession: () => request('/v1/wearables/sdk-session', { method: 'POST' }),
  syncWearableSdkData: () => request('/v1/wearables/sdk-sync', { method: 'POST' }),
  disconnectWearableSdkProvider: (provider) =>
    request(`/v1/wearables/sdk-connection/${encodeURIComponent(provider)}`, { method: 'DELETE' }),
  getWearableSyncRuns: () => request('/v1/wearables/sync/runs'),
  getWearableSyncRecent: (limit = 50) => request(`/v1/wearables/sync/recent?limit=${limit}`),
  getWearableTimeseries: (params = {}) => request(`/v1/wearables/timeseries?${new URLSearchParams(params).toString()}`),
  getWearableWorkouts: (params = {}) => request(`/v1/wearables/workouts?${new URLSearchParams(params).toString()}`),
  getWearableSleep: (params = {}) => request(`/v1/wearables/sleep?${new URLSearchParams(params).toString()}`),
  getWearableHealthScores: (params = {}) => request(`/v1/wearables/health-scores?${new URLSearchParams(params).toString()}`),
  getWearableWomensHealth: (params = {}) => request(`/v1/wearables/womens-health?${new URLSearchParams(params).toString()}`),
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
        xhr.open('POST', `${BASE_URL}/v1/wearables/import/apple/xml?filename=${encodeURIComponent(filename)}`);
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

    const response = await fetch(`${BASE_URL}/v1/wearables/import/apple/xml?filename=${encodeURIComponent(filename)}`, {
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
        request('/v1/me/consents/health_data').catch(() => ({ consent: { granted: false } })),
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
  uploadDocument: (file, docType = 'prescription') => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('docType', docType);
    return request('/medibot/documents', {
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
  chatTriage: (message, encounterId = null, model = 'gemini') =>
    request('/medibot/chat', {
      method: 'POST',
      body: JSON.stringify({ message, ...(encounterId ? { encounterId } : {}), model }),
    }),

  chatTriageStream: async ({ message, encounterId = null, model = 'gemini', onProgress, onComplete, onError }) => {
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
        body: JSON.stringify({ message, encounterId, model, stream: true }),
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
    return request(`/v1/notifications${q ? `?${q}` : ''}`);
  },
  getNotificationStats: (days = 7) => request(`/v1/notifications/stats?days=${days}`),
  getStreamsSummary: () => request('/v1/notifications/streams/summary'),
  recordNotificationEngagement: (id, eventType) =>
    request(`/v1/notifications/${id}/engage`, {
      method: 'POST',
      body: { eventType },
    }),
  executeNotificationAction: (id, actionLabel, payload = {}) =>
    request(`/v1/notifications/${id}/action`, {
      method: 'POST',
      body: { actionLabel, payload },
    }),
  simulateNotificationStream: (streamKey, options = {}) =>
    request('/v1/notifications/simulate-stream', {
      method: 'POST',
      body: { streamKey, options },
    }),
  createChronoRegimen: (payload = {}) =>
    request('/v1/notifications/chrono-regimen', {
      method: 'POST',
      body: payload,
    }),
  getNotificationPreferences: () => request('/v1/notifications/preferences'),
  updateNotificationPreference: (category, pref) =>
    request(`/v1/notifications/preferences/${category}`, {
      method: 'PUT',
      body: pref,
    }),
  registerDeviceToken: (data) =>
    request('/v1/notifications/tokens', {
      method: 'POST',
      body: data,
    }),

  // ── Advanced Chronotherapy & Medication Regimens ──
  getMedicationSchedules: () => request('/api/medications/today-schedule'),
  addManualMedication: (payload) =>
    request('/api/medications', {
      method: 'POST',
      body: {
        name: payload.medicationName || payload.name || 'New Medication',
        dosage: payload.dosage || '500 mg',
        instructions: payload.instructions || (payload.withFood ? 'With food' : ''),
        frequency: payload.frequency || 'once_daily',
        scheduledTimes: payload.scheduledTimes || [payload.time || '08:00'],
        stockCount: Number(payload.stockCount) || 30,
        lowStockThreshold: Number(payload.lowStockThreshold) || 5,
        refillPharmacy: payload.refillPharmacy || 'Local Pharmacy',
      },
    }),
  markMedicationDose: (payload) => {
    const medId = payload.medicationId || payload.id;
    return request(medId ? `/api/medications/${medId}/log` : '/medications/intake/mark', {
      method: 'POST',
      body: payload,
    });
  },
  verifyMedicationOcr: (file) => {
    const formData = new FormData();
    formData.append('image', file);
    return request('/medications/intake/verify-ocr', {
      method: 'POST',
      body: formData,
    });
  },
  evaluateDoseReminders: () => request('/medications/evaluate-reminders', { method: 'POST' }),

  // ── Metabolic Pacing, Caloric Budgeting & Nutrition ──
  getMetabolicSummary: () => request('/wellness/metabolic-summary'),
  logMeal: (payload) =>
    request('/wellness/meals/log', {
      method: 'POST',
      body: payload,
    }),
  logWater: (amountMl) =>
    request('/wellness/water/log', {
      method: 'POST',
      body: { amountMl: Number(amountMl) || 250 },
    }),
  recalculateExercise: () => request('/wellness/exercise/recalculate', { method: 'POST' }),
  dispatchMealNotification: (mealType) =>
    request('/wellness/notifications/meal', {
      method: 'POST',
      body: { mealType },
    }),
  dispatchExerciseNotification: (options = {}) =>
    request('/wellness/notifications/exercise', {
      method: 'POST',
      body: options,
    }),

  // ── Wearables & Telemetry Anomalies ──
  evaluateTelemetryAnomaly: (payload) =>
    request('/wearables/telemetry/evaluate-anomaly', {
      method: 'POST',
      body: payload,
    }),
  getActiveAnomalies: () => request('/wearables/anomalies/active'),

  // ── Dynamic Backend Domain APIs (Zero Hardcoded Data) ──
  // 1. Profile, Care Team & Safety
  getProfile: () => request('/api/profile'),
  updateProfile: (data) => request('/api/profile', { method: 'PUT', body: data }),
  getCaregivers: () => request('/api/caregivers'),
  addCaregiver: (data) => request('/api/caregivers', { method: 'POST', body: data }),
  updateCaregiver: (id, data) => request(`/api/caregivers/${id}`, { method: 'PUT', body: data }),
  deleteCaregiver: (id) => request(`/api/caregivers/${id}`, { method: 'DELETE' }),
  getDevices: () => request('/api/devices'),
  addDevice: (data) => request('/api/devices', { method: 'POST', body: data }),
  updateDevice: (id, data) => request(`/api/devices/${id}`, { method: 'PATCH', body: data }),
  deleteDevice: (id) => request(`/api/devices/${id}`, { method: 'DELETE' }),
  triggerSos: (data) => request('/api/sos/trigger', { method: 'POST', body: data || {} }),
  exportFhir: () => request('/api/profile/export-fhir'),

  // 2. Medications & Care Plan
  getMedications: () => request('/api/medications'),
  getLowStockMedications: () => request('/api/medications/low-stock'),
  addMedication: (data) => request('/api/medications', { method: 'POST', body: data }),
  updateMedication: (id, data) => request(`/api/medications/${id}`, { method: 'PUT', body: data }),
  deleteMedication: (id) => request(`/api/medications/${id}`, { method: 'DELETE' }),
  getTodaySchedule: (date) => request(`/api/medications/today-schedule${date ? `?date=${encodeURIComponent(date)}` : ''}`),
  logMedicationDose: (id, data) => request(`/api/medications/${id}/log`, { method: 'POST', body: data || {} }),
  batchLogMedications: (data) => request('/api/medications/batch-log', { method: 'POST', body: data || {} }),
  refillMedication: (id, refillQuantity = 30) => request(`/api/medications/${id}/refill`, { method: 'POST', body: { refillQuantity } }),
  getMedicationHistory: (days = 30) => request(`/api/medications/history?days=${days}`),
  verifyPill: (data) => request('/api/medications/verify-pill', { method: 'POST', body: data }),

  // 3. Chrono-Meals & Nutrition
  getMeals: (date) => request(`/api/meals${date ? `?date=${encodeURIComponent(date)}` : ''}`),
  getMealCalendar: (year, month) => request(`/api/meals/calendar?year=${year || new Date().getFullYear()}&month=${month || (new Date().getMonth() + 1)}`),
  identifyFood: (data) => request('/api/meals/identify-food', { method: 'POST', body: data }),
  logMealRecord: (data) => request('/api/meals', { method: 'POST', body: data }),
  updateMealRecord: (id, data) => request(`/api/meals/${id}`, { method: 'PUT', body: data }),
  deleteMealRecord: (id) => request(`/api/meals/${id}`, { method: 'DELETE' }),
  getWeeklyAdherence: () => request('/api/meals/weekly-adherence'),

  // 4. Vitals & Telemetry
  logVitalReading: (data) => request('/api/vitals', { method: 'POST', body: data }),
  logVitals: async (data) => {
    const promises = [];
    if (data.glucose !== undefined && data.glucose !== null && data.glucose !== '') {
      promises.push(
        request('/api/vitals', {
          method: 'POST',
          body: {
            type: 'BLOOD_GLUCOSE',
            valuePrimary: Number(data.glucose),
            unit: 'mg/dL',
            contextTag: data.context || 'Fasting',
          },
        })
      );
    }
    if ((data.systolic !== undefined && data.systolic !== '') || (data.diastolic !== undefined && data.diastolic !== '')) {
      promises.push(
        request('/api/vitals', {
          method: 'POST',
          body: {
            type: 'BLOOD_PRESSURE',
            valuePrimary: Number(data.systolic) || 120,
            valueSecondary: Number(data.diastolic) || 80,
            unit: 'mmHg',
            contextTag: data.context || 'Resting',
          },
        })
      );
    }
    if (data.weight !== undefined && data.weight !== null && data.weight !== '') {
      promises.push(
        request('/api/vitals', {
          method: 'POST',
          body: {
            type: 'WEIGHT',
            valuePrimary: Number(data.weight),
            unit: 'kg',
            contextTag: data.context || 'Morning',
          },
        })
      );
    }
    return Promise.all(promises);
  },
  syncVitalsBatch: (samples) => request('/api/vitals/sync-batch', { method: 'POST', body: { samples } }),
  getVitalsDashboard: (range = '7d') => request(`/api/vitals/dashboard?range=${encodeURIComponent(range)}`),

  // 5. Clinical Records Vault
  getRecords: (category = '', search = '') => {
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (search) params.set('search', search);
    const qs = params.toString();
    return request(`/api/records${qs ? `?${qs}` : ''}`);
  },
  uploadRecord: (data) => request('/api/records/upload', { method: 'POST', body: data }),
  deleteRecord: (id) => request(`/api/records/${id}`, { method: 'DELETE' }),

  // 6. Dr. MediBot AI Clinical Triage
  getChatHistory: () => request('/api/chat/history'),
  sendChatMessage: (content) => request('/api/chat/message', { method: 'POST', body: { content } }),
  logChatAction: (data) => request('/api/chat/log-action', { method: 'POST', body: data }),
  clearChatHistory: () => request('/api/chat/history', { method: 'DELETE' }),
};

export { wearableApi, getSteps, getSleepAndWorkouts, connectOAuthProvider } from './wearableApi.js';

