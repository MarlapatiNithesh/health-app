import { ApplicationError } from '../errors/application-error.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value, { strictVersion = false } = {}) =>
  (strictVersion ? UUID_PATTERN : UUID_SHAPE).test(String(value || ''));

const PHONE_PROVIDERS = new Set([
  'ble_watch',
  'apple_health',
  'health_connect',
  'phone_pedometer',
  'samsung_health',
  'apple_watch',
  'noise',
  'boat',
  'fire_boltt',
  'amazfit',
]);

const ALL_PROVIDERS = new Set([
  'ble_watch',
  'apple_health',
  'health_connect',
  'phone_pedometer',
  'whoop',
  'garmin',
  'oura',
  'fitbit',
  'apple_watch',
  'samsung_health',
  'polar',
  'suunto',
  'coros',
  'ringconn',
  'withings',
  'ultrahuman',
  'noise',
  'boat',
  'fire_boltt',
  'amazfit',
  'inbody',
  'glucobase_cgm',
  'manual',
]);

const METRIC_ALIASES = new Map([
  ['glucose', 'blood_glucose'],
  ['active_calories', 'calories'],
  ['active_energy_burned', 'calories'],
  ['blood_oxygen', 'spo2'],
  ['oxygen_saturation', 'spo2'],
  ['body_weight', 'weight'],
  ['body_temperature', 'temperature'],
  ['skin_temperature', 'temperature'],
  ['heart_rate_variability', 'hrv'],
  ['heart_rate_variability_rmssd', 'hrv'],
  ['heart_rate_variability_sdnn', 'hrv'],
]);

function normalizeMetricName(metric) {
  const key = String(metric || '').trim().toLowerCase();
  return METRIC_ALIASES.get(key) || key;
}

const HEALTH_METRICS = new Map([
  ['steps', { units: ['count', 'steps'], minimum: 0, maximum: 1_000_000 }],
  ['heart_rate', { units: ['count/min', 'bpm'], minimum: 20, maximum: 300 }],
  ['resting_heart_rate', { units: ['count/min', 'bpm'], minimum: 20, maximum: 200 }],
  ['hrv', { units: ['ms', 's'], minimum: 1, maximum: 1_000 }],
  ['spo2', { units: ['%', 'percent'], minimum: 50, maximum: 100 }],
  ['weight', { units: ['kg', 'lb', 'lbs'], minimum: 1, maximum: 500 }],
  ['height', { units: ['cm'], minimum: 30, maximum: 300 }],
  ['sleep', { units: ['minutes', 'min', 'hours'], minimum: 0, maximum: 1_440 }],
  ['workout', { units: ['minutes', 'min'], minimum: 0, maximum: 1_440 }],
  ['respiratory_rate', { units: ['count/min', 'br/min'], minimum: 1, maximum: 120 }],
  ['temperature', { units: ['°C', 'degC', 'C', '°F', 'F'], minimum: -10, maximum: 50 }],
  ['blood_glucose', { units: ['mg/dL', 'mmol/L'], minimum: 20, maximum: 1_000 }],
  ['blood_pressure_systolic', { units: ['mmHg'], minimum: 40, maximum: 300 }],
  ['blood_pressure_diastolic', { units: ['mmHg'], minimum: 30, maximum: 200 }],
  ['vo2_max', { units: ['mL/kg/min'], minimum: 10, maximum: 100 }],
  ['calories', { units: ['kcal', 'calories', 'cal'], minimum: 0, maximum: 50_000 }],
  ['distance', { units: ['m', 'km'], minimum: 0, maximum: 500_000 }],
  ['hydration', { units: ['mL', 'L'], minimum: 0, maximum: 50_000 }],
]);


