import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';

describe('Meals, MediBot and Guardian screens: history and plain-language answers', () => {
  let env; let anna; let fresh;
  before(async () => { env = await createTestEnv(); anna = await seedAnna(env); fresh = await env.createUser(); });
  after(async () => { await env.close(); });

  it('meal history lists meals by day with friendly names, times, water and a summary', async () => {
    assert.equal((await anna.post('/v1/me/nutrition/meals', { title: 'Porridge with banana', mealType: 'breakfast', calories: 320 })).status, 201);
    assert.equal((await anna.post('/v1/me/nutrition/meals', { title: 'Dal and rice', mealType: 'lunch', calories: 540 })).status, 201);
    assert.equal((await anna.post('/v1/me/nutrition/water', { glasses: 2 })).status, 201);

    const res = await anna.get('/v1/me/nutrition/history?days=7');
    assert.equal(res.status, 200);
    assert.equal(res.body.windowDays, 7);
    assert.equal(res.body.summary.mealCount, 2);
    assert.equal(res.body.summary.averageKcal, 860);
    const today = res.body.days[0];
    assert.equal(today.label, 'Today');
    assert.equal(today.calories, 860);
    assert.equal(today.waterGlasses, 2);
    assert.deepEqual(today.meals.map((m) => m.mealLabel).sort(), ['Breakfast', 'Lunch']);
    for (const meal of today.meals) assert.match(meal.time, /^\d{2}:\d{2}$/);

    assert.equal((await anna.get('/v1/me/nutrition/history?days=0')).status, 422);
    assert.equal((await anna.get('/v1/me/nutrition/history?days=500')).status, 422);
  });

  it('a new member has an empty meal history, not made-up meals', async () => {
    const res = await env.api('GET', '/v1/me/nutrition/history?days=14', fresh.token);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.days, []);
    assert.equal(res.body.summary.averageKcal, null);
  });

  it('MediBot keeps a readable list of past conversations, only the member\'s own', async () => {
    const chat = await anna.post('/medibot/chat', { message: 'I have had a headache since this morning' });
    assert.equal(chat.status, 200);
    const mine = await anna.get('/medibot/history');
    assert.equal(mine.status, 200);
    assert.equal(mine.body.items.length, 1);
    const item = mine.body.items[0];
    assert.equal(item.title, 'I have had a headache since this morning');
    assert.equal(item.questionCount, 1);
    assert.ok(item.concern.label && item.state.label, 'every conversation has words for how worried to be and whether it finished');
    assert.ok(item.startedAt);

    const theirs = await env.api('GET', '/medibot/history', fresh.token);
    assert.deepEqual(theirs.body.items, []);
  });

  it('guardian triggers and alerts are written in plain words', async () => {
    const before = (await anna.get('/v1/me/guardians')).body;
    for (const t of before.triggers) {
      assert.ok(t.plainTitle && t.plainText, `${t.key} has plain wording`);
      assert.ok(!/systolic|mmHg|biometric/i.test(t.plainText), `${t.key}: no jargon in the plain text`);
    }

    const enrol = await anna.post('/v1/me/guardians', { contactId: anna.daniel.id, relationship: 'Son', accessLevel: 'primary', alertChannels: ['email'] });
    assert.equal(enrol.status, 201);
    const guardianId = enrol.body.guardian.id;

    await env.pool.query(
      `INSERT INTO guardian_alert_log (member_id, trigger_key, detail, recipients) VALUES ($1, 'missed_medication', 'Metformin overdue', $2::jsonb)`,
      [anna.id, JSON.stringify([{ guardianId, channel: 'email', status: 'sent' }, { guardianId: '00000000-0000-0000-0000-000000000000', channel: 'email', status: 'failed' }])],
    );
    const alerts = (await anna.get('/v1/me/guardians/alerts')).body.items;
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].title, 'A missed medicine');
    assert.equal(alerts[0].day, 'Today');
    assert.match(alerts[0].time, /^\d{2}:\d{2}$/);
    assert.equal(alerts[0].told[0].delivered, true);
    assert.equal(alerts[0].told[0].label, 'Message sent');
    assert.equal(alerts[0].told[1].delivered, false);
    assert.equal(alerts[0].told[1].name, 'A guardian');

    const status = (await anna.get('/v1/me/guardians/status')).body;
    for (const b of status.breached) assert.ok(b.plainTitle, 'a breach has a plain title');
  });
});
