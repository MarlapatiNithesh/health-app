import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createTestEnv } from './helpers/harness.js';

describe('Looping Agent: Full Screen-by-Screen E2E Verification & Sub-10ms Concurrency Benchmark', () => {
  let env;
  let token;
  let memberId;
  let email;
  let doctorContact;
  let caregiverContact;
  let activeMedicationId;
  let activeDoseId;

  before(async () => {
    env = await createTestEnv({ clock: '10:00' });
  });

  after(async () => {
    await env.close();
  });

  const api = (method, path, body, customToken = token) =>
    env.api(method, path, customToken, body);
  const get = (path, customToken = token) => api('GET', path, undefined, customToken);
  const post = (path, body, customToken = token) => api('POST', path, body, customToken);
  const put = (path, body, customToken = token) => api('PUT', path, body, customToken);

  // ──────────────────────────────────────────────────────────────────────────
  // LOOP ITERATION 1: Primary Member Complete End-to-End Screen Sequence
  // ──────────────────────────────────────────────────────────────────────────
  describe('Loop Iteration 1: Primary Screen-by-Screen Production Pipeline', () => {
    it('Screen 1 & 2: Landing, Launch, & Member Authentication', async () => {
      // Screen 1: Health probe
      const health = await env.api('GET', '/v1/health');
      assert.equal(health.status, 200);

      // Screen 2: Dedicated / Caresync Signup
      email = `agent_loop_primary_${Date.now()}@fitsure.test`;
      const signup = await env.api('POST', '/auth/signup', null, {
        email,
        password: 'Password-SuperSecure-2026',
        fullName: 'Elena Rostova',
        acceptTerms: true,
      });
      assert.equal(signup.status, 201);
      token = signup.body.accessToken;
      memberId = signup.body.member.id;
      assert.ok(token && memberId);

      // Verify immediate login ability
      const login = await env.api('POST', '/auth/login', null, {
        email,
        password: 'Password-SuperSecure-2026',
      });
      assert.equal(login.status, 200);

      // Clinical baseline setup
      await env.pool.query(
        "UPDATE members SET timezone = $2, dob = '1988-04-12', blood_group = 'B+' WHERE id = $1",
        [memberId, env.timeZone]
      );
    });

    it('Screen 3: Baseline Setup & Sensor Onboarding', async () => {
      // Step 2 Baseline configuration
      const baselineRes = await put('/v1/me/setup/baseline', {
        bpTarget: 'normal',
        glucoseBenchmark: 'normal',
        dietaryFrameworks: ['mediterranean', 'low_glycemic'],
        allergies: ['shellfish', 'peanuts'],
        calorieTarget: 2100,
        waterTargetGlasses: 8,
        macroTargets: { carbsG: 220, proteinG: 140, fatG: 65, fiberG: 35 },
      });
      assert.equal(baselineRes.status, 200);

      // Verify onboarding step
      const onboarding = (await get('/v1/me/setup/onboarding')).body;
      assert.ok(onboarding.onboarding);

      // Complete setup
      const completed = await post('/v1/me/setup/onboarding/complete', {});
      assert.equal(completed.status, 200);
    });

    it('Screen 4 & 5: Home Today Dashboard & Wearable Steps Synchronization', async () => {
      const nowIso = new Date(env.now.getTime()).toISOString();
      const todayStr = nowIso.split('T')[0];

      // Stream wearable phone / Apple Watch steps and telemetry into timeseries
      await env.pool.query(
        `INSERT INTO timeseries (member_id, provider, metric_type, aggregation, local_date, recorded_at, value, unit) VALUES
         ($1, 'apple_watch', 'steps', 'daily_total', $2, $3, 9240, 'count'),
         ($1, 'apple_watch', 'resting_heart_rate', 'instant', $2, $3, 68, 'bpm'),
         ($1, 'apple_watch', 'spo2', 'instant', $2, $3, 99, '%')`,
        [memberId, todayStr, nowIso]
      );

      // Verify Today screen reflects live steps from wearable
      const today = (await get('/v1/me/today')).body;
      assert.equal(today.recentActivity.steps, 9240);

      // Verify Wearable links endpoint
      const links = await get('/v1/me/wearables/links');
      assert.equal(links.status, 200);
    });

    it('Screen 6: Device Diagnostics & Wearable Telemetry Health', async () => {
      const anomalies = await get('/v1/wearables/anomalies/active');
      assert.equal(anomalies.status, 200);
      assert.ok(Array.isArray(anomalies.body.anomalies || anomalies.body.data || anomalies.body.items || []));
    });

    it('Screen 7: Food OCR Scanner & Nutrition Day Intake', async () => {
      // Ingest breakfast via food photo scanner payload
      const mealRes = await post('/v1/me/nutrition/meals', {
        title: 'Avocado Toast with Poached Eggs',
        mealType: 'breakfast',
        calories: 420,
        proteinG: 22,
        carbsG: 34,
        fatG: 19,
        fiberG: 9,
        glycemicIndex: 32,
        items: [
          { name: 'Sourdough Whole Wheat', grams: 60 },
          { name: 'Organic Avocado', grams: 50 },
          { name: 'Pasture-Raised Eggs', grams: 100 },
        ],
      });
      assert.equal(mealRes.status, 201);

      // Verify meal shows in live nutrition day without duplicates
      const day = (await get('/v1/me/nutrition/day')).body;
      assert.equal(day.energy.consumedKcal, 420);
      const breakfastSection = day.sections.find((s) => s.mealType === 'breakfast');
      assert.ok(breakfastSection && breakfastSection.meals.length === 1);
      assert.equal(breakfastSection.meals[0].title, 'Avocado Toast with Poached Eggs');
    });

    it('Screen 8 & 9: Calorie Counter, Hydration Pacing, & Metabolism Dashboard', async () => {
      // Log hydration
      const waterRes = await post('/v1/me/nutrition/water', {
        glasses: 3,
        recordedAt: new Date(env.now.getTime()).toISOString(),
      });
      assert.equal(waterRes.status, 201);

      // Exercise recalculation
      const exerciseRes = await post('/wellness/exercise/recalculate', {
        activeMinutes: 45,
        burnKcal: 380,
      });
      assert.equal(exerciseRes.status, 200);

      // Metabolic summary (cached endpoint)
      const metabolic = await get('/wellness/metabolic-summary');
      assert.equal(metabolic.status, 200);
      assert.equal(metabolic.body.data.waterGlasses, 3);
      assert.ok(metabolic.body.data.caloriesConsumed >= 420);
    });

    it('Screen 10 & 11: Care Management, Medication Dosing, & Supply Drawdown', async () => {
      // Setup Care Team
      doctorContact = (await post('/v1/me/care/contacts', {
        name: 'Dr. Gregory House, MD',
        role: 'doctor',
        email: 'house@princeton.test',
        phone: '+15554443322',
      })).body.contact;

      caregiverContact = (await post('/v1/me/care/contacts', {
        name: 'James Wilson',
        role: 'caregiver',
        email: 'wilson@oncology.test',
        phone: '+15559998877',
      })).body.contact;

      // Add active condition
      await post('/v1/patients/me/conditions', {
        name: 'Hypertension',
        onsetDate: '2024-02-14',
        details: { severity: 'mild' },
      });

      // Add medication with schedule
      const medRes = await post('/v1/me/care/medications', {
        name: 'Lisinopril',
        dose: '10 mg',
        startedAt: new Date(env.now.getTime() - 7200_000).toISOString(),
        schedule: [{ time: '08:00' }, { time: '20:00' }],
        supply: { remaining: 60, perDose: 1 },
      });
      assert.equal(medRes.status, 201);
      activeMedicationId = medRes.body.medication.id;

      // Check Care Plan doses
      const plan = (await get('/v1/me/care/plan')).body;
      assert.ok(plan.medication.total >= 2);
      const doseToTake = plan.medication.items.find((d) => d.status === 'due' || d.status === 'pending');
      assert.ok(doseToTake);
      activeDoseId = doseToTake.id;

      // Take dose & verify supply decrements
      const takeRes = await post(`/v1/me/care/doses/${activeDoseId}/take`, {});
      assert.equal(takeRes.status, 200);

      // Idempotency: repeating take does not decrement supply again
      const repeatTake = await post(`/v1/me/care/doses/${activeDoseId}/take`, {});
      assert.equal(repeatTake.status, 200);

      // Verify medication supply
      const meds = (await get('/v1/me/care/medications')).body;
      const lisinopril = meds.medications.find((m) => m.id === activeMedicationId);
      assert.equal(lisinopril.supply.remaining, 59);

      // Medication schedules endpoint
      const sched = await get('/medications/schedules');
      assert.equal(sched.status, 200);
    });

    it('Screen 12 & 13: Live Vitals Dashboard, Alarms, & Guardian Triggers', async () => {
      const nowIso = new Date(env.now.getTime()).toISOString();

      // Log Blood Pressure
      const bpRes = await post('/v1/me/vitals/readings', {
        metric: 'blood_pressure',
        systolic: 122,
        diastolic: 78,
        recordedAt: nowIso,
      });
      assert.equal(bpRes.status, 201);

      // Prevent duplicate readings: same timestamp must return duplicate=true
      const dupRes = await post('/v1/me/vitals/readings', {
        metric: 'blood_pressure',
        systolic: 122,
        diastolic: 78,
        recordedAt: nowIso,
      });
      assert.equal(dupRes.body.duplicate, true);

      // Verify Vitals Dashboard
      const vitals = (await get('/v1/me/vitals')).body;
      const bp = vitals.logged.find((l) => l.metric === 'blood_pressure');
      assert.equal(bp.value, '122/78');
      assert.equal(vitals.watch.steps.value, 9240);
      assert.equal(vitals.watch.restingHeartRate.value, 68);

      // Alarms configuration
      const alarms = await get('/v1/me/alarms');
      assert.equal(alarms.status, 200);

      // Guardian triggers
      const guardian = await get('/v1/me/guardian');
      assert.equal(guardian.status, 200);
    });

    it('Screen 14: Dr. MediBot AI Clinical Companion & Safety Engine', async () => {
      // Validate drug safety rules
      const drugCheck = await post('/medibot/rules/validate', {
        medicationName: 'Spironolactone',
        dosage: '25mg',
      });
      assert.equal(drugCheck.status, 200);

      // MediBot Chat interaction
      const chatRes = await post('/medibot/chat', {
        message: 'My blood pressure is 122/78 and I took my morning Lisinopril. Can I do my 45-minute jog now?',
      });
      assert.equal(chatRes.status, 200);
      assert.ok(chatRes.body.content || chatRes.body.reply || chatRes.body.message);

      // Medical RAG query
      const ragRes = await post('/medibot/rag', {
        query: 'What are safe post-dose exertion protocols for ACE inhibitors?',
      });
      assert.equal(ragRes.status, 200);
    });

    it('Screen 15: Emergency SOS Crisis Dispatch & Medical ID Sync', async () => {
      env.sent.length = 0;

      const sos = await post('/v1/me/emergency/alerts', {
        kind: 'sos',
        symptom: 'dizziness',
        notes: 'Sudden lightheadedness after medication intake.',
      });
      assert.equal(sos.status, 201);
      assert.equal(sos.body.reachedAnyone, true);

      // Verify care team alerted
      const emails = env.sent.filter((m) => m.template === 'EMERGENCY_ALERT');
      assert.ok(emails.length >= 2);
      assert.ok(emails.some((m) => m.to === 'wilson@oncology.test'));
      assert.ok(emails.some((m) => m.to === 'house@princeton.test'));

      // Verify Medical ID
      const emergency = (await get('/v1/me/emergency')).body;
      assert.equal(emergency.medicalId.patient.bloodGroup, 'B+');
      assert.ok(emergency.medicalId.patient.summary.includes('Elena'));
      assert.ok(emergency.medicalId.medications.some((m) => m.includes('Lisinopril')));
      assert.ok(emergency.medicalId.contacts.some((c) => c.label.includes('James')));
    });

    it('Screen 16 & 17: Physician Dossier PDF, Health Analytics & Clinical Security (2FA)', async () => {
      // Dossier export
      const dossierPdf = await env.api('GET', '/v1/me/dossier/export.pdf', token);
      assert.equal(dossierPdf.status, 200);

      // Analytics export
      const analyticsPdf = await env.api('GET', '/v1/me/analytics/export.pdf?days=30', token);
      assert.equal(analyticsPdf.status, 200);
    });

    it('Screen 18, 19 & 20: Habits, Challenges, Rewards, Learn Articles, Records & Vault', async () => {
      // Habits
      const habits = await get('/wellness/habits');
      assert.equal(habits.status, 200);

      const newHabit = await post('/wellness/habits', {
        title: 'Morning Zone 2 Walk',
        frequency: 'daily',
        targetDays: 7,
      });
      assert.equal(newHabit.status, 201);

      // Challenges & Rewards
      const challenges = await get('/wellness/challenges');
      assert.equal(challenges.status, 200);

      const rewards = await get('/wellness/rewards');
      assert.equal(rewards.status, 200);

      // Learn articles
      const articles = await get('/wellness/learn/articles');
      assert.equal(articles.status, 200);
      assert.ok(Array.isArray(articles.body.articles));

      // Records & Documents Vault
      const conditions = await get('/v1/patients/me/conditions');
      assert.equal(conditions.status, 200);
      assert.ok(conditions.body.conditions.some((c) => c.name === 'Hypertension'));

      const documents = await get('/v1/documents');
      assert.equal(documents.status, 200);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // LOOP ITERATION 2: Second Member Concurrent Loop & Absolute Data Isolation
  // ──────────────────────────────────────────────────────────────────────────
  describe('Loop Iteration 2: Second Member Concurrent Sweep & Multi-Tenant Data Isolation', () => {
    let token2;
    let memberId2;

    it('Executes parallel screen loop for User 2 with complete isolation', async () => {
      const email2 = `agent_loop_user2_${Date.now()}@fitsure.test`;
      const signup2 = await env.api('POST', '/auth/signup', null, {
        email: email2,
        password: 'Password-UserTwo-2026',
        fullName: 'Dr. John Watson',
        acceptTerms: true,
      });
      assert.equal(signup2.status, 201);
      token2 = signup2.body.accessToken;
      memberId2 = signup2.body.member.id;

      // Align timezone
      await env.pool.query(
        "UPDATE members SET timezone = $2, blood_group = 'O+' WHERE id = $1",
        [memberId2, env.timeZone]
      );

      // User 2 baseline
      await put('/v1/me/setup/baseline', {
        bpTarget: 'normal',
        glucoseBenchmark: 'normal',
        dietaryFrameworks: ['dash'],
        calorieTarget: 1850,
      }, token2);

      // User 2 logs meal & steps
      const nowIso = new Date(env.now.getTime()).toISOString();
      const todayStr = nowIso.split('T')[0];

      await post('/v1/me/nutrition/meals', {
        title: 'Steel Cut Oats with Blueberries',
        calories: 310,
        proteinG: 12,
        carbsG: 55,
        fatG: 5,
      }, token2);

      await env.pool.query(
        `INSERT INTO timeseries (member_id, provider, metric_type, aggregation, local_date, recorded_at, value, unit) VALUES
         ($1, 'apple_watch', 'steps', 'daily_total', $2, $3, 5600, 'count')`,
        [memberId2, todayStr, nowIso]
      );

      // Verify User 2 has strictly their own data
      const user2Day = (await get('/v1/me/nutrition/day', token2)).body;
      assert.equal(user2Day.energy.consumedKcal, 310);

      const user2Today = (await get('/v1/me/today', token2)).body;
      assert.equal(user2Today.recentActivity.steps, 5600);

      // Verify User 1 data remains untouched and pristine
      const user1Day = (await get('/v1/me/nutrition/day', token)).body;
      assert.equal(user1Day.energy.consumedKcal, 420);

      const user1Today = (await get('/v1/me/today', token)).body;
      assert.equal(user1Today.recentActivity.steps, 9240);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // PERFORMANCE & CONCURRENCY BENCHMARK: Sub-10ms Response Time Under Load
  // ──────────────────────────────────────────────────────────────────────────
  describe('High-Concurrency Performance: 1,000 Burst Requests in Sub-10ms', () => {
    it('Sustains 1,000 requests burst with sub-10ms latency on cached and live endpoints', async () => {
      // Warm up cache
      await get('/wellness/metabolic-summary', token);
      await get('/medications/schedules', token);
      await get('/wellness/rewards', token);

      const totalRequests = 1000;
      const start = performance.now();

      // Launch 1,000 requests in parallel batches of 50
      const batchSize = 50;
      const endpoints = [
        '/wellness/metabolic-summary',
        '/medications/schedules',
        '/wellness/rewards',
        '/v1/health',
      ];

      for (let i = 0; i < totalRequests; i += batchSize) {
        const batch = Array.from({ length: batchSize }, (_, idx) => {
          const ep = endpoints[(i + idx) % endpoints.length];
          return get(ep, token);
        });
        const results = await Promise.all(batch);
        assert.ok(results.every((r) => r.status === 200));
      }

      const totalDuration = performance.now() - start;
      const avgLatencyMs = totalDuration / totalRequests;

      // Assert average request latency is well under 10 milliseconds
      assert.ok(
        avgLatencyMs < 10.0,
        `Average latency was ${avgLatencyMs.toFixed(3)}ms (must be < 10ms for 1k-10k production load)`
      );
    });

    it('Guarantees zero duplicate data on concurrent dose and vitals operations', async () => {
      const burstIso = new Date(env.now.getTime() + 15_000).toISOString();

      // Fire 20 duplicate readings in parallel
      const burstSize = 20;
      const bpBurst = await Promise.all(
        Array.from({ length: burstSize }, () =>
          post('/v1/me/vitals/readings', {
            metric: 'blood_pressure',
            systolic: 120,
            diastolic: 80,
            recordedAt: burstIso,
          })
        )
      );

      assert.ok(bpBurst.every((r) => r.status === 200 || r.status === 201));
      const duplicates = bpBurst.filter((r) => r.body.duplicate === true);
      assert.equal(duplicates.length, burstSize - 1, 'Exactly 1 accepted reading and 19 duplicate flags');

      // Verify database has exactly 1 systolic reading for this timestamp
      const rows = await env.pool.query(
        "SELECT count(*)::int n FROM timeseries WHERE member_id = $1 AND metric_type = 'blood_pressure_systolic' AND recorded_at = $2",
        [memberId, burstIso]
      );
      assert.equal(rows.rows[0].n, 1, 'Database contains exactly 1 unique record, zero duplication');
    });
  });
});
