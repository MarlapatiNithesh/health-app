// Bluetooth SIG Standard GATT Service & Characteristic UUIDs and Binary Decoders
// All UUIDs and characteristic structures strictly follow Bluetooth SIG GATT Specifications.

export const GATT_SERVICES = {
  GENERIC_ACCESS: '00001800-0000-1000-8000-00805f9b34fb',
  DEVICE_INFO: '0000180a-0000-1000-8000-00805f9b34fb',
  HEART_RATE: '0000180d-0000-1000-8000-00805f9b34fb',
  BATTERY: '0000180f-0000-1000-8000-00805f9b34fb',
  HEALTH_THERMOMETER: '00001809-0000-1000-8000-00805f9b34fb',
  BLOOD_PRESSURE: '00001810-0000-1000-8000-00805f9b34fb',
  GLUCOSE: '00001808-0000-1000-8000-00805f9b34fb',
  RUNNING_SPEED_CADENCE: '00001814-0000-1000-8000-00805f9b34fb',
  WEIGHT_SCALE: '0000181d-0000-1000-8000-00805f9b34fb',
  PULSE_OXIMETER: '00001822-0000-1000-8000-00805f9b34fb',
};

export const GATT_CHARACTERISTICS = {
  DEVICE_NAME: '00002a00-0000-1000-8000-00805f9b34fb',
  SERIAL_NUMBER: '00002a25-0000-1000-8000-00805f9b34fb',
  FIRMWARE_REVISION: '00002a26-0000-1000-8000-00805f9b34fb',
  HARDWARE_REVISION: '00002a27-0000-1000-8000-00805f9b34fb',
  MODEL_NUMBER: '00002a24-0000-1000-8000-00805f9b34fb',
  MANUFACTURER_NAME: '00002a29-0000-1000-8000-00805f9b34fb',
  HEART_RATE_MEASUREMENT: '00002a37-0000-1000-8000-00805f9b34fb',
  BODY_SENSOR_LOCATION: '00002a38-0000-1000-8000-00805f9b34fb',
  BATTERY_LEVEL: '00002a19-0000-1000-8000-00805f9b34fb',
  TEMPERATURE_MEASUREMENT: '00002a1c-0000-1000-8000-00805f9b34fb',
  INTERMEDIATE_TEMPERATURE: '00002a1e-0000-1000-8000-00805f9b34fb',
  BLOOD_PRESSURE_MEASUREMENT: '00002a35-0000-1000-8000-00805f9b34fb',
  GLUCOSE_MEASUREMENT: '00002a18-0000-1000-8000-00805f9b34fb',
  RSC_MEASUREMENT: '00002a53-0000-1000-8000-00805f9b34fb',
  WEIGHT_MEASUREMENT: '00002a9d-0000-1000-8000-00805f9b34fb',
  PLX_SPOT_CHECK: '00002a5e-0000-1000-8000-00805f9b34fb',
  PLX_CONTINUOUS: '00002a5f-0000-1000-8000-00805f9b34fb',
  PLX_FEATURES: '00002a60-0000-1000-8000-00805f9b34fb',
};

export function shortUuid(uuid) {
  const s = String(uuid || '').toLowerCase().trim();
  if (s.length === 4) return s;
  const m = s.match(/^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/);
  return m ? m[1] : s;
}

export function matchesUuid(uuid, shortHex) {
  const s = shortUuid(uuid);
  return s === String(shortHex || '').toLowerCase();
}

export function toByteArray(input) {
  if (!input) return new Uint8Array(0);
  if (input instanceof Uint8Array) return input;
  if (Array.isArray(input)) return Uint8Array.from(input);
  if (typeof input === 'string') {
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(input, 'base64'));
    }
    const binary = atob(input);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  }
  return new Uint8Array(0);
}

function readUInt16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

/**
 * IEEE-11073 16-bit SFLOAT decoder (used by Pulse Oximeter, Blood Pressure, Glucose).
 * Special sentinel values (NaN=0x07FF, NRes=0x0800, +INF=0x07FE, -INF=0x0802, RFU=0x0801) return null.
 */
export function decodeSfloat16(lo, hi) {
  const raw = lo | (hi << 8);
  if (raw === 0x07ff || raw === 0x0800 || raw === 0x07fe || raw === 0x0801 || raw === 0x0802) {
    return null;
  }
  let mantissa = raw & 0x0fff;
  if (mantissa >= 0x0800) mantissa -= 0x1000;
  let exponent = (raw >> 12) & 0x0f;
  if (exponent >= 0x08) exponent -= 0x10;
  const val = mantissa * (10 ** exponent);
  return Number.isFinite(val) ? val : null;
}

/**
 * IEEE-11073 32-bit FLOAT decoder (used by Health Thermometer 0x2A1C).
 */
