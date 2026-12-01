import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';
import { parseMedicineLabel } from '../src/domain/medicine-label.js';

const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const photo = (text) => Buffer.concat([PNG_HEAD, Buffer.from(text, 'utf8')]);
const MED_LABEL = 'Metformin Hydrochloride XR\n500 mg Tablet\nTake 1 tablet twice daily with dinner\nExp: 11/2031\nQty: 60';

describe('Profile, dossier, analytics, settings, devices and medicine scan', () => {
  let env; let anna;
  before(async () => {
    env = await createTestEnv({ clock: '15:00', appOptions: { recognizeText: async (buffer) => { const t = buffer.subarray(8).toString('utf8'); if (!t) throw new Error('blank'); return t; } } });
    anna = await seedAnna(env, { appointments: false });
  });
  after(async () => { await env.close(); });
  const put = (p, b) => env.api('PUT', p, anna.token, b);
  const patch = (p, b) => env.api('PATCH', p, anna.token, b);
  const upload = async (token, path, buffer) => {
    const form = new FormData();
    form.append('image', new Blob([buffer], { type: 'image/png' }), 'x.png');
    const res = await fetch(`${env.base}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    return { status: res.status, body: await res.json() };
  };
  const insertSeries = (memberId, rows) => env.pool.query(
    `INSERT INTO timeseries (member_id, provider, device_key, metric_type, aggregation, recorded_at, local_date, value, unit, quality_flag)
     SELECT $1, t.provider, '', t.metric, 'instant', t.at, (t.at AT TIME ZONE 'Asia/Kolkata')::date, t.value, t.unit, 'good'
       FROM unnest($2::text[], $3::text[], $4::timestamptz[], $5::float8[], $6::text[]) AS t(provider, metric, at, value, unit)`,
    [memberId, rows.map((r) => r.provider ?? 'manual'), rows.map((r) => r.metric), rows.map((r) => r.at), rows.map((r) => r.value), rows.map((r) => r.unit)],
  );

  it('requires authentication on every new route', async () => {
    for (const path of ['/me/identity', '/me/history', '/me/dossier', '/me/analytics', '/me/app-settings', '/me/export/fhir', '/me/devices']) {
      assert.equal((await env.api('GET', path)).status, 401, path);
    }
    assert.equal((await env.api('POST', '/me/medicine-scan')).status, 401);
  });

  describe('identity and history', () => {
    it('the hub shows real identity data and no invented telemetry for a new member', async () => {
      const fresh = await env.createUser({ name: 'Ravi Kumar' });
      const { body } = await env.api('GET', '/me/identity', fresh.token);
      assert.equal(body.identity.name, 'Ravi Kumar');
      assert.match(body.identity.memberCode, /^FIT-[0-9A-F]{8}$/);
      assert.equal(body.identity.bmi, null);
      assert.equal(body.telemetry30Day.averageBloodPressure, null);
      assert.equal(body.telemetry30Day.hba1c, null);
      assert.equal(body.cards.insurance, null);
      assert.equal(body.cards.devices.connected, 0);
    });

    it('saves identity details; null clears a field; social merges', async () => {
      const a = await patch('/me/identity', { organDonor: true, residence: 'Manhattan, NY', insuranceProvider: 'Aetna', insurancePlan: 'Choice POS II', insuranceGroup: '93240', copayAmount: 20, social: { tobacco: 'never', alcoholUnitsPerWeek: 2 } });
      assert.equal(a.status, 200);
      await patch('/me/identity', { social: { occupation: 'Tech Lead' } });
      const hub = (await anna.get('/me/identity')).body;
      assert.equal(hub.cards.insurance.provider, 'Aetna');
      assert.equal(hub.cards.insurance.copay, 20);
      assert.equal(hub.medicalId.organDonor, true);
      assert.equal(hub.cards.careTeam.doctors[0].name, 'Dr. K. Weber');
      const merged = (await patch('/me/identity', { residence: null })).body.identity;
      assert.equal(merged.residence, null);
      assert.deepEqual(merged.social, { tobacco: 'never', alcoholUnitsPerWeek: 2, occupation: 'Tech Lead' });
    });

    it('rejects bad identity input', async () => {
      for (const body of [{}, { copayAmount: -5 }, { social: { tobacco: 'sometimes' } }, { unknown: 1 }, { organDonor: 'yes' }]) {
        assert.equal((await patch('/me/identity', body)).status, 422, JSON.stringify(body));
      }
    });

    it('history: add, filter, delete; family needs a relative; no future dates; owner only', async () => {
      assert.equal((await anna.post('/me/history', { kind: 'family', title: 'CAD' })).status, 422);
      assert.equal((await anna.post('/me/history', { kind: 'surgical', title: 'Appendectomy', occurredOn: '2099-01-01' })).status, 422);
      assert.equal((await anna.post('/me/history', { kind: 'surgical', title: 'Appendectomy', occurredOn: '2016-05-02' })).status, 201);
      await anna.post('/me/history', { kind: 'family', title: 'Type 2 Diabetes', relation: 'Mother' });
      const shot = (await anna.post('/me/history', { kind: 'immunization', title: 'Influenza', occurredYear: 2024 })).body.entry;
      assert.equal((await anna.get('/me/history?kind=family')).body.items.length, 1);
      assert.equal((await anna.get('/me/history')).body.items.length, 3);
      assert.equal((await anna.get('/me/history?kind=bogus')).status, 422);
      const other = await env.createUser();
      assert.equal((await env.api('DELETE', `/me/history/${shot.id}`, other.token)).status, 404);
      assert.equal((await env.api('DELETE', `/me/history/${shot.id}`, anna.token)).status, 200);
      assert.equal((await env.api('DELETE', `/me/history/${shot.id}`, anna.token)).status, 404);
    });
  });

  describe('dossier', () => {
    it('combines record, history and rule-based findings', async () => {
      const { body } = await anna.get('/me/dossier');
      const d = body.dossier;
      assert.equal(d.patient.name, 'Anna Mercer');
      assert.equal(d.patient.primaryDoctor.name, 'Dr. K. Weber');
      assert.ok(d.conditions.length >= 1);
      assert.ok(d.medications.some((m) => m.name === 'Metformin'));
      assert.equal(d.history.surgical[0].title, 'Appendectomy');
      assert.equal(d.history.family[0].relation, 'Mother');
      assert.equal(d.history.social.tobacco, 'never');
      assert.equal(d.synthesis.source, 'rules');
      assert.ok(d.synthesis.findings.some((f) => f.title === 'HbA1c'));
    });

    it('blood pressure finding uses real readings and the target', async () => {
      const at = (h) => new Date(env.now.getTime() - h * 3_600_000);
      await insertSeries(anna.id, [
        { metric: 'blood_pressure_systolic', value: 150, unit: 'mmHg', at: at(30) }, { metric: 'blood_pressure_diastolic', value: 92, unit: 'mmHg', at: at(30) },
        { metric: 'blood_pressure_systolic', value: 140, unit: 'mmHg', at: at(60) }, { metric: 'blood_pressure_diastolic', value: 88, unit: 'mmHg', at: at(60) },
      ]);
      const d = (await anna.get('/me/dossier')).body.dossier;
      assert.equal(d.vitals30Day.bloodPressure.readings, 3); // two added here plus the seeded reading
      assert.ok(d.vitals30Day.bloodPressure.systolic >= 135 && d.vitals30Day.bloodPressure.systolic <= 145);
      assert.match(d.synthesis.findings.find((f) => f.title === 'Blood pressure').text, /above the 130\/80 target/);
    });

    it('concise leaves out history; a new member gets no invented findings', async () => {
      assert.equal((await anna.get('/me/dossier?detail=concise')).body.dossier.history, undefined);
      assert.equal((await anna.get('/me/dossier?detail=other')).status, 422);
      const fresh = await env.createUser();
      const d = (await env.api('GET', '/me/dossier', fresh.token)).body.dossier;
      assert.deepEqual(d.synthesis.findings, []);
      assert.deepEqual(d.history.surgical, []);
    });
  });

  describe('analytics', () => {
    let rich;
    before(async () => {
      rich = await env.createUser({ name: 'Glen Hart' });
      const base = env.now.getTime();
      const rows = [];
      // 100 readings over 10 days: 10 low (60), 70 in range (100), 15 high (200), 5 very high (300)
      const plan = [...Array(10).fill(60), ...Array(70).fill(100), ...Array(15).fill(200), ...Array(5).fill(300)];
      plan.forEach((value, i) => rows.push({ metric: 'blood_glucose', value, unit: 'mg/dL', at: new Date(base - (i + 1) * 2 * 3_600_000) }));
      await insertSeries(rich.id, rows);
    });
    const get = (q = '') => env.api('GET', `/me/analytics${q}`, rich.token);

    it('time in range, distribution, mean, GMI and CV follow the stored readings', async () => {
      const { glucose } = (await get('?days=14')).body.analytics;
      assert.equal(glucose.readings, 100);
      assert.equal(glucose.timeInRange.percent, 70);
      assert.deepEqual([glucose.distribution.below70.count, glucose.distribution.range70to180.count, glucose.distribution.range181to250.count, glucose.distribution.above250.count], [10, 70, 15, 5]);
      const mean = (10 * 60 + 70 * 100 + 15 * 200 + 5 * 300) / 100;
      assert.equal(glucose.meanMgDl, Math.round(mean * 10) / 10);
      assert.equal(glucose.gmiPercent, Math.round((3.31 + 0.02392 * mean) * 10) / 10);
      assert.ok(glucose.variabilityCvPercent > 0);
      assert.ok(glucose.agp.length >= 1);
      assert.ok(glucose.agp.every((h) => h.p10 <= h.p50 && h.p50 <= h.p90));
    });

    it('a shorter window sees fewer readings; invalid windows are refused', async () => {
      const seven = (await get('?days=7')).body.analytics.glucose.readings;
      assert.ok(seven < 100 && seven > 0);
      for (const q of ['?days=5', '?days=abc', '?days=365']) assert.equal((await get(q)).status, 422, q);
    });

    it('a member with no data gets an empty, valid dossier', async () => {
      const fresh = await env.createUser();
      const { analytics } = (await env.api('GET', '/me/analytics', fresh.token)).body;
      assert.equal(analytics.glucose.readings, 0);
      assert.equal(analytics.glucose.timeInRange.percent, null);
      assert.equal(analytics.glucose.meanMgDl, null);
      assert.deepEqual(analytics.glucose.agp, []);
      assert.equal(analytics.bloodPressure.average, null);
    });

    it('post-meal rise compares the reading before a meal with the peak in the next two hours', async () => {
      const at = new Date(env.now.getTime() - 5 * 3_600_000);
      await insertSeries(rich.id, [
        { metric: 'blood_glucose', value: 90, unit: 'mg/dL', at: new Date(at.getTime() - 7 * 60_000) },
        { metric: 'blood_glucose', value: 140, unit: 'mg/dL', at: new Date(at.getTime() + 67 * 60_000) },
      ]);
      const res = await env.api('POST', '/me/nutrition/meals', rich.token, { title: 'Lunch', calories: 500, loggedAt: at.toISOString(), mealType: 'lunch' });
      assert.equal(res.status, 201);
      const lunch = (await get('?days=14')).body.analytics.postprandial.byMeal.find((m) => m.mealType === 'lunch');
      assert.equal(lunch.averageRiseMgDl, 50);
    });

    it('is isolated per member', async () => {
      assert.ok((await anna.get('/me/analytics')).body.analytics.glucose.readings < 100, 'the other member readings are not visible');
    });
  });

  describe('app settings and export', () => {
    it('reports defaults; passkeys are honestly unavailable', async () => {
      const { settings } = (await anna.get('/me/app-settings')).body;
      assert.equal(settings.security.twoFactor.available, false);
      assert.equal(settings.security.passkey.available, false);
      assert.equal(settings.security.twoFactor.enabled, false);
      assert.equal(settings.preferences.glucoseAlerts, 'push_haptic');
      assert.equal(settings.account.email, anna.email);
    });

    it('saves preferences and merges nested ones', async () => {
      await put('/me/app-settings', { biometricLock: false, morningBriefing: { enabled: true } });
      const { settings } = (await put('/me/app-settings', { morningBriefing: { time: '06:45' } })).body;
      assert.equal(settings.preferences.biometricLock, false);
      assert.deepEqual(settings.preferences.morningBriefing, { enabled: true, time: '06:45' });
      assert.equal(settings.preferences.glucoseAlerts, 'push_haptic');
      for (const body of [{}, { glucoseAlerts: 'loud' }, { morningBriefing: { time: '7am' } }, { x: 1 }]) assert.equal((await put('/me/app-settings', body)).status, 422, JSON.stringify(body));
    });

    it('exports a FHIR R4 bundle of the member’s own data as a download', async () => {
      const res = await fetch(`${env.base}/me/export/fhir`, { headers: { Authorization: `Bearer ${anna.token}` } });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type'), /application\/fhir\+json/);
      assert.match(res.headers.get('content-disposition'), /attachment/);
      const bundle = await res.json();
      assert.equal(bundle.resourceType, 'Bundle');
      const types = new Set(bundle.entry.map((e) => e.resource.resourceType));
      for (const type of ['Patient', 'Condition', 'MedicationStatement', 'Observation']) assert.ok(types.has(type), type);
      assert.equal(bundle.entry.find((e) => e.resource.resourceType === 'Patient').resource.id, anna.id);
      const other = await env.createUser({ name: 'Someone Else' });
      const theirs = await (await fetch(`${env.base}/me/export/fhir`, { headers: { Authorization: `Bearer ${other.token}` } })).json();
      assert.equal(theirs.entry.length, 1);
      assert.ok(!JSON.stringify(theirs).includes('Metformin'));
    });
  });

  describe('devices', () => {
    let cgm; let watch;
    before(async () => {
      const link = (provider, model, metrics, battery) => env.pool.query(
        `INSERT INTO wearable_links (member_id, provider, status, model, battery_pct, metrics_provided, last_sync_at, connected_at)
         VALUES ($1,$2,'connected',$3,$4,$5,now(),now()) RETURNING id`, [anna.id, provider, model, battery, metrics]);
      cgm = (await link('dexcom', 'G7', ['blood_glucose'], 84)).rows[0].id;
      watch = (await link('apple_watch', 'Ultra 2', ['heart_rate', 'steps'], 68)).rows[0].id;
      await insertSeries(anna.id, [{ provider: 'dexcom', metric: 'blood_glucose', value: 104, unit: 'mg/dL', at: new Date(env.now.getTime() - 4 * 60_000) }]);
    });

    it('lists paired devices with battery, kind and sync time', async () => {
      const { items, summary } = (await anna.get('/me/devices')).body;
      assert.ok(summary.connected >= 2);
      assert.equal(items.find((d) => d.id === cgm).kind, 'glucose_monitor');
      assert.equal(items.find((d) => d.id === cgm).batteryPct, 84);
      assert.equal(items.find((d) => d.id === watch).kind, 'wearable');
    });

    it('a fingerstick stores the offset from the sensor and logs the meter reading', async () => {
      const res = await anna.post(`/me/devices/${cgm}/calibrate`, { meterValue: 106 });
      assert.equal(res.status, 200);
      assert.equal(res.body.calibration.offsetMgDl, 2);
      assert.equal((await anna.get('/me/devices')).body.items.find((d) => d.id === cgm).calibration.offsetMgDl, 2);
      const logged = await env.pool.query("SELECT count(*)::int n FROM timeseries WHERE member_id = $1 AND provider = 'manual' AND metric_type = 'blood_glucose' AND value = 106", [anna.id]);
      assert.equal(logged.rows[0].n, 1);
    });

    it('refuses wrong devices, strangers, silly values and a stale sensor', async () => {
      assert.equal((await anna.post(`/me/devices/${watch}/calibrate`, { meterValue: 100 })).status, 422);
      assert.equal((await anna.post(`/me/devices/${UNKNOWN}/calibrate`, { meterValue: 100 })).status, 404);
      const other = await env.createUser();
      assert.equal((await env.api('POST', `/me/devices/${cgm}/calibrate`, other.token, { meterValue: 100 })).status, 404);
      assert.equal((await anna.post(`/me/devices/${cgm}/calibrate`, { meterValue: 5 })).status, 422);
      assert.equal((await anna.post(`/me/devices/${cgm}/calibrate`, {})).status, 422);
      env.setNow(new Date(env.now.getTime() + 2 * 3_600_000));
      assert.equal((await anna.post(`/me/devices/${cgm}/calibrate`, { meterValue: 100 })).status, 409);
      env.setNow(new Date(env.now.getTime() - 2 * 3_600_000));
    });
  });

  describe('add medicine by photo', () => {
    it('reads the label into a draft', () => {
      const d = parseMedicineLabel(MED_LABEL);
      assert.equal(d.name, 'Metformin Hydrochloride XR');
      assert.deepEqual(d.strength, { value: 500, unit: 'mg' });
      assert.equal(d.form, 'tablet');
      assert.deepEqual(d.frequency, { label: 'twice daily', timesPerDay: 2 });
      assert.equal(d.mealRule, 'with_food');
      assert.deepEqual(d.expiry, { month: 11, year: 2031 });
      assert.equal(d.quantity, 60);
      assert.equal(parseMedicineLabel('smudged').complete, false);
    });

    it('flags a medicine the member already takes and says no interaction check was done', async () => {
      const { status, body } = await upload(anna.token, '/me/medicine-scan', photo(MED_LABEL));
      assert.equal(status, 200);
      assert.equal(body.status, 'needs_review');
      assert.equal(body.checks[0].kind, 'duplicate');
      assert.equal(body.interactionCheck.performed, false);
      assert.equal(body.suggestedMedication.dose, '500 mg');
    });

    it('flags an allergy match and an expired label', async () => {
      const fresh = await env.createUser();
      await env.pool.query(`INSERT INTO clinical_records (patient_id, record_type, name, status, start_at, source) VALUES ($1,'allergy','Penicillin','active',now(),'manual')`, [fresh.id]);
      const { body } = await upload(fresh.token, '/me/medicine-scan', photo('Penicillin V\n250 mg Tablet\nTake 1 tablet daily\nExp: 01/2020'));
      assert.deepEqual(body.checks.map((c) => c.kind).sort(), ['allergy', 'expired']);
    });

    it('rejects a missing file, a non-image and an unreadable photo', async () => {
      const none = await fetch(`${env.base}/me/medicine-scan`, { method: 'POST', headers: { Authorization: `Bearer ${anna.token}` }, body: new FormData() });
      assert.equal(none.status, 400);
      assert.equal((await upload(anna.token, '/me/medicine-scan', Buffer.from('plain text'))).status, 415);
      assert.equal((await upload(anna.token, '/me/medicine-scan', PNG_HEAD)).status, 422);
    });
  });

  describe('Today carries the meal log, weekly adherence and heart rate', () => {
    it('shows each from stored data', async () => {
      await insertSeries(anna.id, [{ provider: 'apple_watch', metric: 'heart_rate', value: 71, unit: 'bpm', at: new Date(env.now.getTime() - 120_000) }]);
      await anna.post('/me/nutrition/meals', { title: 'Oats', calories: 300, loggedAt: new Date(env.now.getTime() - 5 * 3_600_000).toISOString() });
      const today = (await anna.get('/me/today')).body;
      assert.equal(today.heartRate.bpm, 71);
      assert.equal(today.nutrition.energy.consumedKcal, 300);
      assert.equal(today.nutrition.meals.find((m) => m.mealType === 'breakfast').logged, 1);
      assert.equal(today.weeklyProgress.windowDays, 7);
      assert.ok('adherencePercent' in today.weeklyProgress);
    });
  });

  describe('avatar upload & storage + notification read clearing', () => {
    it('uploads profile avatar to storage, serves it immediately without race, and normalizes legacy /v1 paths', async () => {
      const samplePng = photo('avatar-bytes-ok');
      const res = await upload(anna.token, '/me/avatar', samplePng);
      assert.equal(res.status, 200);
      assert.match(res.body.avatarUrl, /^\/shared\/avatar\/[0-9a-f-]{36}\/[a-f0-9]{64}\.png$/);

      // Immediate download must succeed with identical bytes (no setImmediate storage race)
      const fetched = await fetch(`${env.base}${res.body.avatarUrl}`);
      assert.equal(fetched.status, 200);
      assert.equal(fetched.headers.get('content-type'), 'image/png');
      const dlBuf = Buffer.from(await fetched.arrayBuffer());
      assert.deepEqual(dlBuf, samplePng);

      // Profile read returns avatarUrl and normalizes any legacy /v1/shared/avatar prefix
      const prof = (await anna.get('/me/profile')).body;
      assert.equal(prof.avatarUrl, res.body.avatarUrl);

      await env.pool.query(
        `UPDATE members SET avatar_url = $1 WHERE id = $2`,
        [`/v1${res.body.avatarUrl}`, anna.id],
      );
      const profNorm = (await anna.get('/me/profile')).body;
      assert.equal(profNorm.avatarUrl, res.body.avatarUrl);
    });

    it('marks unread notifications read cleanly via /notifications/mark-all-read and excludes suppressed items', async () => {
      await env.pool.query(
        `INSERT INTO notifications (member_id, category, priority, status, title, body, idempotency_key)
         VALUES ($1, 'medication_reminder', 'high', 'sent', 'Time for Med A', 'Take now', 'test-n1'),
                ($1, 'medication_reminder', 'high', 'suppressed', 'Time for Med B', 'Suppressed', 'test-n2')`,
        [anna.id],
      );
      const before = (await anna.get('/notifications')).body.notifications;
      assert.equal(before.some((n) => n.title === 'Time for Med B'), false, 'suppressed notifications omitted by default');
      assert.equal(before.some((n) => n.title === 'Time for Med A' && n.status === 'sent'), true);

      const markRes = await anna.post('/notifications/mark-all-read', {});
      assert.equal(markRes.status, 200);
      assert.ok(markRes.body.updatedCount >= 1);

      const after = (await anna.get('/notifications')).body.notifications;
      assert.equal(after.filter((n) => n.status !== 'read' && n.status !== 'dismissed').length, 0);
    });
  });
});
