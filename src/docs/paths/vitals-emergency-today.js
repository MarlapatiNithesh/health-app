import { arr, int, num, obj, op, pathParam, query, str, uuid } from '../spec-helpers.js';

const METRICS = ['blood_pressure', 'blood_glucose', 'weight', 'heart_rate', 'spo2'];
const consent = [403];
const reading = {
  oneOf: [
    obj({ metric: str({ enum: ['blood_pressure'] }), systolic: int({ minimum: 50, maximum: 300 }), diastolic: int({ minimum: 20, maximum: 200 }), recordedAt: str({ format: 'date-time' }) }, ['metric', 'systolic', 'diastolic']),
    obj({ metric: str({ enum: ['blood_glucose'] }), value: num(), unit: str({ enum: ['mg/dL', 'mmol/L'], default: 'mg/dL' }), context: str({ enum: ['fasting', 'after_meal', 'other'] }), recordedAt: str({ format: 'date-time' }) }, ['metric', 'value']),
    obj({ metric: str({ enum: ['weight'] }), value: num(), unit: str({ enum: ['kg', 'lb'], default: 'kg' }), recordedAt: str({ format: 'date-time' }) }, ['metric', 'value']),
    obj({ metric: str({ enum: ['heart_rate'] }), value: int({ minimum: 20, maximum: 260 }) }, ['metric', 'value']),
    obj({ metric: str({ enum: ['spo2'] }), value: num({ minimum: 50, maximum: 100 }) }, ['metric', 'value']),
  ],
  discriminator: { propertyName: 'metric' },
};

export const todayPaths = {
  '/v1/me/today': { get: op({
    summary: 'Today screen', tags: ['Today'],
    description: 'Greeting, daily checklist (essentials), things needing attention (overdue doses, missing logs) and the daily goals, computed from the clock and readings.',
  }) },
  '/v1/me/today/tasks/{taskId}': { patch: op({
    summary: 'Mark a task done, skipped or pending', tags: ['Today'], errors: [404], params: [pathParam('taskId')],
    description: 'Marking a medication dose `done` also draws down its supply.',
    body: obj({ status: str({ enum: ['done', 'skipped', 'pending'] }) }, ['status']),
  }) },
};

export const vitalsPaths = {
  '/v1/me/vitals': { get: op({
    summary: 'Vitals screen', tags: ['Vitals'], errors: consent,
    description: 'Latest readings (logged vs watch), plan state, daily goals, the sleep summary, the insight and last sync time.',
  }) },
  '/v1/me/vitals/sleep': { get: op({ summary: 'Sleep series for the chart', tags: ['Vitals'], errors: consent }) },
  '/v1/me/vitals/series': { get: op({ summary: 'Vitals time series query', tags: ['Vitals'], errors: consent }) },
  '/v1/me/vitals/history': { get: op({
    summary: 'History of one measurement, grouped by day, each reading with a plain status', tags: ['Vitals'], errors: [422, ...consent],
    description: 'Includes a short summary (latest, average, lowest, highest, trend). Statuses are general guides, not a diagnosis.',
    params: [query('metric', str({ enum: METRICS })), query('days', int({ minimum: 1, maximum: 90, default: 30 }))],
  }) },
  '/v1/me/vitals/readings': {
    get: op({
      summary: 'Reading history (keyset pagination)', tags: ['Vitals'], errors: consent,
      params: [query('metric', str({ enum: METRICS })), query('limit', int({ minimum: 1, maximum: 100, default: 20 })), query('cursor', str())],
    }),
    post: op({
      summary: 'Log a reading', tags: ['Vitals'], status: 201, errors: [429, ...consent], body: reading,
      description: 'Units are converted and stored canonically. Out-of-range values are rejected. The response can include a safety hint for concerning values.',
    }),
  },
  '/v1/me/vitals/insight/accept': { post: op({ summary: 'Accept the suggested insight', tags: ['Vitals'], errors: consent, body: obj({ key: str({ example: 'sleep_wind_down' }) }, ['key']) }) },
};

export const emergencyPaths = {
  '/v1/me/emergency': { get: op({
    summary: 'Emergency screen', tags: ['Emergency'],
    description: 'Emergency number, triage protocols, medical ID and who can be alerted. Deliberately not gated by clinical consent.',
  }) },
  '/v1/me/emergency/alerts': {
    post: op({
      summary: 'Raise an SOS or caregiver alert', tags: ['Emergency'], status: 201, errors: [404, 429],
      description: 'The event is stored **before** any email is sent, then caregivers and doctors are emailed with location, vitals and medical summary. Each recipient is `sent`, `failed`, `no_email` or `not_configured`. This does **not** call emergency services. The app must offer the dial button.',
      body: obj({
        kind: str({ enum: ['sos', 'caregiver_alert'], default: 'sos' }), symptom: str({ example: 'low_blood_sugar' }),
        contactIds: arr(uuid()), note: str({ maxLength: 300 }),
        location: obj({ lat: num({ minimum: -90, maximum: 90 }), lng: num({ minimum: -180, maximum: 180 }), accuracyMeters: num() }, ['lat', 'lng']),
      }),
    }),
    get: op({ summary: 'Alert history, newest first', tags: ['Emergency'], params: [query('limit', int({ minimum: 1, maximum: 50, default: 10 }))] }),
  },
};
