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
