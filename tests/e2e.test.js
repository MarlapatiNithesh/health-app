import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { uploadDocument } from './helpers/seed.js';

/**
 * One new member, start to finish, across every screen, exactly as a person would use the app.
 * Everything goes through the HTTP API; the database is only used to confirm what was persisted.
 */
describe('end to end: a new member uses every screen', () => {
  let env; let token; let memberId; let email;
  let weber; let daniel; let metformin; let amlodipine;
  let shareUrl;

  before(async () => { env = await createTestEnv({ clock: '09:12' }); });
  after(async () => { await env.close(); });
  const api = (method, path, body) => env.api(method, path, token, body);
  const get = (path) => api('GET', path);
  const post = (path, body) => api('POST', path, body);

  it('1. signs up, accepts the terms and lands on empty-but-valid screens', async () => {
    email = `e2e${Date.now()}@fitsure.test`;
    const res = await env.api('POST', '/auth/signup', null, { email, password: 'Correct-horse-9', fullName: 'Maya Rao', acceptTerms: true });
    assert.equal(res.status, 201);
    ({ accessToken: token } = res.body);
    memberId = res.body.member.id;
    await env.pool.query("UPDATE members SET timezone = 'Asia/Kolkata', dob = '1980-05-04', blood_group = 'B+' WHERE id = $1", [memberId]);
    assert.ok(env.sent.some((m) => m.template === 'VERIFY_EMAIL' && m.to === email), 'verification email sent');

    for (const path of ['/me/today', '/me/care/plan', '/me/records', '/me/vitals', '/me/emergency']) {
      const r = await get(path);
      assert.equal(r.status, 200, path);
      assert.ok(!JSON.stringify(r.body).includes('undefined'), `${path} has no undefined values`);
    }
    const records = (await get('/me/records')).body;
    assert.equal(records.latestReport, null);
    assert.equal(records.conditions.count, 0);
    assert.equal((await get('/me/today')).body.needsAttention.count >= 0, true);
  });

  it('2. sets up the care team and medications', async () => {
    weber = (await post('/me/care/contacts', { name: 'Dr. Priya Nair', role: 'doctor', specialty: 'Endocrinology', email: 'nair@clinic.test' })).body.contact;
    daniel = (await post('/me/care/contacts', { name: 'Arun', role: 'caregiver', email: 'arun@family.test' })).body.contact;
    metformin = (await post('/me/care/medications', { name: 'Metformin', dose: '500 mg', frequency: 'twice daily', startedAt: '2024-01-01T00:00:00Z', schedule: [{ time: '08:00', note: 'With breakfast' }, { time: '20:00' }], supply: { remaining: 12, perDose: 1 } })).body.medication;
    amlodipine = (await post('/me/care/medications', { name: 'Amlodipine', dose: '5 mg', schedule: [{ time: '09:00' }], supply: { remaining: 40 } })).body.medication;
    assert.ok(weber.id && daniel.id && metformin.id && amlodipine.id);
    assert.equal((await post('/medibot/patients/me/conditions', { name: 'Type 2 diabetes', onsetDate: '2022-03-01', details: { treatment: 'tablets', course: 'long_term' } })).status, 201);
    assert.equal((await api('PUT', '/me/care/settings', { missedDose: { enabled: true, repeatEveryMinutes: 30, repeatForMinutes: 120, notifyCaregiverAfterMinutes: 120, caregiverContactId: daniel.id } })).status, 200);
    assert.equal((await post('/me/care/appointments', { contactId: weber.id, startsAt: (await env.instant(3, '10:30')).toISOString() })).status, 201);
    assert.equal((await post('/me/care/appointments', { title: 'Yearly eye screening', dueBy: `${new Date(env.now).getUTCFullYear()}-12-31` })).status, 201);
  });

  it('3. Today shows the overdue dose and the missing logs, and taking the dose updates every screen', async () => {
    const today = (await get('/me/today')).body;
    const due = today.needsAttention.items.find((i) => /Metformin/i.test(i.title));
    assert.ok(due, 'the 08:00 metformin dose is overdue at 09:12');
    assert.ok(today.needsAttention.items.some((i) => i.status === 'missing'), 'missing logs are listed');

    const marked = await api('PATCH', `/me/today/tasks/${due.id}`, { status: 'done' });
    assert.equal(marked.status, 200);
    const supply = Number((await env.pool.query("SELECT details->'supply'->>'remaining' AS r FROM clinical_records WHERE id = $1", [metformin.id])).rows[0].r);
    assert.equal(supply, 11, 'supply drawn down once');

    const care = (await get('/me/care/plan')).body;
    assert.ok(care.medication.items.some((d) => d.id === due.id && /taken/i.test(d.status)), 'Care screen shows it as taken');
    assert.ok(!(await get('/me/today')).body.needsAttention.items.some((i) => i.id === due.id), 'no longer needs attention');
  });

  it('4. logs vitals; Vitals, Today and Records reflect them, and a dangerous value gets a safety hint', async () => {
    const bp = await post('/me/vitals/readings', { metric: 'blood_pressure', systolic: 128, diastolic: 82 });
    const gl = await post('/me/vitals/readings', { metric: 'blood_glucose', value: 112, context: 'fasting' });
    assert.deepEqual([bp.status, gl.status], [201, 201]);
    const vitals = (await get('/me/vitals')).body;
    assert.match(JSON.stringify(vitals), /128/);
    assert.match(JSON.stringify(vitals), /112/);
    assert.equal((await get('/me/vitals/readings?metric=blood_pressure')).body.items.length, 1);
    const low = await post('/me/vitals/readings', { metric: 'blood_glucose', value: 55, recordedAt: new Date(env.now.getTime() - 3_600_000).toISOString() });
    assert.equal(low.status, 201);
    assert.ok(JSON.stringify(low.body).toLowerCase().match(/low|sugar|hint|safety/), 'a low glucose reading is flagged');
    assert.equal((await post('/me/vitals/readings', { metric: 'blood_pressure', systolic: 90, diastolic: 95 })).status, 422);
  });

  it('5. Records: labs, documents, search, ask and the report all agree', async () => {
    const lab = (name, value, unit, low, high, at, position) => env.clinical.createClinicalRecord(memberId, {
      recordType: 'lab_result', name, valueNum: value, valueText: String(value), unit, refLow: low, refHigh: high, startAt: new Date(at),
      details: { position, shortName: name, panel: 'Fasting panel', orderedBy: 'Dr. Priya Nair' },
    });
    await lab('HbA1c', 7.1, '%', null, 7, '2026-10-20T03:00:00Z', 1);
    await lab('HbA1c', 7.6, '%', null, 7, '2026-07-10T03:00:00Z', 1);
    await uploadDocument(env, memberId, { docType: 'lab_report', title: 'Blood panel', documentDate: '2026-10-20' });

    const records = (await get('/me/records')).body;
    assert.equal(records.latestReport.results[0].name, 'HbA1c');
    assert.equal(records.latestReport.results[0].previous.label, 'July: 7.6');
    assert.equal(records.conditions.count, 1);
    assert.ok(records.timeline.items.some((i) => i.title === 'Blood panel'));
    assert.match((await post('/me/records/ask', { question: 'show my latest HbA1c' })).body.answer.text, /7\.1/);
    assert.ok((await get('/me/records/search?q=hba')).body.count >= 1);
    assert.ok((await get('/me/records/search?q=metf')).body.results.some((r) => r.type === 'medication'));
  });

  it('6. shares a summary with the doctor: one secure link that opens exactly once', async () => {
    env.sent.length = 0;
    const preview = (await post('/me/records/handoff/preview', {})).body.preview;
    assert.match(JSON.stringify(preview), /Maya/);
    assert.ok(!JSON.stringify(preview).includes('Rao'), 'first name only');
    const shared = await post('/me/records/shares', { recipients: [{ contactId: weber.id }] });
    assert.equal(shared.status, 201);
    const mail = env.sent.find((m) => m.template === 'SHARE_SUMMARY');
    assert.equal(mail.to, 'nair@clinic.test');
    shareUrl = new URL(mail.params.SHARE_URL).pathname;
    const open = await env.api('GET', `/shared/${shareUrl.split('/').pop()}`);
    assert.equal(open.status, 200);
    assert.equal(open.body.recipientName, 'Dr. Priya Nair');
    assert.equal((await env.api('GET', `/shared/${shareUrl.split('/').pop()}`)).status, 410);
    assert.equal((await get('/me/records/shares')).body.items[0].status, 'viewed');
  });

  it('7. a missed evening dose escalates: reminders every 30m, then guardian SOS at 2 hours, and never twice', async () => {
    env.setNow(await env.instant(0, '20:40'));
    env.sent.length = 0;
    await get('/me/care/plan');
    const beforeTwoHours = await env.app.locals.doseEscalation.sweep();
    assert.ok(beforeTwoHours.reminders >= 1, JSON.stringify(beforeTwoHours));
    assert.equal(beforeTwoHours.caregiverAlerts, 0, 'NO guardian SOS before 2-hour threshold');

    env.setNow(await env.instant(0, '22:10'));
    const first = await env.app.locals.doseEscalation.sweep();
    assert.equal(first.caregiverAlerts, 1, 'caregiver SOS triggered after 120 minutes');
    assert.ok(env.sent.some((m) => m.template === 'MISSED_DOSE_CAREGIVER' && m.to === 'arun@family.test'));
    const second = await env.app.locals.doseEscalation.sweep();
    assert.deepEqual([second.caregiverAlerts, env.sent.filter((m) => m.template === 'MISSED_DOSE_CAREGIVER').length], [0, 1]);
    const dose = (await get('/me/care/plan')).body.medication.items.find((d) => d.time === '20:00');
    assert.equal((await post(`/me/care/doses/${dose.id}/take`, {})).status, 200);
    env.setNow(await env.instant(0, '22:45'));
    assert.deepEqual(Object.values(await env.app.locals.doseEscalation.sweep()).slice(0, 2).map(Number), [0, 0], 'nothing more once taken');
  });

  it('8. SOS: the event is stored first, the caregiver and doctor are emailed, history shows it', async () => {
    env.sent.length = 0;
    const alert = await post('/me/emergency/alerts', { kind: 'sos', symptom: 'low_blood_sugar', location: { lat: 12.9, lng: 77.6 } });
    assert.equal(alert.status, 201);
    assert.deepEqual(env.sent.filter((m) => m.template === 'EMERGENCY_ALERT').map((m) => m.to).sort(), ['arun@family.test', 'nair@clinic.test']);
    assert.match(env.sent[0].params.VITALS_SUMMARY, /glucose/);
    assert.equal((await get('/me/emergency/alerts')).body.items[0].symptom, 'low_blood_sugar');
    const overview = (await get('/me/emergency')).body;
    assert.ok(overview.medicalId.medications.includes('Metformin'));
    assert.ok(overview.medicalId.contacts.some((c) => c.label === 'Arun (caregiver)'));
  });

  it('9. another member sees none of this, and signing out everywhere ends the session', async () => {
    const other = await env.createUser({ name: 'Someone Else' });
    for (const path of ['/me/care/plan', '/me/records', '/me/emergency/alerts', '/me/records/shares', '/me/care/contacts']) {
      const text = JSON.stringify((await env.api('GET', path, other.token)).body);
      assert.ok(!/Metformin|Nair|Arun|HbA1c|Maya|low_blood_sugar/.test(text), `${path} leaks`);
    }
    const refresh = (await env.api('POST', '/auth/login', null, { email, password: 'Correct-horse-9' })).body.refreshToken;
    assert.equal((await post('/auth/logout-all', {})).status, 200);
    assert.equal((await env.api('POST', '/auth/refresh', null, { refreshToken: refresh })).status, 401);
  });

  it('10. data is really persisted: every record is in the database under this member', async () => {
    const q = async (sql) => Number((await env.pool.query(sql, [memberId])).rows[0].n);
    assert.equal(await q('SELECT count(*) n FROM care_contacts WHERE member_id = $1'), 2);
    assert.equal(await q("SELECT count(*) n FROM clinical_records WHERE patient_id = $1 AND record_type = 'medication'"), 2);
    assert.ok(await q("SELECT count(*) n FROM timeseries WHERE member_id = $1 AND provider = 'manual'") >= 4);
    assert.equal(await q('SELECT count(*) n FROM record_shares WHERE member_id = $1'), 1);
    assert.equal(await q('SELECT count(*) n FROM emergency_events WHERE member_id = $1'), 2);
    assert.ok(await q("SELECT count(*) n FROM care_tasks WHERE member_id = $1 AND kind = 'appointment'") === 2);
  });
});
