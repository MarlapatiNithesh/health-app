import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';

const UNKNOWN = '00000000-0000-4000-8000-000000000000';

describe('Emergency / crisis screen', () => {
  let env; let anna;
  before(async () => { env = await createTestEnv({ clock: '09:41' }); anna = await seedAnna(env, { appointments: false }); });
  after(async () => { await env.close(); });
  const overview = async () => (await anna.get('/v1/me/emergency')).body;
  const alerts = () => env.sent.filter((m) => m.template === 'EMERGENCY_ALERT');

  it('requires authentication', async () => {
    assert.equal((await env.api('GET', '/v1/me/emergency')).status, 401);
    assert.equal((await env.api('POST', '/v1/me/emergency/alerts', null, {})).status, 401);
  });

  it('"Call emergency services": number, label and hint', async () => {
    assert.deepEqual((await overview()).call, {
      number: '112', label: 'Call emergency services', hint: 'for chest pain, fainting, trouble breathing',
    });
  });

  it('offers the five triage protocols from the design', async () => {
    const { protocols } = await overview();
    assert.deepEqual(protocols.map((p) => p.title), ['Low blood sugar', 'Very high sugar', 'Chest pain', 'Very high blood pressure', 'Hard to breathe']);
  });

  it('low blood sugar: the four steps, the 15 minute timer between 3 and 4, and the warning box', async () => {
    const low = (await overview()).protocols.find((p) => p.key === 'low_blood_sugar');
    assert.equal(low.subtitle, 'shaky, sweaty, confused');
    assert.deepEqual(low.steps.map((s) => s.text), [
      'Sit down now. Do not drive or walk alone.',
      'Take 15 g of fast sugar: 3 glucose tablets or 150 ml of juice.',
      'Wait 15 minutes, then check your sugar.',
      'Still below 70 mg/dL or still unwell? Repeat step 2 once.',
    ]);
    assert.deepEqual(low.steps.map((s) => s.timerMinutes), [null, null, 15, null]);
    assert.deepEqual(low.warning, { title: 'Confused, cannot swallow, or fainted?', text: 'Call 112. Give nothing to eat or drink.' });
    assert.equal(low.attribution, 'Steps from your care plan with Dr. K. Weber');
  });

  it('other protocols are labelled as general guidance and use the configured emergency number', async () => {
    const chest = (await overview()).protocols.find((p) => p.key === 'chest_pain');
    assert.equal(chest.source, 'default');
    assert.match(chest.attribution, /General guidance/);
    assert.ok(chest.steps[0].text.includes('112'));
    await env.api('PUT', '/v1/me/care/settings', anna.token, { emergencyNumber: '911' });
    const after = (await overview());
    assert.equal(after.call.number, '911');
    assert.ok(after.protocols.find((p) => p.key === 'chest_pain').steps[0].text.includes('911'));
    await env.api('PUT', '/v1/me/care/settings', anna.token, { emergencyNumber: '112' });
  });

  it('a protocol authored in the care plan overrides the default', async () => {
    const put = await env.api('PUT', '/v1/me/care/settings', anna.token, {
      emergencyProtocols: [{ key: 'chest_pain', title: 'Chest pain', steps: [{ text: 'Use your GTN spray, then call {number}.' }], warning: null }],
    });
    assert.equal(put.status, 200);
    const chest = (await overview()).protocols.find((p) => p.key === 'chest_pain');
    assert.deepEqual([chest.source, chest.steps[0].text, chest.attribution], ['care_plan', 'Use your GTN spray, then call 112.', 'Steps from your care plan with Dr. K. Weber']);
  });

  it('medical ID: patient, age, conditions, medications, contacts', async () => {
    const { medicalId } = await overview();
    assert.equal(medicalId.patient.summary, 'Anna · Type 2 diabetes, hypertension');
    assert.equal(medicalId.patient.ageLabel, '62 yrs');
    assert.equal(medicalId.patient.bloodGroup, 'O+');
    assert.deepEqual(medicalId.medications, ['Metformin', 'Amlodipine', 'Atorvastatin']);
    assert.deepEqual(medicalId.contacts.map((c) => c.label), ['Daniel (caregiver)', 'Dr. K. Weber']);
    assert.ok(!JSON.stringify(medicalId).includes('Nurse Joy'), 'only caregivers and doctors appear on the lock screen');
  });

  it('lists who can be alerted and whether they can be emailed', async () => {
    const { alertTargets } = await overview();
    assert.deepEqual(alertTargets.map((t) => [t.name, t.canEmail]).sort(), [['Daniel', true], ['Dr. K. Weber', true]]);
  });

  describe('raising an alert', () => {
    const body = { kind: 'sos', symptom: 'low_blood_sugar', location: { lat: 12.97, lng: 77.59, accuracyMeters: 20 } };

    it('SOS notifies the caregiver and the doctor with location, vitals and medical summary', async () => {
      env.sent.length = 0;
      const r = await anna.post('/v1/me/emergency/alerts', body);
      assert.equal(r.status, 201);
      assert.equal(r.body.reachedAnyone, true);
      assert.deepEqual(r.body.notified.map((n) => [n.name, n.status]).sort(), [['Daniel', 'sent'], ['Dr. K. Weber', 'sent']]);
      assert.deepEqual(alerts().map((m) => m.to).sort(), ['daniel@family.test', 'weber@clinic.test']);
      const p = alerts()[0].params;
      assert.equal(p.PATIENT_NAME, 'Anna Mercer');
      assert.equal(p.SYMPTOM, 'low blood sugar');
      assert.equal(p.MAPS_URL, 'https://www.google.com/maps?q=12.97,77.59');
      assert.equal(p.VITALS_SUMMARY, 'BP 132/84 mmHg (Yesterday 19:40), glucose 118 mg/dL (Yesterday 07:55), resting HR 68 bpm, SpO2 97 %');
      assert.match(p.MEDICAL_SUMMARY, /Type 2 diabetes, Hypertension/);
      assert.match(p.MEDICAL_SUMMARY, /Blood group O\+/);
    });

    it('persists an audit event with the vitals snapshot and who was told', async () => {
      const row = (await env.pool.query('SELECT kind, symptom, location, vitals, notified FROM emergency_events WHERE member_id=$1 ORDER BY created_at DESC LIMIT 1', [anna.id])).rows[0];
      assert.equal(row.kind, 'sos');
      assert.equal(row.symptom, 'low_blood_sugar');
      assert.deepEqual(row.location, { lat: 12.97, lng: 77.59, accuracyMeters: 20 });
      assert.equal(row.vitals.bloodPressure.systolic, 132);
      assert.equal(row.notified.length, 2);
    });

    it('"Alert Daniel" notifies only the chosen contact', async () => {
      env.sent.length = 0;
      const r = await anna.post('/v1/me/emergency/alerts', { kind: 'caregiver_alert', contactIds: [anna.daniel.id], location: body.location });
      assert.equal(r.body.notified.length, 1);
      assert.deepEqual(alerts().map((m) => m.to), ['daniel@family.test']);
    });

    it('defaults a caregiver alert to caregivers only', async () => {
      env.sent.length = 0;
      await anna.post('/v1/me/emergency/alerts', { kind: 'caregiver_alert' });
      assert.deepEqual(alerts().map((m) => m.to), ['daniel@family.test']);
    });

    it('still records the event and reports honestly when a mail provider fails', async () => {
      env.mail.fail = true;
      const r = await anna.post('/v1/me/emergency/alerts', body);
      env.mail.fail = false;
      assert.equal(r.status, 201);
      assert.equal(r.body.reachedAnyone, false);
      assert.ok(r.body.notified.every((n) => n.status === 'failed'));
      assert.ok((await env.pool.query('SELECT 1 FROM emergency_events WHERE id=$1', [r.body.event.id])).rowCount === 1);
    });

    it('marks contacts without an email address', async () => {
      const r = await anna.post('/v1/me/emergency/alerts', { kind: 'sos', contactIds: [anna.noEmail.id] });
      assert.deepEqual(r.body.notified.map((n) => n.status), ['no_email']);
      assert.equal(r.body.reachedAnyone, false);
    });

    it('works with no location and no contacts (the member can still dial the emergency number)', async () => {
      const lonely = await env.createUser({ consent: false });
      const r = await env.api('POST', '/v1/me/emergency/alerts', lonely.token, { kind: 'sos' });
      assert.equal(r.status, 201);
      assert.equal(r.body.warning, 'no_contacts');
      assert.equal((await env.api('GET', '/v1/me/emergency', lonely.token)).status, 200, 'emergency is not behind the clinical consent gate');
    });

    it('rejects bad input without creating an event', async () => {
      const before = (await env.pool.query('SELECT count(*)::int n FROM emergency_events WHERE member_id=$1', [anna.id])).rows[0].n;
      const bad = [
        { location: { lat: 91, lng: 10 } },
        { location: { lat: 10, lng: 181 } },
        { location: { lat: 'x', lng: 10 } },
        { symptom: 'Low Sugar!' },
        { kind: 'nuclear' },
        { contactIds: [] },
        { contactIds: ['nope'] },
        { contactIds: Array.from({ length: 6 }, () => UNKNOWN) },
        { note: 'x'.repeat(301) },
        { location: { lat: 1, lng: 1, extra: true } },
      ];
      for (const b of bad) assert.equal((await anna.post('/v1/me/emergency/alerts', b)).status, 422, JSON.stringify(b));
      assert.equal((await anna.post('/v1/me/emergency/alerts', { contactIds: [UNKNOWN] })).status, 404);
      assert.equal((await env.pool.query('SELECT count(*)::int n FROM emergency_events WHERE member_id=$1', [anna.id])).rows[0].n, before);
    });

    it('cannot alert another member\'s contacts, and does not expose their history', async () => {
      const ben = await env.createUser();
      assert.equal((await env.api('POST', '/v1/me/emergency/alerts', ben.token, { contactIds: [anna.daniel.id] })).status, 404);
      assert.equal((await env.api('GET', '/v1/me/emergency/alerts', ben.token)).body.items.length, 0);
    });

    it('lists history newest first and validates the limit', async () => {
      const list = (await anna.get('/v1/me/emergency/alerts?limit=2')).body.items;
      assert.equal(list.length, 2);
      assert.ok(new Date(list[0].createdAt) >= new Date(list[1].createdAt));
      assert.equal((await anna.get('/v1/me/emergency/alerts?limit=0')).status, 422);
    });

    it('rate limits alert spam (10 per minute per client)', async () => {
      const pinned = { 'X-Forwarded-For': '198.18.0.1' };
      const statuses = [];
      for (let i = 0; i < 12; i += 1) {
        statuses.push((await env.api('POST', '/v1/me/emergency/alerts', anna.token, { kind: 'caregiver_alert' }, pinned)).status);
      }
      assert.ok(statuses.includes(429), statuses.join());
    });
  });
});
