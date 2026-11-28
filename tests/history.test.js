import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';

describe('history: medicine doses and vital signs, in plain words', () => {
  let env; let anna;
  before(async () => { env = await createTestEnv(); anna = await seedAnna(env); });
  after(async () => { await env.close(); });

  it('dose history groups doses by day with friendly day names and a summary', async () => {
    const res = await anna.get('/v1/me/care/history?days=3');
    assert.equal(res.status, 200);
    assert.equal(res.body.windowDays, 3);
    assert.ok(res.body.days.length >= 1);
    assert.equal(res.body.days[0].label, 'Today');
    for (const day of res.body.days) {
      assert.equal(day.total, day.items.length);
      for (const item of day.items) {
        assert.ok(['taken', 'missed', 'skipped', 'snoozed', 'due', 'upcoming'].includes(item.status));
        assert.ok(item.statusLabel, 'every dose has words, not just a colour');
      }
    }
  });

  it('a past dose that was never taken shows as missed, and taking a dose is reflected', async () => {
    const before = await anna.get('/v1/me/care/history?days=3');
    const yesterday = before.body.days.find((d) => d.label === 'Yesterday');
    assert.ok(yesterday, 'yesterday is listed');
    assert.ok(yesterday.items.every((i) => i.status === 'missed'));
    assert.equal(before.body.summary.missed >= 1, true);

    const dose = (await anna.get('/v1/me/care/plan')).body.medication.items.find((d) => ['due', 'upcoming', 'pending'].includes(d.status));
    assert.equal((await anna.post(`/v1/me/care/doses/${dose.id}/take`, {})).status, 200);
    const after = await anna.get('/v1/me/care/history?days=3');
    assert.equal(after.body.days[0].taken, before.body.days[0].taken + 1);
    assert.match(after.body.days[0].items.find((i) => i.id === dose.id).statusLabel, /^Taken at /);
  });

  it('rejects a silly history window', async () => {
    assert.equal((await anna.get('/v1/me/care/history?days=0')).status, 422);
    assert.equal((await anna.get('/v1/me/care/history?days=500')).status, 422);
  });

  it('blood pressure history gives each reading a plain status, grouped by day, with a summary', async () => {
    const res = await anna.get('/v1/me/vitals/history?metric=blood_pressure&days=30');
    assert.equal(res.status, 200);
    assert.equal(res.body.metric, 'blood_pressure');
    assert.ok(res.body.summary.count >= 1);
    assert.match(res.body.summary.latest.value, /^\d+\/\d+$/);
    const reading = res.body.days[0].items[0];
    assert.ok(['good', 'watch', 'high', 'low', 'urgent'].includes(reading.status));
    assert.ok(reading.statusLabel);
    assert.ok(reading.source);
  });

  it('blood sugar history, weight has no judgement, and unknown metrics are refused', async () => {
    const sugar = await anna.get('/v1/me/vitals/history?metric=blood_glucose&days=30');
    assert.equal(sugar.status, 200);
    assert.ok(sugar.body.summary.count >= 1);
    assert.equal(typeof sugar.body.summary.average, 'number');

    const weight = await anna.get('/v1/me/vitals/history?metric=weight&days=30');
    assert.equal(weight.status, 200);
    for (const day of weight.body.days) for (const item of day.items) assert.equal(item.statusLabel, null);

    assert.equal((await anna.get('/v1/me/vitals/history?metric=sleep&days=30')).status, 422);
    assert.equal((await anna.get('/v1/me/vitals/history')).status, 422);
  });

  it('a new member sees empty history, not made-up readings', async () => {
    const fresh = await env.createUser();
    const bp = await env.api('GET', '/v1/me/vitals/history?metric=blood_pressure&days=30', fresh.token);
    assert.equal(bp.status, 200);
    assert.equal(bp.body.summary.count, 0);
    assert.deepEqual(bp.body.days, []);
    const doses = await env.api('GET', '/v1/me/care/history?days=7', fresh.token);
    assert.equal(doses.body.summary.total, 0);
  });
});
