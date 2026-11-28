// API client for the FitSure backend (relative URLs go through the Vite proxy to the server).
import { toNative } from '../native/nativeBridge';
import { clearSession, getAccessToken, refreshSession } from './session';

const BASE_URL = '';
const REQUEST_TIMEOUT_MS = 20000;

async function request(endpoint, options = {}, canRefresh = true) {
  const token = getAccessToken();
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
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...options,
      headers,
      ...(body !== undefined ? { body } : {}),
    });
  } catch {
    throw new Error('We could not reach FitSure. Check your internet connection and try again.');
  }

  // An expired access token is renewed once, silently, then the request is repeated.
  // Sign-in and password endpoints answer 401 for wrong credentials, so they never trigger a refresh.
  if (response.status === 401 && token && canRefresh && !endpoint.startsWith('/auth/')) {
    if (await refreshSession()) return request(endpoint, options, false);
    // No refresh token (or it was rejected): the saved session is dead, so sign the member out cleanly.
    clearSession();
    window.dispatchEvent(new Event('auth:expired'));
  }

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) {
    const err = new Error(data?.error?.message || data?.message || `HTTP error ${response.status}`);
    err.status = response.status;
    err.code = data?.error?.code;
    err.details = data?.error?.details || data;
    throw err;
  }

  return data;
}

export const api = {
  login: ({ email, password }) =>
    request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  register: ({ fullName, email, password, primaryHealthGoal, goal, healthConnectEnabled, acceptTerms }) =>
    request('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName,
        email,
        password,
        primaryHealthGoal: primaryHealthGoal || goal || null,
        healthConnectEnabled: Boolean(healthConnectEnabled),
        acceptTerms: acceptTerms === true,
      }),
    }),

  requestPasswordReset: ({ email }) =>
    request('/auth/forgot-password', { method: 'POST', body: { email } }),

  verifyResetCode: ({ email, code }) =>
    request('/auth/verify-reset-code', { method: 'POST', body: { email, code } }),

  resetPassword: ({ resetToken, newPassword }) =>
    request('/auth/reset-password', { method: 'POST', body: { resetToken, newPassword } }),

  oauthConfig: () => request('/auth/oauth/config'),

  googleLogin: ({ idToken, acceptTerms }) =>
    request('/auth/oauth/google', { method: 'POST', body: { idToken, acceptTerms: acceptTerms === true } }),

  facebookLogin: ({ accessToken, acceptTerms }) =>
    request('/auth/oauth/facebook', { method: 'POST', body: { accessToken, acceptTerms: acceptTerms === true } }),

  setGoal: (goal) => request('/v1/me/goal', { method: 'PUT', body: { goal } }),

  getToday: () => request('/v1/me/today'),

  takeDose: (doseId) => request(`/v1/me/care/doses/${doseId}/take`, { method: 'POST', body: {} }),

  snoozeDose: (doseId, minutes = 15) => request(`/v1/me/care/doses/${doseId}/snooze`, { method: 'POST', body: { minutes } }),

  skipDose: (doseId) => request(`/v1/me/care/doses/${doseId}/skip`, { method: 'POST', body: {} }),

  getCarePlan: () => request('/v1/me/care/plan'),

  getDoseHistory: (days = 14) => request(`/v1/me/care/history?days=${days}`),

  listMedications: () => request('/v1/me/care/medications'),

  createMedication: (payload) => request('/v1/me/care/medications', { method: 'POST', body: payload }),

  requestRefill: (medicationId) => request(`/v1/me/care/medications/${medicationId}/refill`, { method: 'POST', body: {} }),

  listContacts: () => request('/v1/me/care/contacts'),

  createContact: (payload) => request('/v1/me/care/contacts', { method: 'POST', body: payload }),

  deleteContact: (id) => request(`/v1/me/care/contacts/${id}`, { method: 'DELETE' }),

  getVitals: () => request('/v1/me/vitals'),

  getVitalsHistory: (metric, days = 30) => request(`/v1/me/vitals/history?metric=${metric}&days=${days}`),

  logReading: (payload) => request('/v1/me/vitals/readings', { method: 'POST', body: payload }),

  acceptVitalsInsight: (key) => request('/v1/me/vitals/insight/accept', { method: 'POST', body: { key } }),

  getRecordsOverview: () => request('/v1/me/records'),

  getRecordsTimeline: (cursor) => request(`/v1/me/records/timeline${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`),

  getRecordMedications: () => request('/v1/me/records/medications'),

  // ── Meals and water ──
  getNutritionDay: () => request('/v1/me/nutrition'),
  getNutritionHistory: (days = 14) => request(`/v1/me/nutrition/history?days=${days}`),
  logMeal: (payload) => request('/v1/me/nutrition/meals', { method: 'POST', body: payload }),
  deleteMeal: (id) => request(`/v1/me/nutrition/meals/${id}`, { method: 'DELETE' }),
  logWater: (glasses = 1) => request('/v1/me/nutrition/water', { method: 'POST', body: { glasses } }),
  searchFoods: (q) => request(`/v1/me/nutrition/search?q=${encodeURIComponent(q)}`),

  // ── MediBot ──
  sendMediBotMessage: (payload) => request('/v1/medibot/chat', { method: 'POST', body: payload }),
  listMediBotChats: () => request('/v1/medibot/history'),
  getMediBotChat: (id) => request(`/v1/medibot/encounters/${id}`),

  // ── Guardians ──
  getGuardians: () => request('/v1/me/guardians'),
  getGuardianStatus: () => request('/v1/me/guardians/status'),
  getGuardianAlerts: () => request('/v1/me/guardians/alerts'),
  addGuardian: (payload) => request('/v1/me/guardians', { method: 'POST', body: payload }),
  removeGuardian: (id) => request(`/v1/me/guardians/${id}`, { method: 'DELETE' }),
  setGuardianTriggers: (payload) => request('/v1/me/guardians/triggers', { method: 'PUT', body: payload }),

  getIdentity: () => request('/v1/me/identity'),

  getEmergency: () => request('/v1/me/emergency'),

  raiseEmergencyAlert: (payload) => request('/v1/me/emergency/alerts', { method: 'POST', body: payload }),

  listDevices: () => request('/v1/me/devices'),

  updatePhoneHealthConnection: (payload) =>
    request('/v1/me/phone-health/connection', { method: 'PUT', body: payload }),

  getProfile: () => request('/v1/me/profile'),

  updateProfile: (data) =>
    request('/v1/me/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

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

  getNotifications: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return request(`/v1/notifications${q ? `?${q}` : ''}`);
  },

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

};

export { wearableApi, getSteps, getSleepAndWorkouts, connectOAuthProvider } from './wearableApi.js';

