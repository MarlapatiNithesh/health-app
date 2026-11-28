import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createTestEnv } from './helpers/harness.js';

describe('Phone Health Sync, Wearable XML/SDK & PostgreSQL Wellness E2E', () => {
  let env;
  let member;
  let token;

  before(async () => {
    env = await createTestEnv();
    const u = await env.createUser({ name: 'Integration Tester' });
    member = u.signup.body.member;
    token = u.token;
  });

  after(async () => {
    if (member?.id && env?.pool) {
      await env.pool.query('DELETE FROM members WHERE id = $1', [member.id]).catch(() => {});
    }
    await env.close();
  });

  const authReq = async (method, path, body, extraHeaders = {}) => {
    const res = await fetch(`${env.base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined && !(typeof body === 'string') && !Buffer.isBuffer(body)
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...extraHeaders,
      },
      body: body === undefined
        ? undefined
        : Buffer.isBuffer(body) || typeof body === 'string'
          ? body
          : JSON.stringify(body),
    });
    const text = await res.text();
    let json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
    return { status: res.status, body: json, headers: res.headers };
  };

  it('persists phone health connection, syncs steps with idempotency, and ingests manual hydration', async () => {
    const putConn = await authReq('PUT', '/v1/me/phone-health/connection', {
      provider: 'health_connect',
      platform: 'android',
      permissions: ['steps', 'heart_rate', 'calories', 'sleep'],
      status: 'connected',
      deviceId: 'pixel-9-pro',
    });
    assert.equal(putConn.status, 200);
    assert.equal(putConn.body.connection.provider, 'health_connect');
    assert.equal(putConn.body.connection.status, 'connected');

    const getConn = await authReq('GET', '/v1/me/phone-health/connection');
    assert.equal(getConn.status, 200);
    assert.equal(getConn.body.connection.deviceId, 'pixel-9-pro');

    const idemKey = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const todayKey = nowIso.split('T')[0];
    const samples = [
      {
        provider: 'health_connect',
        metric: 'steps',
        externalId: `steps-today-${todayKey}`,
        recordedAt: nowIso,
        value: 7420,
        unit: 'count',
        aggregation: 'daily_total',
      },
      {
        provider: 'health_connect',
        metric: 'calories',
        externalId: `cal-today-${todayKey}`,
        recordedAt: nowIso,
        value: 315,
        unit: 'kcal',
        aggregation: 'daily_total',
      },
    ];

    const sync1 = await authReq('POST', '/v1/me/phone-health/sync', { samples }, { 'Idempotency-Key': idemKey });
    assert.equal(sync1.status, 200);
    assert.equal(sync1.body.accepted, 2);

    const syncReplay = await authReq('POST', '/v1/me/phone-health/sync', { samples }, { 'Idempotency-Key': idemKey });
    assert.equal(syncReplay.status, 200);
    assert.equal(syncReplay.body.accepted, 2);

    const manualRes = await authReq('POST', '/v1/me/health/manual', {
      samples: [{
        provider: 'manual',
        externalId: `water-${Date.now()}`,
        metric: 'hydration',
        value: 250,
        unit: 'mL',
        recordedAt: nowIso,
      }],
    });
    assert.equal(manualRes.status, 201);
    assert.equal(manualRes.body.accepted, 1);

    const summary = await authReq('GET', '/wellness/metabolic-summary');
    assert.equal(summary.status, 200);
    assert.equal(summary.body.data.steps, 7420);
    assert.equal(summary.body.data.activeCaloriesBurned, 315);
    assert.equal(summary.body.data.caloriesConsumed, 0);
  });

  it('supports Apple Health XML import, wearable connect/disconnect-all, SDK session/sync, and womens-health', async () => {
    const sampleDate = '2026-04-10 08:30:00 +0530';
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<HealthData>
  <Record type="HKQuantityTypeIdentifierHeartRate" sourceName="Apple Watch" unit="count/min" startDate="${sampleDate}" endDate="${sampleDate}" value="68"/>
  <Record type="HKQuantityTypeIdentifierBloodGlucose" sourceName="Dexcom" unit="mg/dL" startDate="${sampleDate}" endDate="${sampleDate}" value="104"/>
</HealthData>`;

    const xmlRes = await authReq('POST', '/v1/wearables/import/apple/xml?filename=export.xml', xml, {
      'Content-Type': 'application/xml',
    });
    assert.equal(xmlRes.status, 200);
    assert.equal(xmlRes.body.recordsParsed, 2);

    const sdkSess = await authReq('POST', '/v1/wearables/sdk-session', {});
    assert.equal(sdkSess.status, 200);
    assert.ok(sdkSess.body.sessionId);

    const sdkSync = await authReq('POST', '/v1/wearables/sdk-sync', {});
    assert.equal(sdkSync.status, 200);
    assert.equal(sdkSync.body.synced, true);

    const womens = await authReq('GET', '/v1/wearables/womens-health');
    assert.equal(womens.status, 200);
    assert.ok(Array.isArray(womens.body.data));

    const connectManual = await authReq('POST', '/v1/wearables/connections/glucobase_cgm/connect', { direct: true });
    assert.equal(connectManual.status, 200);
    assert.equal(connectManual.body.status, 'connected');

    const discAll = await authReq('DELETE', '/api/wearables/connections');
    assert.equal(discAll.status, 200);
    assert.ok(discAll.body.disconnectedCount >= 1);
  });

  it('persists habits, challenges, points, and rewards directly in PostgreSQL and invalidates cache cleanly', async () => {
    const initialRewards = await authReq('GET', '/wellness/rewards');
    assert.equal(initialRewards.status, 200);
    assert.equal(initialRewards.body.points, 0);

    const createdHabit = await authReq('POST', '/wellness/habits', { name: 'Zone 2 Walk', time: '07:00' });
    assert.equal(createdHabit.status, 201);
    const habitId = createdHabit.body.habit.id;

    // Cache invalidation ensures new habit appears immediately
    const listHabits = await authReq('GET', '/wellness/habits');
    assert.equal(listHabits.status, 200);
    assert.ok(listHabits.body.habits.some((h) => h.id === habitId));

    const toggled = await authReq('POST', `/wellness/habits/${habitId}/toggle`);
    assert.equal(toggled.status, 200);
    assert.equal(toggled.body.pointsAwarded, 25);

    const joined = await authReq('POST', '/wellness/challenges/c2/join');
    assert.equal(joined.status, 200);

    const completed = await authReq('POST', '/wellness/challenges/c2/complete');
    assert.equal(completed.status, 200);
    assert.equal(completed.body.pointsAwarded, 300);

    // Claim 250-pt reward after earning 325 real points in PostgreSQL
    const claim = await authReq('POST', '/wellness/rewards/claim', { rewardId: 'r5' });
    assert.equal(claim.status, 200);
    assert.equal(claim.body.remainingPoints, 75);

    // Confirm persistence directly in PostgreSQL column
    const dbRow = await env.pool.query('SELECT wellness_state FROM members WHERE id = $1', [member.id]);
    assert.equal(dbRow.rows[0].wellness_state.points, 75);
    assert.equal(dbRow.rows[0].wellness_state.redeemed.length, 1);
  });

  it('accepts fixed frontend payloads for baseline, alarms, guardian triggers, calibration, and emergency SOS', async () => {
    const baseRes = await authReq('PUT', '/v1/me/setup/baseline', {
      bpTarget: 'normal',
      glucoseBenchmark: 'pre_diabetic',
      dietaryFrameworks: ['low_gi', 'cardio'],
    });
    assert.equal(baseRes.status, 200);

    const alarmRes = await authReq('PUT', '/v1/me/alarms', {
      smartChimes: false,
      fastingStartsAt: '20:30',
      hydration: { enabled: true },
      glucoseAlarm: { enabled: true },
    });
    assert.equal(alarmRes.status, 200);
    assert.equal(alarmRes.body.alarms.smartChimes, false);

    const trigRes = await authReq('PUT', '/v1/me/guardians/triggers', {
      biometric_vitals: { enabled: true },
      missed_medication: { enabled: false },
    });
    assert.equal(trigRes.status, 200);

    const cgm = await authReq('POST', '/v1/me/devices', {
      brand: 'glucobase_cgm',
      model: 'G7',
    });
    assert.equal(cgm.status, 201);

    const cal = await authReq('POST', `/v1/me/devices/${cgm.body.device.id}/calibrate`, {
      meterValue: 108,
      unit: 'mg/dL',
    });
    assert.equal(cal.status, 200);

    const sos = await authReq('POST', '/v1/me/emergency/alerts', {
      kind: 'sos',
      note: 'Verification SOS payload',
    });
    assert.equal(sos.status, 201);
  });
});