export function decodeFloat32(bytes, offset = 0) {
  if (bytes.length < offset + 4) return null;
  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  const b2 = bytes[offset + 2];
  const b3 = bytes[offset + 3];
  const raw24 = b0 | (b1 << 8) | (b2 << 16);
  if (raw24 === 0x7fffff || raw24 === 0x800000 || raw24 === 0x7ffffe || raw24 === 0x800001 || raw24 === 0x800002) {
    return null;
  }
  let mantissa = raw24;
  if (mantissa >= 0x800000) mantissa -= 0x1000000;
  const exponent = b3 >= 128 ? b3 - 256 : b3;
  const val = mantissa * (10 ** exponent);
  return Number.isFinite(val) ? val : null;
}

/**
 * Computes RMSSD (Root Mean Square of Successive Differences) in ms from RR intervals.
 */
export function computeRmssdMs(rrIntervalsMs = []) {
  const valid = rrIntervalsMs.filter((v) => Number.isFinite(v) && v >= 300 && v <= 2000);
  if (valid.length < 2) return null;
  let sumSq = 0;
  for (let i = 1; i < valid.length; i += 1) {
    const diff = valid[i] - valid[i - 1];
    sumSq += diff * diff;
  }
  const rmssd = Math.sqrt(sumSq / (valid.length - 1));
  return Number.isFinite(rmssd) && rmssd >= 1 && rmssd <= 500 ? Math.round(rmssd * 10) / 10 : null;
}

/**
 * Heart Rate Measurement (0x2A37) parser per Bluetooth SIG HRS 1.0 spec.
 */
export function parseHeartRateMeasurement(raw) {
  const b = toByteArray(raw);
  if (b.length < 2) return null;

  const flags = b[0];
  const is16Bit = (flags & 0x01) !== 0;
  const contactSupported = (flags & 0x04) !== 0;
  const contactDetected = contactSupported ? (flags & 0x02) !== 0 : null;
  const hasEnergyExpended = (flags & 0x08) !== 0;
  const hasRrIntervals = (flags & 0x10) !== 0;

  let offset = 1;
  if (is16Bit) {
    if (b.length < offset + 2) return null;
  } else if (b.length < offset + 1) {
    return null;
  }

  const bpm = is16Bit ? readUInt16LE(b, offset) : b[offset];
  offset += is16Bit ? 2 : 1;

  if (!Number.isFinite(bpm) || bpm < 20 || bpm > 260) return null;

  let energyExpendedKj = null;
  if (hasEnergyExpended && b.length >= offset + 2) {
    energyExpendedKj = readUInt16LE(b, offset);
    offset += 2;
  }

  const rrIntervalsMs = [];
  if (hasRrIntervals) {
    while (offset + 1 < b.length) {
      const rrRaw = readUInt16LE(b, offset);
      offset += 2;
      const ms = Math.round((rrRaw * 1000) / 1024);
      if (ms >= 250 && ms <= 2500) rrIntervalsMs.push(ms);
    }
  }

  const hrvMs = computeRmssdMs(rrIntervalsMs);

  return {
    bpm,
    contactDetected,
    energyExpendedKj,
    rrIntervalsMs,
    hrvMs,
    ts: Date.now(),
  };
}

/**
 * Pulse Oximeter Spot-Check (0x2A5E) & Continuous Measurement (0x2A5F) parser.
 */
export function parsePulseOximeterMeasurement(raw, { continuous = false } = {}) {
  const b = toByteArray(raw);
  if (b.length < 5) return null;

  const flags = b[0];
  const spo2Raw = decodeSfloat16(b[1], b[2]);
  const prRaw = decodeSfloat16(b[3], b[4]);

  const spo2 = spo2Raw != null ? Math.round(spo2Raw * 10) / 10 : null;
  const pulseRate = prRaw != null ? Math.round(prRaw) : null;

  const validSpo2 = spo2 != null && spo2 >= 50 && spo2 <= 100 ? Math.round(spo2) : null;
  const validPr = pulseRate != null && pulseRate >= 20 && pulseRate <= 260 ? pulseRate : null;

  if (validSpo2 == null && validPr == null) return null;

  return {
    percent: validSpo2,
    pulseRate: validPr,
    continuous,
    flags,
    ts: Date.now(),
  };
}

/**
 * Health Thermometer Measurement (0x2A1C / 0x2A1E) parser.
 */
export function parseTemperatureMeasurement(raw) {
  const b = toByteArray(raw);
  if (b.length < 5) return null;
  const flags = b[0];
  const isFahrenheit = (flags & 0x01) !== 0;
  const val = decodeFloat32(b, 1);
  if (val == null) return null;
  const celsius = isFahrenheit ? (val - 32) * (5 / 9) : val;
  if (!Number.isFinite(celsius) || celsius < 30 || celsius > 45) return null;
  return {
    celsius: Math.round(celsius * 100) / 100,
    ts: Date.now(),
  };
}

/**
 * Blood Pressure Measurement (0x2A35) parser.
 */