const CONSENT_TYPES = new Set(['tos', 'privacy_policy', 'health_data']);
const GENDERS = new Set(['male', 'female', 'other', 'prefer_not_to_say']);
const BLOOD_GROUPS = new Set(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']);
const ACTIVITY_MAP = new Map([
  ['sedentary', 'sedentary'],
  ['light', 'light'],
  ['lightly_active', 'light'],
  ['lightly active', 'light'],
  ['moderate', 'moderate'],
  ['moderately_active', 'moderate'],
  ['moderately active', 'moderate'],
  ['active', 'active'],
  ['very_active', 'very_active'],
  ['very active', 'very_active'],
]);
const PROFILE_GOALS = new Set(['weight', 'weight_loss', 'weight_gain', 'maintenance', 'metabolic', 'cardio', 'longevity', 'balanced']);

const FUTURE_TOLERANCE_MS = 5 * 60_000;

function validationError(message, details) {
  throw new ApplicationError(message, 422, 'validation_error', details);
}

export function requireText(value, field, { maxLength = 500 } = {}) {
  if (typeof value !== 'string' || value.trim() === '') {
    validationError(`${field} is required`, [{ field, message: 'Required.' }]);
  }
  const text = value.trim();
  if (text.length > maxLength) {
    validationError(`${field} is too long`, [{ field, message: `Must be at most ${maxLength} characters.` }]);
  }
  return text;
}

export function validateConsent(consent = {}) {
  const type = requireText(consent.type, 'consent type', { maxLength: 50 });
  const version = requireText(consent.version, 'consent version', { maxLength: 50 });

  if (!CONSENT_TYPES.has(type) || typeof consent.granted !== 'boolean') {
    validationError('consent is invalid', [{ field: 'type', message: 'Unsupported consent type or missing granted value.' }]);
  }

  return { type, version, granted: consent.granted };
}

export function validateProfileUpdate(input = {}) {
  const errors = [];
  const profile = {};

  const combinedName = input.fullName || [input.firstName, input.lastName].filter(Boolean).join(' ') || undefined;
  if (combinedName !== undefined) {
    if (typeof combinedName !== 'string' || combinedName.trim() === '') {
      errors.push({ field: 'fullName', message: 'fullName must be a non-empty string.' });
    } else if (combinedName.trim().length > 200) {
      errors.push({ field: 'fullName', message: 'fullName must be at most 200 characters.' });
    } else {
      profile.fullName = combinedName.trim();
    }
  }

  if (input.dob !== undefined) {
    const dobTimestamp = Date.parse(input.dob);
    if (Number.isNaN(dobTimestamp) || new Date(dobTimestamp) > new Date()) {
      errors.push({ field: 'dob', message: 'dob must be a valid date in the past (YYYY-MM-DD).' });
    } else {
      profile.dob = new Date(dobTimestamp).toISOString().split('T')[0];
    }
  }

  const rawGender = input.gender || input.biologicalSex;
  if (rawGender !== undefined) {
    if (!GENDERS.has(rawGender)) {
      errors.push({ field: 'gender', message: `gender must be one of: ${[...GENDERS].join(', ')}` });
    } else {
      profile.gender = rawGender;
    }
  }

  if (input.bloodGroup !== undefined) {
    if (!BLOOD_GROUPS.has(input.bloodGroup)) {
      errors.push({ field: 'bloodGroup', message: `bloodGroup must be one of: ${[...BLOOD_GROUPS].join(', ')}` });
    } else {
      profile.bloodGroup = input.bloodGroup;
    }
  }

  if (input.heightCm !== undefined) {
    const h = Number(input.heightCm);
    if (Number.isNaN(h) || h < 30 || h > 300) {
      errors.push({ field: 'heightCm', message: 'heightCm must be between 30 and 300 cm.' });
    } else {
      profile.heightCm = Math.round(h * 100) / 100;
    }
  }

  if (input.weightKg !== undefined) {
    const w = Number(input.weightKg);
    if (Number.isNaN(w) || w < 1 || w > 500) {
      errors.push({ field: 'weightKg', message: 'weightKg must be between 1 and 500 kg.' });
    } else {
      profile.weightKg = Math.round(w * 100) / 100;
    }
  }

  if (input.timezone !== undefined) {
    if (typeof input.timezone !== 'string' || input.timezone.trim() === '') {
      errors.push({ field: 'timezone', message: 'timezone must be a non-empty string.' });
    } else {
      const tz = input.timezone.trim();
      let valid = false;
      try {
        if (typeof Intl !== 'undefined' && typeof Intl.supportedValuesOf === 'function') {
          valid = Intl.supportedValuesOf('timeZone').includes(tz);
        } else {
          Intl.DateTimeFormat(undefined, { timeZone: tz });
          valid = true;
        }
      } catch {
        valid = false;
      }
      if (!valid) {
        errors.push({ field: 'timezone', message: 'timezone must be a valid IANA time zone identifier (e.g. Asia/Kolkata, America/New_York).' });
      } else {
        profile.timezone = tz;
      }
    }
  }

  if (input.activityLevel !== undefined) {
    const normalized = ACTIVITY_MAP.get(String(input.activityLevel || '').trim().toLowerCase().replace(/\s+/g, ' '));
    if (!normalized) {
      errors.push({ field: 'activityLevel', message: 'activityLevel must be one of: sedentary, light, moderate, active, very_active' });
    } else {
      profile.activityLevel = normalized;
    }
  }

  if (input.goal !== undefined) {
    const g = String(input.goal || '').trim().toLowerCase();
    if (!PROFILE_GOALS.has(g)) {
      errors.push({ field: 'goal', message: 'goal must be one of: weight_loss, weight_gain, maintenance, weight, metabolic, cardio, longevity' });
    } else {
      profile.goal = g;
    }
  }

  if (errors.length) {
    validationError('Profile validation failed', errors);
  }

  return profile;
}

export function validatePhoneConnection(connection = {}) {
  const provider = requireText(connection.provider, 'provider', { maxLength: 50 }).toLowerCase();

  if (!PHONE_PROVIDERS.has(provider)) {
      validationError('provider must be apple_health, health_connect, samsung_health, apple_watch, or phone_pedometer',
        [{ field: 'provider', message: 'Only local phone health stores and sensors are supported.' }]);
  }
  if (!Array.isArray(connection.permissions)) {
    validationError('permissions must be an array',
      [{ field: 'permissions', message: 'Provide the categories granted by the user.' }]);
  }

  const permissions = [...new Set(
    connection.permissions.map((p) => normalizeMetricName(requireText(p, 'permissions[]', { maxLength: 50 }))),
  )];
  const invalidPermissions = permissions.filter((p) => !HEALTH_METRICS.has(p));

  if (invalidPermissions.length) {
    validationError('permissions contain unsupported metrics',
      invalidPermissions.map((p) => ({ field: 'permissions', message: `${p} is not supported.` })));
  }

  const deviceId = connection.deviceId === undefined
    ? null
    : requireText(connection.deviceId, 'deviceId', { maxLength: 255 });

  const hardwareId = connection.hardwareId === undefined
    ? null
    : requireText(connection.hardwareId, 'hardwareId', { maxLength: 255 });

  const platform = connection.platform === 'ios' ? 'ios' : 'android';
  const status = connection.status === 'error' ? 'error'
    : connection.status === 'disconnected' ? 'disconnected'
      : 'connected';

  const error = connection.error
    ? requireText(connection.error, 'error', { maxLength: 500 })
    : null;

  return { provider, permissions, deviceId, hardwareId, platform, status, error };
}

export function validateHealthBatch(input, batchLimit) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    validationError('Request body must be an object.', [{ field: 'body', message: 'Expected a JSON object.' }]);
  }
  if (!Array.isArray(input.samples)) {
    validationError('samples must be an array', [{ field: 'samples', message: 'Expected an array.' }]);
  }
  if (input.samples.length > batchLimit) {
    validationError(`samples cannot contain more than ${batchLimit} records`,
      [{ field: 'samples', message: 'Send smaller batches.' }]);
  }

  const samples = input.samples.map((sample, index) => validateHealthSample(sample, index));
  return { samples };
}

