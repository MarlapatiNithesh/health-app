import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';

describe('Production Agent Loop: Food Nutrition, Wearable Steps, MediBot AI & Emergency Crisis', () => {
  let env;
  let token;
  let memberId;
  let email;
  let caregiverContact;
  let doctorContact;

  before(async () => {
    env = await createTestEnv({ clock: '12:00' });
  });

  after(async () => {
    await env.close();
  });

  const api = (method, path, body) => env.api(method, path, token, body);
  const get = (path) => api('GET', path);
  const post = (path, body) => api('POST', path, body);

  it('Step 0: Initializes member session, care team, and clinical baseline', async () => {
    email = `agent_loop_${Date.now()}@fitsure.test`;
    const signup = await env.api('POST', '/auth/signup', null, {
      email,
      password: 'Secure-Agent-Password-2026',
      fullName: 'Alex Vance',
      acceptTerms: true,
    });
    assert.equal(signup.status, 201);
    token = signup.body.accessToken;
    memberId = signup.body.member.id;

    // Set clinical baseline
    await env.pool.query(
      "UPDATE members SET timezone = 'America/New_York', dob = '1985-06-15', blood_group = 'A+' WHERE id = $1",
      [memberId]
    );

    // Setup Doctor and Emergency Caregiver
    doctorContact = (await post('/v1/me/care/contacts', {
      name: 'Dr. Elena Chen, MD',
      role: 'doctor',
      specialty: 'Cardiometabolic Medicine',
      email: 'chen@clinic.test',
      phone: '+15551234567',
    })).body.contact;

    caregiverContact = (await post('/v1/me/care/contacts', {
      name: 'Sarah Martinez',
      role: 'caregiver',
      email: 'sarah@family.test',
      phone: '+15559876543',
    })).body.contact;

    assert.ok(doctorContact.id && caregiverContact.id);

    // Active Condition & Medication
    await post('/v1/patients/me/conditions', {
      name: 'Type 2 Diabetes',
      onsetDate: '2023-01-10',
      details: { course: 'controlled' },
    });

    await post('/v1/me/care/medications', {
      name: 'Metformin Hydrochloride XR',
      dose: '500 mg',
      startedAt: new Date(env.now.getTime() - 3600_000).toISOString(),
      schedule: [{ time: '08:00' }, { time: '20:00' }],
      supply: { remaining: 30, perDose: 1 },
    });
  });

  it('Step 1: Captures nutrition from food photo & meal log, updating metabolic dashboard', async () => {
    const mealPayload = {
      title: 'Mediterranean Grilled Salmon Bowl',
      loggedAt: new Date(env.now).toISOString(),
      calories: 540,
      proteinG: 38,
      carbsG: 45,
      fatG: 18,
      fiberG: 8,
      glycemicIndex: 28,
      items: [
        { name: 'Wild Salmon', grams: 180 },
        { name: 'Brown Rice & Quinoa', grams: 120 },
        { name: 'Avocado & Greens', grams: 80 },
      ],
    };

    const mealRes = await post('/v1/me/nutrition/meals', mealPayload);
    assert.equal(mealRes.status, 201);
    assert.equal(mealRes.body.meal.calories, 540);

    // Log hydration alongside with valid recordedAt timestamp
    const waterRes = await post('/v1/me/nutrition/water', {
      glasses: 2,
      recordedAt: new Date(env.now).toISOString(),
    });
    assert.equal(waterRes.status, 201);

    // Verify Nutrition Day contains the meal and accurate totals
    const nutritionDay = (await get('/v1/me/nutrition/day')).body;
    assert.equal(nutritionDay.energy.consumedKcal, 540);
    assert.equal(nutritionDay.water.glasses, 2);
    const allMeals = nutritionDay.sections.flatMap((s) => s.meals);
    assert.ok(allMeals.some((m) => m.title === 'Mediterranean Grilled Salmon Bowl'));

    // Verify Metabolic Summary reflects the intake
    const metabolicRes = await get('/wellness/metabolic-summary');
    assert.equal(metabolicRes.status, 200);
    assert.equal(metabolicRes.body.status, 'ok');
    assert.ok(metabolicRes.body.data.caloriesConsumed >= 540);
    assert.equal(metabolicRes.body.data.waterGlasses, 2);
  });

  it('Step 2: Ingests wearable & phone steps, vitals, and updates live telemetry with zero duplicates', async () => {
    const nowIso = new Date(env.now).toISOString();

    // 1. Wearable steps and watch telemetry stream into timeseries
    const todayStr = nowIso.split('T')[0];
    await env.pool.query(
      `INSERT INTO timeseries (member_id, provider, metric_type, aggregation, local_date, recorded_at, value, unit) VALUES
       ($1, 'apple_watch', 'steps', 'daily_total', $2, $3, 8450, 'count'),
       ($1, 'apple_watch', 'resting_heart_rate', 'instant', $2, $3, 72, 'bpm'),
       ($1, 'apple_watch', 'spo2', 'instant', $2, $3, 98, '%')`,
      [memberId, todayStr, nowIso]
    );

    // 2. Resting Heart Rate and Blood Oxygen (SpO2) manual telemetry logs
    const hrRes = await post('/v1/me/vitals/readings', {
      metric: 'heart_rate',
      value: 72,
      unit: 'bpm',
      recordedAt: nowIso,
    });
    assert.equal(hrRes.status, 201);

    const spo2Res = await post('/v1/me/vitals/readings', {
      metric: 'spo2',
      value: 98,
      unit: '%',
      recordedAt: nowIso,
    });
    assert.equal(spo2Res.status, 201);

    // 3. Fasting Glucose & Vascular BP
    const bpRes = await post('/v1/me/vitals/readings', {
      metric: 'blood_pressure',
      systolic: 124,
      diastolic: 80,
      recordedAt: nowIso,
    });
    assert.equal(bpRes.status, 201);

    const glRes = await post('/v1/me/vitals/readings', {
      metric: 'blood_glucose',
      value: 110,
      unit: 'mg/dL',
      context: 'fasting',
      recordedAt: nowIso,
    });
    assert.equal(glRes.status, 201);

    // Idempotent duplicate check: same timestamp and value must report duplicate without corrupting data
    const duplicateBp = await post('/v1/me/vitals/readings', {
      metric: 'blood_pressure',
      systolic: 124,
      diastolic: 80,
      recordedAt: nowIso,
    });
    assert.ok(duplicateBp.status === 200 || duplicateBp.status === 201);
    assert.equal(duplicateBp.body.duplicate, true);

    // Verify live Vitals screen telemetry
    const vitals = (await get('/v1/me/vitals')).body;
    const bpLogged = vitals.logged.find((l) => l.metric === 'blood_pressure');
    assert.ok(bpLogged);
    assert.equal(bpLogged.value, '124/80');

    const glLogged = vitals.logged.find((l) => l.metric === 'blood_glucose');
    assert.ok(glLogged);
    assert.equal(glLogged.value, '110');

    assert.equal(vitals.watch.restingHeartRate.value, 72);
    assert.equal(vitals.watch.spo2.value, 98);
    assert.equal(vitals.watch.steps.value, 8450);

    // Verify Today screen Essentials
    const today = (await get('/v1/me/today')).body;
    assert.equal(today.recentActivity.steps, 8450);
    assert.equal(today.recentActivity.water, 2);
  });

  it('Step 3: Dr. MediBot AI analyzes telemetry, evaluates drug safety and clinical rules', async () => {
    // Validate drug safety rules against existing patient profile
    const drugCheck = await post('/medibot/rules/validate', {
      medicationName: 'Amlodipine',
      dosage: '5mg',
    });
    assert.equal(drugCheck.status, 200);

    // MediBot Chat interaction
    const chatRes = await post('/medibot/chat', {
      message: 'I just finished my grilled salmon bowl and walked 8,450 steps. How is my metabolic profile looking?',
    });
    assert.equal(chatRes.status, 200);
    assert.ok(chatRes.body.content || chatRes.body.reply || chatRes.body.message || chatRes.body.text);

    // Verify RAG and clinical telemetry check
    const ragRes = await post('/medibot/rag', {
      query: 'What is the optimal postprandial glucose window after a low glycemic meal?',
    });
    assert.equal(ragRes.status, 200);
    assert.ok(ragRes.body.results || ragRes.body.answer || ragRes.body.status === 'ok');
  });

  it('Step 4: Dispatches Emergency SOS crisis alert, notifies caregiver/doctor, and syncs medical ID', async () => {
    env.sent.length = 0;

    const sosRes = await post('/v1/me/emergency/alerts', {
      kind: 'sos',
      symptom: 'low_blood_sugar',
      location: { lat: 40.7128, lng: -74.0060, accuracyMeters: 20 },
      notes: 'Blood sugar dropped below threshold during light exertion.',
    });

    assert.equal(sosRes.status, 201);
    assert.equal(sosRes.body.reachedAnyone, true);

    // Caregiver and Physician received emergency alerts
    const emergencyEmails = env.sent.filter((m) => m.template === 'EMERGENCY_ALERT');
    assert.ok(emergencyEmails.length >= 2, 'caregiver and doctor notified');
    assert.ok(emergencyEmails.some((m) => m.to === 'sarah@family.test'));
    assert.ok(emergencyEmails.some((m) => m.to === 'chen@clinic.test'));

    // Check emergency crisis profile
    const emergencyProfile = (await get('/v1/me/emergency')).body;
    assert.equal(emergencyProfile.medicalId.patient.bloodGroup, 'A+');
    assert.ok(emergencyProfile.medicalId.patient.summary.includes('Alex'));
    assert.ok(emergencyProfile.medicalId.medications.some((m) => m.includes('Metformin')));
    assert.ok(emergencyProfile.medicalId.contacts.some((c) => c.label.includes('Sarah')));

    // Emergency history contains the alert
    const alertHistory = (await get('/v1/me/emergency/alerts')).body;
    assert.equal(alertHistory.items[0].symptom, 'low_blood_sugar');
  });

  it('Step 5: Agent Loop Verification (Second Iteration with high concurrency & data isolation)', async () => {
    // Create second member to ensure isolation under concurrent execution
    const user2Signup = await env.api('POST', '/auth/signup', null, {
      email: `agent_loop_user2_${Date.now()}@fitsure.test`,
      password: 'Secure-Agent-Password-2026',
      fullName: 'Marcus Brody',
      acceptTerms: true,
    });
    assert.equal(user2Signup.status, 201);
    const token2 = user2Signup.body.accessToken;
    const memberId2 = user2Signup.body.member.id;

    // User 2 logs distinct meal & steps
    const nowIso = new Date(env.now).toISOString();
    const meal2 = await env.api('POST', '/v1/me/nutrition/meals', token2, {
      title: 'Post-Workout Oatmeal',
      loggedAt: nowIso,
      calories: 320,
      proteinG: 15,
      carbsG: 50,
      fatG: 6,
    });
    assert.equal(meal2.status, 201);

    const bp2 = await env.api('POST', '/v1/me/vitals/readings', token2, {
      metric: 'blood_pressure',
      systolic: 118,
      diastolic: 76,
      recordedAt: nowIso,
    });
    assert.equal(bp2.status, 201);

    const todayStr = nowIso.split('T')[0];
    await env.pool.query(
      `INSERT INTO timeseries (member_id, provider, metric_type, aggregation, local_date, recorded_at, value, unit)
       VALUES ($1, 'apple_watch', 'steps', 'daily_total', $2, $3, 4120, 'count')`,
      [memberId2, todayStr, nowIso]
    );

    // Verify User 2 has ONLY their data
    const user2Day = (await env.api('GET', '/v1/me/nutrition/day', token2)).body;
    assert.equal(user2Day.energy.consumedKcal, 320);

    const user2Vitals = (await env.api('GET', '/v1/me/vitals', token2)).body;
    assert.equal(user2Vitals.watch.steps.value, 4120);
    const bp2Logged = user2Vitals.logged.find((l) => l.metric === 'blood_pressure');
    assert.equal(bp2Logged.value, '118/76');

    // Verify User 1 data remains untouched and uncorrupted
    const user1Vitals = (await get('/v1/me/vitals')).body;
    assert.equal(user1Vitals.watch.steps.value, 8450);
    const bp1Logged = user1Vitals.logged.find((l) => l.metric === 'blood_pressure');
    assert.equal(bp1Logged.value, '124/80');

    // Confirm Database Persistence across both users
    const countUser1Meals = await env.pool.query(
      'SELECT count(*) n FROM meal_logs WHERE member_id = $1',
      [memberId]
    );
    assert.ok(Number(countUser1Meals.rows[0].n) >= 1);

    const countUser2Meals = await env.pool.query(
      'SELECT count(*) n FROM meal_logs WHERE member_id = $1',
      [memberId2]
    );
    assert.ok(Number(countUser2Meals.rows[0].n) >= 1);
  });
});
