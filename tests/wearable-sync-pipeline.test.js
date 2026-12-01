import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createTestEnv } from './helpers/harness.js';
import {
  GATT_SERVICES,
  computeRmssdMs,
  decodeSfloat16,
  inspectGattCapabilities,
  parseBatteryLevel,
  parseBloodPressureMeasurement,
  parseGlucoseMeasurement,
  parseHeartRateMeasurement,
  parsePulseOximeterMeasurement,
  parseTemperatureMeasurement,
  parseWeightMeasurement,
} from '../fitsure-mobile-app/expo-mobile/health/gattParser.js';
import {
  MANUFACTURER_ADAPTERS,
  identifyManufacturer,
} from '../fitsure-mobile-app/expo-mobile/health/manufacturerAdapters.js';
import {
  buildBleUnifiedSample,
  normalizeUnifiedSample,
} from '../fitsure-mobile-app/expo-mobile/health/unifiedHealthEngine.js';
import {
  decodeManufacturerData,
  isGenericBleName,
  resolveBleDisplayName,
} from '../fitsure-mobile-app/expo-mobile/health/bleDeviceName.js';

const b64 = (bytes) => Buffer.from(bytes).toString('base64');

describe('Universal Wearable GATT Parser, Adapters & Unified Health Engine', () => {
  it('parses 8-bit & 16-bit Heart Rate (0x2A37) with Energy Expended and RR intervals (RMSSD HRV)', () => {
    // flags: 0x1E = 8-bit HR (0), sensor contact supported+detected (0x06), energy (0x08), RR (0x10)
    // bpm=72, energy=250 kJ (0xFA,0x00), RR1=820/1024s (~801ms -> 820=0x34,0x03), RR2=860/1024s (~840ms -> 860=0x5C,0x03)
    const hr8 = parseHeartRateMeasurement(b64([0x1e, 72, 0xfa, 0x00, 0x34, 0x03, 0x5c, 0x03]));
    assert.equal(hr8.bpm, 72);
    assert.equal(hr8.contactDetected, true);
    assert.equal(hr8.energyExpendedKj, 250);
    assert.equal(hr8.rrIntervalsMs.length, 2);
    assert.equal(hr8.hrvMs, Math.round(Math.abs(hr8.rrIntervalsMs[1] - hr8.rrIntervalsMs[0]) * 10) / 10);

    // flags: 0x01 = 16-bit HR (210 bpm = 0xD2, 0x00)
    const hr16 = parseHeartRateMeasurement(b64([0x01, 0xd2, 0x00]));
    assert.equal(hr16.bpm, 210);
    assert.equal(hr16.contactDetected, null);

    // Reject implausible / truncated packets
    assert.equal(parseHeartRateMeasurement(b64([0x00])), null);
    assert.equal(parseHeartRateMeasurement(b64([0x00, 10])), null);
    assert.equal(parseHeartRateMeasurement(b64([0x01, 0x90, 0x01])), null); // 400 bpm
  });

  it('computes RMSSD HRV cleanly and skips invalid RR outliers', () => {
    const rmssd = computeRmssdMs([800, 820, 790, 810]);
    assert.ok(rmssd > 15 && rmssd < 35);
    assert.equal(computeRmssdMs([800]), null);
  });

  it('parses Pulse Oximeter (0x2A5E / 0x2A5F) and rejects IEEE-11073 NaN/NRes sentinels', () => {
    // SFLOAT(98, exp 0) = 0x0062 -> [0x62, 0x00]; SFLOAT(74, exp 0) = 0x004A -> [0x4A, 0x00]
    const plx = parsePulseOximeterMeasurement(b64([0x00, 0x62, 0x00, 0x4a, 0x00]), { continuous: true });
    assert.equal(plx.percent, 98);
    assert.equal(plx.pulseRate, 74);
    assert.equal(plx.continuous, true);

    // IEEE-11073 NaN (0x07FF) for SpO2 and NRes (0x0800) for PR must yield null
    assert.equal(decodeSfloat16(0xff, 0x07), null);
    assert.equal(decodeSfloat16(0x00, 0x08), null);
    assert.equal(parsePulseOximeterMeasurement(b64([0x00, 0xff, 0x07, 0x00, 0x08])), null);
  });

  it('parses Thermometer (0x2A1C), Blood Pressure (0x2A35), Glucose (0x2A18), Weight (0x2A9D), and Battery (0x2A19)', () => {
    // Thermometer: flags=0x00 (°C), mantissa=371 (0x73,0x01,0x00), exp=-1 (0xFF) => 37.1 °C
    const tempC = parseTemperatureMeasurement(b64([0x00, 0x73, 0x01, 0x00, 0xff]));
    assert.equal(tempC.celsius, 37.1);

    // Thermometer: flags=0x01 (°F), mantissa=986 (0xDA,0x03,0x00), exp=-1 (0xFF) => 98.6 °F = 37.0 °C
    const tempF = parseTemperatureMeasurement(b64([0x01, 0xda, 0x03, 0x00, 0xff]));
    assert.equal(tempF.celsius, 37);

    // Blood Pressure: flags=0x04 (mmHg, hasPulse=true), sys=122 (0x7A,0x00), dia=81 (0x51,0x00), map=95 (0x5F,0x00), pulse=68 (0x44,0x00)
    const bp = parseBloodPressureMeasurement(b64([0x04, 0x7a, 0x00, 0x51, 0x00, 0x5f, 0x00, 0x44, 0x00]));
    assert.equal(bp.systolic, 122);
    assert.equal(bp.diastolic, 81);
    assert.equal(bp.pulseRate, 68);

    // Glucose: flags=0x02 (hasConcentration, kg/L), SFLOAT(105 * 10^-5 = 105 exp=-5 -> raw = 0xB069 => [0x69, 0xB0]) => 105 mg/dL
    const glu = parseGlucoseMeasurement(b64([0x02, 0x01, 0x00, 0xea, 0x07, 1, 1, 12, 0, 0, 0x69, 0xb0]));
    assert.equal(glu.mgDl, 105);

    // Weight: flags=0x00 (kg, 0.005 resolution), 70.00 kg => 14000 (0xB0, 0x36)
    const wt = parseWeightMeasurement(b64([0x00, 0xb0, 0x36]));
    assert.equal(wt.kg, 70);

    // Battery: 87%
    assert.equal(parseBatteryLevel(b64([87])), 87);
  });

  it('inspects GATT capabilities accurately without assuming every watch supports HR or SpO2', () => {
    const standardWatch = inspectGattCapabilities([
      { service: GATT_SERVICES.GENERIC_ACCESS },
      { service: GATT_SERVICES.DEVICE_INFO },
      { service: GATT_SERVICES.HEART_RATE },
      { service: GATT_SERVICES.PULSE_OXIMETER },
      { service: GATT_SERVICES.BATTERY },
    ]);
    assert.equal(standardWatch.proprietaryOnly, false);
    assert.deepEqual(standardWatch.supportedMetrics.sort(), ['heart_rate', 'spo2']);

    const proprietaryWatch = inspectGattCapabilities([
      { service: GATT_SERVICES.GENERIC_ACCESS },
      { service: GATT_SERVICES.DEVICE_INFO },
      { service: 'fee7' },
    ]);
    assert.equal(proprietaryWatch.proprietaryOnly, true);
    assert.equal(proprietaryWatch.supportedMetrics.length, 0);
  });

  it('identifies all 11 supported wearable manufacturers and gives accurate integration paths', () => {
    assert.equal(MANUFACTURER_ADAPTERS.length, 11);
    const cases = [
      ['Samsung Galaxy Watch 6', 'samsung', 'health_connect', false],
      ['Noise ColorFit Pro 5', 'noise', 'health_connect', false],
      ['boAt Wave Call 2', 'boat', 'health_connect', false],
      ['Fire-Boltt Phoenix', 'fire_boltt', 'health_connect', false],
      ['Apple Watch Series 9', 'apple_watch', 'apple_health', false],
      ['Garmin Forerunner 265', 'garmin', 'oauth', true],
      ['Fitbit Charge 6', 'fitbit', 'oauth', false],
      ['Oura Ring Gen 4', 'oura', 'oauth', false],
      ['Ultrahuman Ring AIR', 'ultrahuman', 'oauth', false],
      ['WHOOP 4.0', 'whoop', 'oauth', true],
      ['Polar H10', 'polar', 'ble_watch', true],
    ];
    for (const [name, expectedId, expectedPath, expectedDirectBle] of cases) {
      const mfr = identifyManufacturer({ name, capabilities: { proprietaryOnly: !expectedDirectBle } });
      assert.equal(mfr.id, expectedId, `Expected ${name} -> ${expectedId}`);
      assert.equal(mfr.primaryIntegration, expectedPath);
      assert.equal(mfr.directBleSupported, expectedDirectBle);
    }
  });

  it('normalizes multi-source units into FitSure unified schema and drops fake/implausible values', () => {
    assert.equal(normalizeUnifiedSample({ metric: 'oxygen_saturation', value: 0.98, unit: '%' }).value, 98);
    assert.equal(normalizeUnifiedSample({ metric: 'body_temperature', value: 98.6, unit: '°F' }).value, 37);
    assert.equal(normalizeUnifiedSample({ metric: 'weight', value: 154.32, unit: 'lb' }).unit, 'kg');
    assert.equal(normalizeUnifiedSample({ metric: 'heart_rate', value: 999, unit: 'bpm' }), null);

    const bleSample = buildBleUnifiedSample({
      deviceId: 'AA:BB:CC:DD:EE:FF',
      deviceName: 'Polar H10',
      manufacturer: 'Polar',
      characteristicUuid: '00002a37-0000-1000-8000-00805f9b34fb',
      metric: 'heart_rate',
      value: 68,
      unit: 'bpm',
      ts: 1700000000000,
    });
    assert.equal(bleSample.provider, 'ble_watch');
    assert.equal(bleSample.value, 68);
    assert.equal(bleSample.metadata.manufacturer, 'Polar');
  });
});

