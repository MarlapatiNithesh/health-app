import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';

const weekday = (env, offset) => new Intl.DateTimeFormat('en-US', {
  timeZone: env.timeZone, weekday: 'short',
}).format(new Date(env.now.getTime() + offset * 86_400_000));

describe('Vitals & telemetry screen', () => {
  let env; let anna;
  before(async () => { env = await createTestEnv({ clock: '09:41' }); anna = await seedAnna(env, { appointments: false }); });
  after(async () => { await env.close(); });
  const dash = async () => (await anna.get('/v1/me/vitals')).body;

  it('requires authentication and consent', async () => {
    assert.equal((await env.api('GET', '/v1/me/vitals')).status, 401);
    const noConsent = await env.createUser({ consent: false });
    assert.equal((await env.api('GET', '/v1/me/vitals', noConsent.token)).body.error.code, 'consent_required');
  });

  it('header: "Watch synced today, 09:32"', async () => {
    assert.equal((await dash()).syncedLabel, 'Watch synced today, 09:32');
  });

  it('"Logged by you": blood pressure and fasting glucose with when', async () => {
    const { logged } = await dash();
    assert.deepEqual(logged.map((l) => [l.label, l.value, l.unit, l.when]), [
      ['Blood pressure', '132/84', 'mmHg', 'Yesterday 19:40'],
      ['Fasting glucose', '118', 'mg/dL', 'Yesterday 07:55'],
    ]);
  });

  it('"From your watch": resting HR, SpO2, steps vs goal, sleep vs goal', async () => {
    const { watch } = await dash();
    assert.deepEqual([watch.restingHeartRate.value, watch.restingHeartRate.unit, watch.restingHeartRate.note], [68, 'bpm', 'Optimal range']);
    assert.deepEqual([watch.spo2.value, watch.spo2.unit, watch.spo2.note], [97, '%', 'Normal sat.']);
    assert.deepEqual([watch.steps.value, watch.steps.goal, watch.steps.percent], [3120, 6000, 52]);
    assert.deepEqual([watch.sleep.label, watch.sleep.goalLabel, watch.sleep.deltaLabel], ['6h 40', '7h', '-20m']);
  });

  it('flags an out-of-range resting heart rate and low oxygen instead of "Optimal"', async () => {
    const other = await env.createUser();
    await env.pool.query(
      `INSERT INTO timeseries (member_id, provider, metric_type, aggregation, recorded_at, local_date, value, unit) VALUES
       ($1,'garmin','resting_heart_rate','instant',$2,$3,112,'bpm'), ($1,'garmin','spo2','instant',$2,$3,91,'%')`,
      [other.id, env.now, new Intl.DateTimeFormat('en-CA', { timeZone: env.timeZone }).format(env.now)]);
    const { watch } = (await env.api('GET', '/v1/me/vitals', other.token)).body;
    assert.equal(watch.restingHeartRate.status, 'out_of_range');
    assert.equal(watch.spo2.status, 'out_of_range');
    assert.match(watch.spo2.note, /recheck/i);
  });

  it('sleep deep dive: 7 nights, goal, average, short nights highlighted', async () => {
    const { sleep } = await dash();
    assert.equal(sleep.days.length, 7);
    assert.deepEqual(sleep.days.map((d) => d.hours), [7.2, 7, 5.8, 7.7, 7.1, 5.6, 6.7]);
    assert.equal(sleep.days.at(-1).weekday, 'Today');
    assert.deepEqual(sleep.days.map((d) => d.short), [false, false, true, false, false, true, false]);
    assert.equal(sleep.goalHours, 7);
    assert.equal(sleep.avgHours, 6.7);
    assert.deepEqual(sleep.shortNights, [weekday(env, -4), weekday(env, -1)]);
    assert.equal(sleep.note, `Two short nights this week (${weekday(env, -4)}, ${weekday(env, -1)}), shown in amber. Average 6.7 h.`);
  });

  it('wellbeing card: the rule-based insight with a suggested walk', async () => {
    const { insight } = await dash();
    assert.equal(insight.title, 'Steady, but a short night');
    assert.equal(insight.body, 'You slept 6h 40 and are behind on your steps today. A short walk after lunch would help your sugar levels.');
    assert.deepEqual(insight.suggestion, { key: 'short_walk', label: '15 min gentle walk', minutes: 15 });
    assert.equal(insight.accepted, false);
    assert.equal(insight.source, 'rules');
  });

  it('"Share report" is available when there is 14-day data', async () => {
    assert.deepEqual((await dash()).report, { windowDays: 14, available: true });
  });

  describe('Log a reading', () => {
    const log = (body) => anna.post('/v1/me/vitals/readings', body);

    it('logs blood pressure and shows it as the newest logged value', async () => {
      const r = await log({ metric: 'blood_pressure', systolic: 125, diastolic: 82 });
      assert.equal(r.status, 201);
      assert.equal(r.body.duplicate, false);
      assert.equal(r.body.advice, null);
      const bp = (await dash()).logged.find((l) => l.metric === 'blood_pressure');
      assert.deepEqual([bp.value, bp.when], ['125/82', 'Today 09:41']);
    });

    it('treats a repeated submission (same timestamp) as a duplicate, not a second row', async () => {
      const at = (await env.instant(0, '09:30')).toISOString();
      assert.equal((await log({ metric: 'blood_pressure', systolic: 120, diastolic: 80, recordedAt: at })).status, 201);
      const again = await log({ metric: 'blood_pressure', systolic: 120, diastolic: 80, recordedAt: at });
      assert.equal(again.status, 200);
      assert.equal(again.body.duplicate, true);
      const rows = await env.pool.query("SELECT count(*)::int n FROM timeseries WHERE member_id=$1 AND metric_type='blood_pressure_systolic' AND recorded_at=$2", [anna.id, at]);
      assert.equal(rows.rows[0].n, 1);
    });

    it('converts mmol/L to mg/dL and pounds to kilograms, and stores the fasting context', async () => {
      const g = await log({ metric: 'blood_glucose', value: 5.5, unit: 'mmol/L', context: 'fasting' });
      assert.equal(g.body.reading.value, '99');
      const w = await log({ metric: 'weight', value: 150, unit: 'lb' });
      assert.equal(w.body.reading.value, '68');
      const row = (await env.pool.query("SELECT metadata FROM timeseries WHERE member_id=$1 AND metric_type='blood_glucose' ORDER BY recorded_at DESC LIMIT 1", [anna.id])).rows[0];
      assert.equal(row.metadata.context, 'fasting');
    });

    it('adds a safety hint that points to the matching emergency protocol', async () => {
      const low = await log({ metric: 'blood_glucose', value: 62, recordedAt: (await env.instant(0, '09:20')).toISOString() });
      assert.deepEqual([low.body.advice.level, low.body.advice.protocol], ['urgent', 'low_blood_sugar']);
      const high = await log({ metric: 'blood_glucose', value: 320, recordedAt: (await env.instant(0, '09:21')).toISOString() });
      assert.equal(high.body.advice.protocol, 'very_high_sugar');
      const bp = await log({ metric: 'blood_pressure', systolic: 185, diastolic: 110, recordedAt: (await env.instant(0, '09:22')).toISOString() });
      assert.equal(bp.body.advice.protocol, 'very_high_bp');
      assert.equal((await log({ metric: 'blood_glucose', value: 100, recordedAt: (await env.instant(0, '09:23')).toISOString() })).body.advice, null);
    });

    it('an urgent recent reading replaces the insight with "check your readings"', async () => {
      const fresh = await env.createUser();
      await env.api('POST', '/v1/me/vitals/readings', fresh.token, { metric: 'blood_glucose', value: 55 });
      await env.pool.query(
        `INSERT INTO timeseries (member_id, provider, metric_type, aggregation, recorded_at, local_date, value, unit)
         VALUES ($1,'garmin','steps','daily_total',$2,$3,100,'count')`,
        [fresh.id, env.now, new Intl.DateTimeFormat('en-CA', { timeZone: env.timeZone }).format(env.now)]);
      assert.equal((await env.api('GET', '/v1/me/vitals', fresh.token)).body.insight.title, 'Check your latest readings');
    });

    it('rejects implausible, malformed and out-of-window readings', async () => {
      const bad = [
        { metric: 'blood_pressure', systolic: 80, diastolic: 90 },
        { metric: 'blood_pressure', systolic: 400, diastolic: 80 },
        { metric: 'blood_pressure', systolic: 120 },
        { metric: 'blood_glucose', value: 5 },
        { metric: 'blood_glucose', value: 700 },
        { metric: 'blood_glucose', value: 40, unit: 'mmol/L' },
        { metric: 'blood_glucose', value: '98' },
        { metric: 'weight', value: 0 },
        { metric: 'spo2', value: 120 },
        { metric: 'steps', value: 5 },
        {},
      ];
      for (const body of bad) assert.equal((await log(body)).status, 422, JSON.stringify(body));
      assert.equal((await log({ metric: 'weight', value: 70, recordedAt: (await env.instant(0, '12:00')).toISOString() })).body.error.code, 'reading_in_future');
      assert.equal((await log({ metric: 'weight', value: 70, recordedAt: new Date(env.now.getTime() - 40 * 86_400_000).toISOString() })).body.error.code, 'reading_too_old');
      assert.equal((await log({ metric: 'weight', value: 70, recordedAt: 'yesterday' })).status, 422);
    });
  });

  describe('reading history', () => {
    it('pages through blood pressure newest first, with the pair formatted as one value', async () => {
      const first = (await anna.get('/v1/me/vitals/readings?metric=blood_pressure&limit=2')).body;
      assert.equal(first.items.length, 2);
      assert.equal(first.hasMore, true);
      assert.match(first.items[0].value, /^\d+\/\d+$/);
      assert.ok(new Date(first.items[0].recordedAt) >= new Date(first.items[1].recordedAt));
      const second = (await anna.get(`/v1/me/vitals/readings?metric=blood_pressure&limit=100&cursor=${encodeURIComponent(first.nextCursor)}`)).body;
      assert.ok(second.items.length >= 1);
      const seen = new Set(first.items.map((i) => i.recordedAt));
      assert.ok(second.items.every((i) => !seen.has(i.recordedAt)), 'no overlap between pages');
      assert.equal(second.hasMore, false);
    });

    it('validates the query', async () => {
      assert.equal((await anna.get('/v1/me/vitals/readings')).status, 422);
      assert.equal((await anna.get('/v1/me/vitals/readings?metric=steps')).status, 422);
      assert.equal((await anna.get('/v1/me/vitals/readings?metric=weight&limit=0')).status, 422);
      assert.equal((await anna.get('/v1/me/vitals/readings?metric=weight&cursor=garbage')).body.error.code, 'invalid_cursor');
    });
  });

  describe('Accept the suggested walk', () => {
    it('creates today\'s task once and shows it on Today with progress from the watch', async () => {
      const key = (await dash()).insight.suggestion.key;
      const first = await anna.post('/v1/me/vitals/insight/accept', { key });
      assert.equal(first.status, 200);
      assert.equal(first.body.alreadyAccepted, false);
      assert.deepEqual([first.body.task.title, first.body.task.target, first.body.task.unit], ['15 min gentle walk', 15, 'min']);
      assert.equal((await anna.post('/v1/me/vitals/insight/accept', { key })).body.alreadyAccepted, true);
      assert.equal((await env.pool.query("SELECT count(*)::int n FROM care_tasks WHERE member_id=$1 AND kind='activity'", [anna.id])).rows[0].n, 1);
      assert.equal((await dash()).insight.accepted, true);

      const walk = (await anna.get('/v1/me/today')).body.essentials.items.find((i) => i.title === '15 min gentle walk');
      assert.equal(walk.statusLabel, '0 of 15 min');
      await env.pool.query(
        `INSERT INTO timeseries (member_id, provider, metric_type, aggregation, recorded_at, local_date, value, unit)
         VALUES ($1,'garmin','active_minutes','interval',$2,$3,16,'min')`,
        [anna.id, env.now, new Intl.DateTimeFormat('en-CA', { timeZone: env.timeZone }).format(env.now)]);
      // When a row is inserted directly into the DB without HTTP, invalidate the cache if present
      await anna.post('/v1/me/tasks/' + first.body.task.id + '/sync', {}).catch(() => {});
      const done = (await anna.get('/v1/me/today?nocache=1')).body.essentials.items.find((i) => i.title === '15 min gentle walk');
      assert.equal(done.status, 'done');
    });

    it('rejects a suggestion that is not on offer, and malformed keys', async () => {
      assert.equal((await anna.post('/v1/me/vitals/insight/accept', { key: 'something_else' })).body.error.code, 'no_such_suggestion');
      assert.equal((await anna.post('/v1/me/vitals/insight/accept', { key: 'Bad Key!' })).status, 422);
      assert.equal((await anna.post('/v1/me/vitals/insight/accept', {})).status, 422);
    });
  });

  it('a member with no data gets an empty-but-valid screen', async () => {
    const empty = await env.createUser();
    const d = (await env.api('GET', '/v1/me/vitals', empty.token)).body;
    assert.equal(d.syncedLabel, 'No watch connected');
    assert.equal(d.insight, null);
    assert.deepEqual(d.logged, []);
    assert.deepEqual([d.watch.steps, d.watch.sleep, d.watch.restingHeartRate], [null, null, null]);
    assert.equal(d.sleep.note, 'No sleep data yet.');
    assert.equal(d.sleep.days.length, 7);
    assert.equal(d.report.available, false);
  });

  it('is isolated per member', async () => {
    const ben = await env.createUser();
    const d = (await env.api('GET', '/v1/me/vitals', ben.token)).body;
    assert.deepEqual(d.logged, []);
    assert.equal((await env.api('GET', '/v1/me/vitals/readings?metric=blood_pressure', ben.token)).body.items.length, 0);
  });
});
