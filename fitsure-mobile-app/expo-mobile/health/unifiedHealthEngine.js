// Unified Health Data Engine
// Normalizes raw readings from BLE GATT, Health Connect, Apple HealthKit, Phone Pedometer,
// and Cloud OAuth providers into FitSure's canonical backend sample format.

export const CANONICAL_METRICS = {
  heart_rate: { unit: 'bpm', min: 20, max: 260, aggregation: 'instant' },
  resting_heart_rate: { unit: 'bpm', min: 20, max: 220, aggregation: 'instant' },
  spo2: { unit: '%', min: 50, max: 100, aggregation: 'instant' },
  hrv: { unit: 'ms', min: 1, max: 500, aggregation: 'instant' },
  steps: { unit: 'count', min: 0, max: 100_000, aggregation: 'interval' },
  calories: { unit: 'kcal', min: 0, max: 20_000, aggregation: 'interval' },
  sleep: { unit: 'minutes', min: 0, max: 1440, aggregation: 'interval' },
  respiratory_rate: { unit: 'count/min', min: 4, max: 60, aggregation: 'instant' },
  temperature: { unit: '°C', min: 30, max: 45, aggregation: 'instant' },
  blood_pressure_systolic: { unit: 'mmHg', min: 40, max: 300, aggregation: 'instant' },
  blood_pressure_diastolic: { unit: 'mmHg', min: 30, max: 200, aggregation: 'instant' },
  blood_glucose: { unit: 'mg/dL', min: 20, max: 1000, aggregation: 'instant' },
  distance: { unit: 'm', min: 0, max: 500_000, aggregation: 'interval' },
  weight: { unit: 'kg', min: 1, max: 500, aggregation: 'instant' },
};

const METRIC_ALIASES = {
  step_count: 'steps',
  oxygen_saturation: 'spo2',
  blood_oxygen: 'spo2',
  heart_rate_variability: 'hrv',
  heart_rate_variability_sdnn: 'hrv',
  heart_rate_variability_rmssd: 'hrv',
  active_calories: 'calories',
  active_energy_burned: 'calories',
  body_temperature: 'temperature',
  skin_temperature: 'temperature',
  body_weight: 'weight',
  glucose: 'blood_glucose',
};

export function normalizeUnifiedSample(raw = {}) {
  const rawMetric = String(raw.metric || '').trim().toLowerCase();
  const metric = METRIC_ALIASES[rawMetric] || rawMetric;
  const spec = CANONICAL_METRICS[metric];
  if (!spec) return null;

  let value = Number(raw.value);
  if (!Number.isFinite(value)) return null;

  let unit = String(raw.unit || spec.unit).trim();

  // Unit conversions into canonical units
  if (metric === 'spo2' && value > 0 && value <= 1) {
    value = Math.round(value * 100);
    unit = '%';
  } else if (metric === 'spo2' && unit === 'percent') {
    unit = '%';
  }
  if (metric === 'temperature' && (unit === '°F' || unit === 'F' || unit === 'degF')) {
    value = Math.round(((value - 32) * (5 / 9)) * 100) / 100;
    unit = '°C';
  } else if (metric === 'temperature' && (unit === 'C' || unit === 'degC')) {
    unit = '°C';
  }
  if (metric === 'hrv' && (unit === 's' || unit === 'sec' || unit === 'seconds')) {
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
  if (metric === 'distance' && unit === 'km') {
    value = Math.round(value * 1000);
    unit = 'm';
  }
  if (metric === 'steps' && unit === 'steps') {
    unit = 'count';
  }
  if (metric === 'sleep' && unit === 'hours') {
    value = Math.round(value * 60);
    unit = 'minutes';
  } else if (metric === 'sleep' && unit === 'min') {
    unit = 'minutes';
  }
  if (metric === 'respiratory_rate' && unit === 'br/min') {
    unit = 'count/min';
  }

  if (value < spec.min || value > spec.max) return null;

  const tsMs = raw.recordedAt ? Date.parse(raw.recordedAt) : (raw.ts ? Number(raw.ts) : Date.now());
  if (!Number.isFinite(tsMs)) return null;
  const recordedAt = new Date(tsMs).toISOString();

  const provider = String(raw.provider || 'ble_watch').trim().toLowerCase();
  const deviceKey = raw.deviceId ? String(raw.deviceId).replace(/[^a-zA-Z0-9_-]/g, '') : 'na';
  const externalId = raw.externalId
    ? String(raw.externalId).slice(0, 255)
    : `${provider}-${deviceKey}-${metric}-${recordedAt.replace(/[:.]/g, '-')}`;

  return {
    provider,
    metric,
    externalId,
    value: Math.round(value * 1000) / 1000,
    unit: spec.unit,
    aggregation: raw.aggregation || spec.aggregation,
    recordedAt,
    ...(raw.deviceId ? { deviceId: String(raw.deviceId) } : {}),
    ...(raw.metadata && typeof raw.metadata === 'object' ? { metadata: raw.metadata } : {}),
  };
}

export function buildBleUnifiedSample({
  deviceId,
  deviceName = null,
  manufacturer = null,
  characteristicUuid = null,
  metric,
  value,
  unit,
  ts = Date.now(),
  slotMs = null,
}) {
  const cleanId = String(deviceId || 'ble').replace(/[^a-zA-Z0-9]/g, '');
  const slot = slotMs ? Math.floor(ts / slotMs) : new Date(ts).toISOString().replace(/[:.]/g, '-');
  return normalizeUnifiedSample({
    provider: 'ble_watch',
    metric,
    value,
    unit,
    recordedAt: new Date(ts).toISOString(),
    deviceId: String(deviceId || ''),
    externalId: `ble-${cleanId}-${metric}-${slot}`,
    metadata: {
      source: 'ble_gatt',
      ...(deviceName ? { deviceName } : {}),
      ...(manufacturer ? { manufacturer } : {}),
      ...(characteristicUuid ? { characteristicUuid } : {}),
    },
  });
}