describe('Wearable Sync Backend API & PostgreSQL Synchronization E2E', () => {
  let env;
  let member;
  let token;

  before(async () => {
    env = await createTestEnv();
    const u = await env.createUser({ name: 'Wearable Sync Tester' });
    member = u.signup.body.member;
    token = u.token;
  });

  after(async () => {
    if (member?.id && env?.pool) {
      await env.pool.query('DELETE FROM members WHERE id = $1', [member.id]).catch(() => {});
    }
    await env.close();
  });

  it('registers BLE watch capabilities, syncs multi-metric readings, prevents duplicates, and serves dashboard/timeseries', async () => {
    // 1. Register connected BLE watch with discovered GATT metrics
    const watchRes = await env.api('PUT', '/me/devices/watch', token, {
      name: 'Polar H10',
      bleId: 'AA:BB:CC:DD:EE:FF',
      batteryPct: 91,
      heartRate: true,
      metrics: ['heart_rate', 'hrv', 'spo2', 'temperature'],
      manufacturer: 'Polar',
      firmware: '3.2.0',
    });
    assert.equal(watchRes.status, 200);
    assert.equal(watchRes.body.device.provider, 'ble_watch');
    assert.deepEqual(watchRes.body.device.metrics.sort(), ['heart_rate', 'hrv', 'spo2', 'temperature']);

    // 2. Sync BLE + phone SDK normalized readings using Idempotency-Key
    const nowIso = new Date(env.now.getTime() - 60_000).toISOString();
    const idemKey = `sync-${crypto.randomUUID()}`;
    const payload = {
      samples: [
        {
          provider: 'ble_watch',
          metric: 'heart_rate',
          externalId: `ble-hr-${Date.now()}`,
          value: 67,
          unit: 'bpm',
          aggregation: 'instant',
          recordedAt: nowIso,
          deviceId: 'AA:BB:CC:DD:EE:FF',
          metadata: { source: 'ble_gatt', manufacturer: 'Polar' },
        },
        {
          provider: 'ble_watch',
          metric: 'hrv',
          externalId: `ble-hrv-${Date.now()}`,
          value: 44.5,
          unit: 'ms',
          aggregation: 'instant',
          recordedAt: nowIso,
        },
        {
          provider: 'ble_watch',
          metric: 'spo2',
          externalId: `ble-spo2-${Date.now()}`,
          value: 0.98, // fractional SpO2 auto-normalized to 98%
          unit: '%',
          aggregation: 'instant',
          recordedAt: nowIso,
        },
        {
          provider: 'ble_watch',
          metric: 'temperature',
          externalId: `ble-temp-${Date.now()}`,
          value: 98.6, // °F auto-normalized to 37 °C
          unit: '°F',
          aggregation: 'instant',
          recordedAt: nowIso,
        },
      ],
    };

    const syncRes = await fetch(`${env.base}/me/phone-health/sync`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idemKey,
      },
      body: JSON.stringify(payload),
    });
    const syncBody = await syncRes.json();
    assert.equal(syncRes.status, 200);
    assert.equal(syncBody.accepted, 4);

    // 3. Replaying same batch with new Idempotency-Key detects duplicates via unique index
    const replayRes = await env.api('POST', '/me/phone-health/sync', token, payload);
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.body.accepted, 0);
    assert.equal(replayRes.body.duplicates, 4);

    // 4. Verify wearable_links preserved connection_type='ble' and updated last_data_at
    const linkRow = await env.pool.query(
      `SELECT connection_type, last_data_at, metrics_provided FROM wearable_links WHERE member_id = $1 AND provider = 'ble_watch'`,
      [member.id],
    );
    assert.equal(linkRow.rows[0].connection_type, 'ble');
    assert.ok(linkRow.rows[0].last_data_at);

    // 5. Verify normalized metrics saved accurately in PostgreSQL timeseries & surfaced by /me/vitals
    const vitalsRes = await env.api('GET', '/me/vitals', token);
    assert.equal(vitalsRes.status, 200);
    assert.equal(vitalsRes.body.watch.restingHeartRate.value, 67);
    assert.equal(vitalsRes.body.watch.spo2.value, 98);
    assert.equal(vitalsRes.body.watch.hrv.value, 45);
    assert.equal(vitalsRes.body.watch.temperature.value, 37);

    // 6. Verify /wearables/providers includes Indian & global consumer brands
    const providersRes = await env.api('GET', '/wearables/providers', token);
    assert.equal(providersRes.status, 200);
    const ids = new Set((providersRes.body.data || providersRes.body.providers || []).map((p) => p.id || p.provider));
    for (const brand of ['garmin', 'oura', 'whoop', 'fitbit', 'polar', 'ultrahuman', 'samsung_health', 'apple_watch', 'noise', 'boat', 'fire_boltt']) {
      assert.ok(ids.has(brand), `Expected provider ${brand} in catalog`);
    }
  });

  it('resolves real BLE watch names over generic cached names and decodes BT SIG manufacturer IDs', () => {
    // 1. Generic OS-cached d.name="Watch" is overridden by scan-response localName or bonded alias
    const r1 = resolveBleDisplayName({
      id: 'AA:BB:CC:DD:4E:11',
      name: 'Watch',
      localName: 'FitPass Pro 2',
    });
    assert.equal(r1.name, 'FitPass Pro 2');
    assert.equal(r1.isGeneric, false);
    assert.equal(r1.macSuffix, '4E:11');

    // 2. Android Settings alias overrides everything else
    const r2 = resolveBleDisplayName({
      id: 'AA:BB:CC:DD:7A:2C',
      name: 'Watch',
      localName: 'FB BSW053',
      bondedAlias: 'My Fire-Boltt Watch',
    });
    assert.equal(r2.name, 'My Fire-Boltt Watch');

    // 3. When only generic "Watch" is advertised, BT SIG company ID enriches it cleanly
    const samsungMfr = b64([0x75, 0x00, 0x42, 0x04]); // 0x0075 Samsung LE
    const decoded = decodeManufacturerData(samsungMfr);
    assert.equal(decoded.brand, 'Samsung');
    assert.equal(decoded.companyHex, '0x0075');

    const r3 = resolveBleDisplayName({
      id: '11:22:33:44:55:66',
      name: 'Watch',
      manufacturerData: samsungMfr,
    });
    assert.equal(r3.name, 'Watch (Samsung)');
    assert.equal(r3.manufacturerHint, 'Samsung');
    assert.equal(isGenericBleName('Watch'), true);
    assert.equal(isGenericBleName('FitPass Pro 2'), false);
  });
});