export function validateHealthSample(sample = {}, index = 0) {
  const fieldPrefix = `samples[${index}]`;

  if (!sample || typeof sample !== 'object' || Array.isArray(sample)) {
    validationError('Each sample must be an object', [{ field: fieldPrefix, message: 'Expected an object.' }]);
  }

  const provider = requireText(sample.provider, `${fieldPrefix}.provider`, { maxLength: 50 }).toLowerCase();
  const metric = normalizeMetricName(requireText(sample.metric, `${fieldPrefix}.metric`, { maxLength: 50 }));
  const externalId = requireText(sample.externalId, `${fieldPrefix}.externalId`, { maxLength: 255 });
  const recordedAt = requireText(sample.recordedAt, `${fieldPrefix}.recordedAt`, { maxLength: 64 });
  let unit = requireText(sample.unit, `${fieldPrefix}.unit`, { maxLength: 30 });
  if (metric === 'hydration' && unit.toLowerCase() === 'ml') {
    unit = 'mL';
  }

  const rule = HEALTH_METRICS.get(metric);
  if (!ALL_PROVIDERS.has(provider) || !rule) {
    validationError('provider or metric is invalid',
      [{ field: fieldPrefix, message: 'Only supported health providers and metrics may be uploaded.' }]);
  }

  if (!rule.units.includes(unit)) {
    validationError('sample unit is invalid',
      [{ field: `${fieldPrefix}.unit`, message: `Expected ${rule.units.join(' or ')}.` }]);
  }

  let value = sample.value;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    validationError('sample value is outside the accepted range',
      [{ field: `${fieldPrefix}.value`, message: `Use a number from ${rule.minimum} to ${rule.maximum}.` }]);
  }

  // Normalize compatible native SDK / BLE units into canonical DB units prior to bounds check
  if (metric === 'spo2' && value >= 0.5 && value <= 1) {
    value = Math.round(value * 1000) / 10;
    unit = '%';
  } else if (metric === 'spo2' && unit === 'percent') {
    unit = '%';
  }
  if (metric === 'steps' && unit === 'steps') {
    unit = 'count';
  }
  if (metric === 'temperature' && (unit === '°F' || unit === 'F')) {
    value = Math.round(((value - 32) * (5 / 9)) * 100) / 100;
    unit = '°C';
  } else if (metric === 'temperature' && (unit === 'C' || unit === 'degC')) {
    unit = '°C';
  }
  if (metric === 'hrv' && unit === 's') {
    value = Math.round(value * 1000 * 10) / 10;
    unit = 'ms';
  }
  if (metric === 'weight' && (unit === 'lb' || unit === 'lbs')) {
    value = Math.round(value * 0.45359237 * 100) / 100;
    unit = 'kg';
  }
  if (metric === 'blood_glucose' && unit === 'mmol/L') {
    value = Math.round(value * 18.0182 * 10) / 10;
    unit = 'mg/dL';
  }
  if (metric === 'sleep' && unit === 'hours') {
    value = Math.round(value * 60);
    unit = 'minutes';
  } else if (metric === 'sleep' && unit === 'min') {
    unit = 'minutes';
  }

  if (value < rule.minimum || value > rule.maximum) {
    validationError('sample value is outside the accepted range',
      [{ field: `${fieldPrefix}.value`, message: `Use a number from ${rule.minimum} to ${rule.maximum}.` }]);
  }

  const timestamp = Date.parse(recordedAt);
  if (Number.isNaN(timestamp) || timestamp > Date.now() + FUTURE_TOLERANCE_MS) {
    validationError('recordedAt must be a valid non-future ISO date',
      [{ field: `${fieldPrefix}.recordedAt`, message: 'Use an ISO-8601 timestamp no more than five minutes in the future.' }]);
  }

  const deviceId = sample.deviceId
    ? requireText(sample.deviceId, `${fieldPrefix}.deviceId`, { maxLength: 255 })
    : null;

  const rawAgg = sample.aggregation;
  const aggregation = typeof rawAgg === 'string' && ['daily_total', 'interval', 'instant', 'total', 'average', 'latest'].includes(rawAgg)
    ? rawAgg
    : (['steps', 'calories', 'distance'].includes(metric) && (externalId.includes('-today-') || externalId.includes('-history-') || externalId.includes('steps-today') || externalId.includes('steps-history')) ? 'daily_total' : null);

  const metadata = sample.metadata && typeof sample.metadata === 'object' && !Array.isArray(sample.metadata)
    ? sample.metadata
    : null;

  return {
    provider,
    metric,
    externalId,
    recordedAt: new Date(timestamp).toISOString(),
    unit,
    value,
    deviceId,
    ...(aggregation ? { aggregation } : {}),
    ...(metadata ? { metadata } : {}),
  };
}

export { HEALTH_METRICS, PHONE_PROVIDERS, ALL_PROVIDERS, FUTURE_TOLERANCE_MS };
