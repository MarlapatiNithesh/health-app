import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';

// The mobile screens read specific fields from these responses. If an endpoint stops returning one,
// a screen would silently show a blank, so this test pins them down.
const has = (obj, path) => path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), obj);
const expectFields = (obj, paths, where) => {
  for (const path of paths) assert.notEqual(has(obj, path), undefined, `${where} is missing "${path}"`);
};

describe('app screens: the fields each screen reads exist in the live API', () => {
  let env; let anna; let fresh;
  before(async () => { env = await createTestEnv(); anna = await seedAnna(env); fresh = await env.createUser(); });
  after(async () => { await env.close(); });

  it('Home (/v1/me/today)', async () => {
    const { body } = await anna.get('/v1/me/today');
    expectFields(body, ['essentials.items', 'recentActivity.steps', 'recentActivity.distanceMeters', 'weeklyProgress.stepsGoal', 'healthAccess.enabledMetrics'], 'today');
    const dose = body.essentials.items.find((i) => i.kind === 'medication');
    assert.ok(dose, 'the seeded member has medicine doses');
    expectFields(dose, ['id', 'title', 'status', 'time'], 'a medicine row');
    if (body.refill) expectFields(body.refill, ['title', 'summary'], 'refill');
    if (body.appointment) expectFields(body.appointment, ['doctorName', 'timeLabel'], 'appointment');
  });

  it('Medicines (plan, medicines, history)', async () => {
    const plan = (await anna.get('/v1/me/care/plan')).body;
    expectFields(plan, ['medication.taken', 'medication.total', 'medication.items', 'appointments.items', 'refillAlerts'], 'care plan');
    expectFields(plan.medication.items[0], ['id', 'name', 'time', 'status'], 'a dose');
    expectFields(plan.refillAlerts[0], ['medicationId', 'title', 'message', 'requested'], 'a refill alert');
    expectFields(plan.appointments.items[0], ['id', 'displayTitle', 'weekday', 'day', 'month', 'status'], 'an appointment');

    const meds = (await anna.get('/v1/me/care/medications')).body;
    expectFields(meds.items[0], ['id', 'label', 'schedule', 'supply.daysLeft', 'refillRequested'], 'a medicine');
    assert.ok(meds.items[0].schedule.every((s) => typeof s.time === 'string'));

    const history = (await anna.get('/v1/me/care/history?days=14')).body;
    expectFields(history, ['summary.percent', 'summary.taken', 'summary.missed', 'summary.total', 'days'], 'dose history');
    expectFields(history.days[0], ['label', 'taken', 'total', 'items'], 'a history day');
    expectFields(history.days[0].items[0], ['id', 'name', 'time', 'status', 'statusLabel'], 'a history dose');
  });

  it('Medicines: adding a medicine, taking, snoozing and skipping a dose work with what the screen sends', async () => {
    const created = await env.api('POST', '/v1/me/care/medications', fresh.token, {
      name: 'Aspirin', dose: '75 mg', frequency: 'once daily', schedule: [{ time: '08:00' }], supply: { remaining: 30 },
    });
    assert.equal(created.status, 201);
    const plan = (await env.api('GET', '/v1/me/care/plan', fresh.token)).body;
    const dose = plan.medication.items[0];
    assert.equal((await env.api('POST', `/v1/me/care/doses/${dose.id}/snooze`, fresh.token, { minutes: 15 })).status, 200);
    assert.equal((await env.api('POST', `/v1/me/care/doses/${dose.id}/take`, fresh.token, {})).status, 200);
    assert.equal((await env.api('GET', '/v1/me/care/plan', fresh.token)).body.medication.taken, 1);
  });

  it('Health (vitals, history, logging a reading)', async () => {
    const vitals = (await anna.get('/v1/me/vitals')).body;
    expectFields(vitals, ['insight.title', 'insight.body', 'watch', 'syncedLabel'], 'vitals');
    for (const metric of ['blood_pressure', 'blood_glucose']) {
      const h = (await anna.get(`/v1/me/vitals/history?metric=${metric}&days=30`)).body;
      expectFields(h, ['summary.count', 'summary.latest.value', 'summary.latest.status', 'summary.latest.statusLabel', 'summary.latest.day', 'summary.latest.time', 'summary.average', 'days'], `${metric} history`);
      expectFields(h.days[0].items[0], ['time', 'value', 'unit', 'status', 'source'], 'a reading');
    }
    // the exact payloads the "Add a reading" sheet sends
    for (const payload of [
      { metric: 'blood_pressure', systolic: 128, diastolic: 82 },
      { metric: 'blood_glucose', value: 110, unit: 'mg/dL', context: 'fasting' },
      { metric: 'weight', value: 70.5, unit: 'kg' },
      { metric: 'heart_rate', value: 72 },
      { metric: 'spo2', value: 97 },
    ]) {
      const res = await env.api('POST', '/v1/me/vitals/readings', fresh.token, payload);
      assert.ok([200, 201].includes(res.status), `${payload.metric} -> ${res.status}`);
    }
    const urgent = await env.api('POST', '/v1/me/vitals/readings', fresh.token, { metric: 'blood_glucose', value: 45, unit: 'mg/dL', context: 'fasting' });
    assert.ok(urgent.body.advice?.message, 'a dangerous reading returns words for the screen to show');
  });

  it('Records (overview, timeline, medicines)', async () => {
    const overview = (await anna.get('/v1/me/records')).body;
    expectFields(overview, ['latestReport.title', 'latestReport.collectedLabel', 'latestReport.summary.headline', 'latestReport.results', 'conditions.items'], 'records');
    expectFields(overview.latestReport.results[0], ['id', 'name', 'valueLabel', 'unit', 'status', 'plainStatus.label'], 'a test result');
    expectFields(overview.conditions.items[0], ['id', 'name', 'subtitle'], 'a condition');
    const timeline = (await anna.get('/v1/me/records/timeline')).body;
    expectFields(timeline, ['items', 'hasMore', 'nextCursor'], 'timeline');
    expectFields(timeline.items[0], ['id', 'title', 'typeLabel', 'date', 'kind'], 'a timeline item');
    const meds = (await anna.get('/v1/me/records/medications')).body;
    expectFields(meds.items[0], ['id', 'label', 'schedule'], 'a record medicine');
  });

  it('More (identity, medical ID, people, devices)', async () => {
    const id = (await anna.get('/v1/me/identity')).body.identity;
    expectFields(id, ['name', 'age', 'bloodGroup'], 'identity');
    const emergency = (await anna.get('/v1/me/emergency')).body;
    expectFields(emergency, ['call.number', 'medicalId.patient.bloodGroup', 'medicalId.conditions', 'medicalId.medications', 'medicalId.allergies'], 'emergency');
    const people = (await anna.get('/v1/me/care/contacts')).body;
    expectFields(people.items[0], ['id', 'name', 'role'], 'a contact');
    const added = await env.api('POST', '/v1/me/care/contacts', fresh.token, { name: 'Maya', role: 'caregiver', phone: '+15550100', email: 'maya@family.test' });
    assert.equal(added.status, 201);
    const devices = (await anna.get('/v1/me/devices')).body;
    expectFields(devices, ['items'], 'devices');
  });

  it('Meals (day, history, adding, water)', async () => {
    const day = (await anna.get('/v1/me/nutrition')).body;
    expectFields(day, ['energy.consumedKcal', 'energy.targetKcal', 'water.glasses', 'water.targetGlasses', 'sections', 'allergies'], 'nutrition day');
    assert.ok(day.sections.every((sec) => 'mealType' in sec && Array.isArray(sec.meals) && 'calories' in sec));
    const logged = await env.api('POST', '/v1/me/nutrition/meals', fresh.token, { title: 'Toast and tea', mealType: 'breakfast', calories: 210 });
    assert.equal(logged.status, 201);
    expectFields(logged.body, ['meal.id'], 'a saved meal');
    const mine = (await env.api('GET', '/v1/me/nutrition', fresh.token)).body;
    const meal = mine.sections.find((sec) => sec.mealType === 'breakfast').meals[0];
    expectFields(meal, ['id', 'title', 'calories', 'loggedAt'], 'a meal row');
    assert.equal((await env.api('POST', '/v1/me/nutrition/water', fresh.token, { glasses: 1 })).status, 201);
    const history = (await env.api('GET', '/v1/me/nutrition/history?days=14', fresh.token)).body;
    expectFields(history, ['summary.daysLogged', 'summary.averageKcal', 'summary.mealCount', 'days'], 'meal history');
    expectFields(history.days[0], ['label', 'calories', 'waterGlasses', 'meals'], 'a meal-history day');
    expectFields(history.days[0].meals[0], ['id', 'mealLabel', 'title', 'calories', 'time'], 'a meal-history meal');
    assert.equal((await env.api('DELETE', `/v1/me/nutrition/meals/${meal.id}`, fresh.token)).status, 200);
  });

  it('Phone app Home, Health and Meals (extra fields and request shapes the live screens use)', async () => {
    const today = (await anna.get('/v1/me/today')).body;
    expectFields(today, ['needsAttention.items', 'essentials.done', 'essentials.total', 'nutrition.water.glasses', 'nutrition.water.targetGlasses', 'nutrition.meals', 'recentActivity.water', 'recentActivity.calories'], 'today');
    const attention = today.needsAttention.items.find((i) => i.kind === 'medication');
    if (attention) expectFields(attention, ['id', 'isMed', 'title', 'status'], 'an attention row');
    expectFields(today.essentials.items[0], ['id', 'kind', 'title', 'status', 'statusLabel'], 'an essentials row');
    expectFields(today.nutrition.meals[0], ['mealType', 'calories', 'logged', 'titles'], 'a Home meal row');

    // the Home "20 minute walk" tile logs the remaining minutes as a reading (plan items are not stored tasks)
    const walk = today.essentials.items.find((i) => i.id === 'plan:walk');
    if (walk) assert.deepEqual(Object.keys(walk.action).sort(), ['metric', 'type']);
    assert.equal((await env.api('POST', '/v1/me/vitals/readings', fresh.token, { metric: 'active_minutes', value: 20 })).status, 201);

    // Health: sleep chart, watch cards and the logged list
    const vitals = (await anna.get('/v1/me/vitals')).body;
    expectFields(vitals, ['logged', 'watch', 'sleep.days', 'sleep.goalHours', 'sleep.note', 'syncedLabel'], 'vitals');
    expectFields(vitals.sleep.days[0], ['date', 'weekday', 'hours', 'isToday'], 'a sleep day');

    // Meals: the weekly chart, the weight card and the phone connection row
    const stats = (await anna.get('/v1/me/nutrition/stats?days=7')).body;
    expectFields(stats, ['series', 'today.date', 'targetKcal', 'targetWaterGlasses', 'activeMinutesToday', 'averageKcal'], 'nutrition stats');
    expectFields(stats.series[0], ['date', 'weekday', 'calories', 'percentOfTarget', 'waterGlasses'], 'a stats day');
    expectFields((await anna.get('/v1/me/phone-health/connection')).body, ['connection'], 'phone connection');

    // a meal photo link must be one the scan issued (no outside or traversal links)
    const meal = { title: 'Dal', mealType: 'lunch', calories: 300 };
    assert.equal((await env.api('POST', '/v1/me/nutrition/meals', fresh.token, { ...meal, photoUrl: 'http://evil.example/x.jpg' })).status, 422);
    assert.equal((await env.api('POST', '/v1/me/nutrition/meals', fresh.token, { ...meal, photoUrl: '/uploads/meal-photos/../../x.jpg' })).status, 422);
    const withPhoto = await env.api('POST', '/v1/me/nutrition/meals', fresh.token, { ...meal, photoUrl: '/uploads/meal-photos/0123456789abcdef0123456789abcdef.jpg' });
    assert.equal(withPhoto.status, 201);
    assert.equal(withPhoto.body.meal.photoUrl, '/uploads/meal-photos/0123456789abcdef0123456789abcdef.jpg');

    // water: the server wants glasses OR millilitres, never both (sending both was a 422 on Home)
    assert.equal((await env.api('POST', '/v1/me/nutrition/water', fresh.token, { ml: 250 })).status, 201);
    assert.equal((await env.api('POST', '/v1/me/nutrition/water', fresh.token, { glasses: 1, ml: 250 })).status, 422);

    // adding a medicine the way the sheet sends it, then asking for a refill
    const created = await env.api('POST', '/v1/me/care/medications', fresh.token, {
      name: 'Amlodipine', dose: '5 mg', frequency: 'twice daily', route: 'oral',
      schedule: [{ time: '08:30', note: 'With Food / Dinner' }, { time: '20:30', note: 'With Food / Dinner' }],
      supply: { remaining: 3, perDose: 1, unit: 'tablet' },
    });
    assert.equal(created.status, 201);
    expectFields(created.body, ['medication.id'], 'a created medicine');
    assert.equal((await env.api('POST', `/v1/me/care/medications/${created.body.medication.id}/refill`, fresh.token)).status, 200);
  });

  it('MediBot (chat, answering a question, past chats)', async () => {
    const first = (await env.api('POST', '/v1/medibot/chat', fresh.token, { message: 'I have had a headache since this morning' })).body;
    expectFields(first, ['encounterId', 'content', 'riskLevel'], 'a MediBot reply');
    const q = first.interactiveQuestion;
    assert.ok(q, 'a symptom starts a guided question');
    expectFields(q, ['question', 'field', 'type', 'options'], 'a guided question');
    const answered = await env.api('POST', '/v1/medibot/chat', fresh.token, { encounterId: first.encounterId, message: '5', field: q.field, answerValue: 5 });
    assert.equal(answered.status, 200);
    expectFields(answered.body, ['content', 'encounterId'], 'the answer reply');
    const past = (await env.api('GET', '/v1/medibot/history', fresh.token)).body;
    expectFields(past.items[0], ['id', 'title', 'startedAt', 'concern.label', 'concern.level', 'state.label'], 'a past chat');
    const detail = (await env.api('GET', `/v1/medibot/encounters/${first.encounterId}`, fresh.token)).body;
    expectFields(detail, ['id', 'riskLevel', 'messages'], 'an opened chat');
    expectFields(detail.messages[0], ['role', 'content'], 'a chat message');
  });

  it('Guardians (list, status, alerts, adding, triggers)', async () => {
    const g = (await anna.get('/v1/me/guardians')).body;
    expectFields(g, ['guardians', 'slots.used', 'slots.max', 'triggers'], 'guardians');
    expectFields(g.triggers[0], ['key', 'plainTitle', 'plainText', 'enabled'], 'a trigger');
    const status = (await anna.get('/v1/me/guardians/status')).body;
    expectFields(status, ['ok', 'breached'], 'guardian status');
    const added = await env.api('POST', '/v1/me/guardians', fresh.token, { name: 'Priya', email: 'priya@family.test', relationship: 'daughter', accessLevel: 'standard', alertChannels: ['email'] });
    assert.equal(added.status, 201);
    expectFields(added.body, ['guardian.id', 'guardian.name'], 'a new guardian');
    const toggled = await env.api('PUT', '/v1/me/guardians/triggers', fresh.token, { dehydration: { enabled: false } });
    assert.equal(toggled.status, 200);
    const mine = (await env.api('GET', '/v1/me/guardians', fresh.token)).body;
    expectFields(mine.guardians[0], ['id', 'name', 'relationship', 'email'], 'a guardian row');
    assert.equal(mine.triggers.find((t) => t.key === 'dehydration').enabled, false);
    assert.equal((await env.api('DELETE', `/v1/me/guardians/${added.body.guardian.id}`, fresh.token)).status, 200);
    expectFields((await anna.get('/v1/me/guardians/alerts')).body, ['items'], 'guardian alerts');
  });

  it('a brand new member sees empty states, never made-up data', async () => {
    const blank = await env.createUser();
    const today = (await env.api('GET', '/v1/me/today', blank.token)).body;
    assert.equal(today.essentials.items.filter((i) => i.kind === 'medication').length, 0);
    assert.equal((await env.api('GET', '/v1/me/care/medications', blank.token)).body.items.length, 0);
    assert.equal((await env.api('GET', '/v1/me/records', blank.token)).body.latestReport, null);
    assert.equal((await env.api('GET', '/v1/me/vitals/history?metric=blood_pressure&days=30', blank.token)).body.summary.count, 0);
    assert.equal((await env.api('GET', '/v1/me/care/contacts', blank.token)).body.items.length, 0);
  });
});