export function parseBloodPressureMeasurement(raw) {
  const b = toByteArray(raw);
  if (b.length < 7) return null;
  const flags = b[0];
  const isKpa = (flags & 0x01) !== 0;
  const hasTimestamp = (flags & 0x02) !== 0;
  const hasPulse = (flags & 0x04) !== 0;

  let sys = decodeSfloat16(b[1], b[2]);
  let dia = decodeSfloat16(b[3], b[4]);
  let map = decodeSfloat16(b[5], b[6]);
  if (sys == null || dia == null) return null;

  if (isKpa) {
    sys *= 7.50062;
    dia *= 7.50062;
    if (map != null) map *= 7.50062;
  }

  let offset = 7;
  if (hasTimestamp) offset += 7;
  let pulseRate = null;
  if (hasPulse && b.length >= offset + 2) {
    const pr = decodeSfloat16(b[offset], b[offset + 1]);
    if (pr != null && pr >= 20 && pr <= 260) pulseRate = Math.round(pr);
  }

  const systolic = Math.round(sys);
  const diastolic = Math.round(dia);
  if (systolic < 40 || systolic > 300 || diastolic < 30 || diastolic > 200) return null;

  return {
    systolic,
    diastolic,
    meanArterialPressure: map != null ? Math.round(map) : null,
    pulseRate,
    ts: Date.now(),
  };
}

/**
 * Glucose Measurement (0x2A18) parser.
 */
export function parseGlucoseMeasurement(raw) {
  const b = toByteArray(raw);
  if (b.length < 10) return null;
  const flags = b[0];
  const hasTimeOffset = (flags & 0x01) !== 0;
  const hasConcentration = (flags & 0x02) !== 0;
  const isMolPerL = (flags & 0x04) !== 0;
  if (!hasConcentration) return null;

  let offset = 10; // flags(1) + seq(2) + baseTime(7)
  if (hasTimeOffset) offset += 2;
  if (b.length < offset + 2) return null;

  const conc = decodeSfloat16(b[offset], b[offset + 1]);
  if (conc == null) return null;

  // Bluetooth SIG Glucose unit:
  // isMolPerL=false -> kg/L -> mg/dL = kg/L * 100,000
  // isMolPerL=true  -> mol/L -> mmol/L = mol/L * 1000 -> mg/dL = mmol/L * 18.0182
  const mgDl = isMolPerL ? (conc * 1000 * 18.0182) : (conc * 100_000);
  const rounded = Math.round(mgDl * 10) / 10;
  if (!Number.isFinite(rounded) || rounded < 20 || rounded > 1000) return null;

  return { mgDl: rounded, ts: Date.now() };
}

/**
 * Weight Scale Measurement (0x2A9D) parser.
 */
export function parseWeightMeasurement(raw) {
  const b = toByteArray(raw);
  if (b.length < 3) return null;
  const flags = b[0];
  const isImperial = (flags & 0x01) !== 0;
  const rawWeight = readUInt16LE(b, 1);
  const kg = isImperial ? (rawWeight * 0.01) * 0.45359237 : rawWeight * 0.005;
  const rounded = Math.round(kg * 100) / 100;
  if (!Number.isFinite(rounded) || rounded < 1 || rounded > 500) return null;
  return { kg: rounded, ts: Date.now() };
}

export function parseBatteryLevel(raw) {
  const b = toByteArray(raw);
  if (b.length < 1) return null;
  const pct = b[0];
  return pct >= 0 && pct <= 100 ? pct : null;
}

/**
 * Summarizes standard health capabilities discovered on a connected GATT peripheral.
 */
export function inspectGattCapabilities(servicesList = []) {
  const shortIds = new Set();
  for (const s of servicesList) {
    shortIds.add(shortUuid(s?.service || s?.uuid || s));
  }

  const hasHeartRate = shortIds.has('180d');
  const hasSpo2 = shortIds.has('1822');
  const hasBattery = shortIds.has('180f');
  const hasDeviceInfo = shortIds.has('180a');
  const hasThermometer = shortIds.has('1809');
  const hasBloodPressure = shortIds.has('1810');
  const hasGlucose = shortIds.has('1808');
  const hasWeightScale = shortIds.has('181d');
  const hasRunningCadence = shortIds.has('1814');

  const supportedMetrics = [];
  if (hasHeartRate) supportedMetrics.push('heart_rate');
  if (hasSpo2) supportedMetrics.push('spo2');
  if (hasThermometer) supportedMetrics.push('temperature');
  if (hasBloodPressure) supportedMetrics.push('blood_pressure_systolic', 'blood_pressure_diastolic');
  if (hasGlucose) supportedMetrics.push('blood_glucose');
  if (hasWeightScale) supportedMetrics.push('weight');
  if (hasRunningCadence) supportedMetrics.push('steps', 'distance');

  const standardHealthServiceCount = [
    hasHeartRate,
    hasSpo2,
    hasThermometer,
    hasBloodPressure,
    hasGlucose,
    hasWeightScale,
    hasRunningCadence,
  ].filter(Boolean).length;

  return {
    hasHeartRate,
    hasSpo2,
    hasBattery,
    hasDeviceInfo,
    hasThermometer,
    hasBloodPressure,
    hasGlucose,
    hasWeightScale,
    hasRunningCadence,
    supportedMetrics,
    standardHealthServiceCount,
    proprietaryOnly: standardHealthServiceCount === 0,
    standardServiceIds: Array.from(shortIds).filter((id) => id.length === 4),
  };
}
