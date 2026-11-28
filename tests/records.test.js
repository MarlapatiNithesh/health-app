import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna, uploadDocument } from './helpers/seed.js';
import { globalS3Storage } from '../src/integrations/storage/s3.storage.js';
import { ShareService } from '../src/modules/share/share.service.js';
import { ShareRepository } from '../src/modules/share/share.repository.js';
import { CaregiverRepository } from '../src/modules/caregiver/caregiver.repository.js';
import { classifyResult } from '../src/domain/lab-report.js';

const UNKNOWN = '00000000-0000-4000-8000-000000000000';

describe('Health records screen', () => {
  let env; let anna;
  before(async () => {
    env = await createTestEnv();
    anna = await seedAnna(env, { appointments: false });
    await anna.post('/v1/me/care/appointments', { contactId: anna.weber.id, startsAt: (await env.instant(2, '10:30')).toISOString() });
  });
  after(async () => { await env.close(); });
  const get = (path) => anna.get(path);
  const doses = async () => { await get('/v1/me/care/plan'); };

  describe('overview', () => {
    it('is private and consent-gated', async () => {
      assert.equal((await env.api('GET', '/v1/me/records')).status, 401);
      const noConsent = await env.createUser({ consent: false });
      assert.equal((await env.api('GET', '/v1/me/records', noConsent.token)).body.error.code, 'consent_required');
    });

    it('header and the three filter chips', async () => {
      const r = (await get('/v1/me/records')).body;
      assert.equal(r.patient.name, 'Anna M.');
      assert.equal(r.patient.vaultSync.active, true);
      assert.deepEqual(r.quickFilters.map((f) => f.label), ['Latest blood report', 'Current medications', 'Summary for a doctor']);
    });

    it('latest blood report: validated, 2 of 5 above target, doctor-set targets and July values', async () => {
      const rep = (await get('/v1/me/records')).body.latestReport;
      assert.deepEqual([rep.title, rep.validation, rep.panel, rep.collectedLabel], ['Latest blood report', 'validated', 'Fasting panel', '28 Oct']);
      assert.equal(rep.orderedBy.name, 'Dr. K. Weber');
      assert.equal(rep.orderedBy.contactId, anna.weber.id);
      assert.equal(rep.summary.headline, '2 of 5 results are above your target.');
      assert.equal(rep.summary.note, 'Targets were set by your doctor. Compared with your previous report from July.');
      const rows = rep.results.map((x) => [x.name, x.valueLabel, x.unit, x.statusLabel, x.target.label, x.previous.label]);
      assert.deepEqual(rows, [
        ['HbA1c', '7.4', '%', 'Above target', 'Target below 7.0', 'July: 7.9'],
        ['Fasting glucose', '126', 'mg/dL', 'In range', 'Target 80–130', 'July: 138'],
        ['LDL cholesterol', '118', 'mg/dL', 'Above target', 'Target below 100', 'July: 124'],
        ['Kidney function (eGFR)', '82', null, 'In range', 'Target above 60', 'July: 84'],
        ['Creatinine', '0.9', 'mg/dL', 'In range', 'Target 0.6–1.1', 'July: 0.9'],
      ]);
      assert.equal(rep.actions.originalPdf.documentId, anna.reportDoc.id);
      assert.equal(rep.actions.share.contactName, 'Dr. K. Weber');
    });

    it('conditions, history timeline and handoff options', async () => {
      const r = (await get('/v1/me/records')).body;
      assert.deepEqual(r.conditions.items.map((c) => [c.name, c.subtitle, c.tag]), [
        ['Type 2 diabetes', 'Diagnosed 2019 · on tablets', 'Long-term'],
        ['Hypertension', 'Diagnosed 2021 · on tablets', 'Long-term'],
      ]);
      assert.deepEqual(r.timeline.items.map((i) => [i.title, i.label]), [
        ['Blood panel', 'Lab report'], ['Cardiology check-up', "Doctor's note"], ['Eye screening', 'Imaging report'], ['Hospital discharge summary', '3-day stay'],
      ]);
      assert.equal(r.handoff.expiresInDays, 7);
      assert.equal(r.handoff.includeOptions.length, 5);
      assert.ok(r.handoff.includeOptions.every((o) => o.available && o.defaultSelected));
    });

    it('a new member sees an empty but valid screen (empty states)', async () => {
      const fresh = await env.createUser();
      const r = (await env.api('GET', '/v1/me/records', fresh.token)).body;
      assert.equal(r.latestReport, null);
      assert.equal(r.conditions.count, 0);
      assert.deepEqual(r.timeline.items, []);
      assert.ok(r.handoff.includeOptions.every((o) => o.available === false));
    });
  });

  describe('report, conditions, medications, timeline', () => {
    it('report endpoints, including unknown and malformed ids', async () => {
      assert.equal((await get('/v1/me/records/reports/latest')).body.report.id, anna.reportDoc.id);
      assert.equal((await get(`/v1/me/records/reports/${anna.reportDoc.id}`)).body.report.results.length, 5);
      assert.equal((await get(`/v1/me/records/reports/${UNKNOWN}`)).status, 404);
      assert.equal((await get('/v1/me/records/reports/xyz')).status, 422);
    });

    it('current medications in the order they were started', async () => {
      const meds = (await get('/v1/me/records/medications')).body.items;
      assert.deepEqual(meds.map((m) => m.label), ['Metformin 500 mg', 'Amlodipine 5 mg', 'Atorvastatin 20 mg']);
      assert.equal(meds[2].supply.daysLeft, 6);
    });

    it('timeline pages with a cursor, filters by type, and rejects bad input', async () => {
      const p1 = (await get('/v1/me/records/timeline?limit=3')).body;
      assert.deepEqual([p1.items.length, p1.hasMore], [3, true]);
      const p2 = (await get(`/v1/me/records/timeline?limit=3&cursor=${encodeURIComponent(p1.nextCursor)}`)).body;
      assert.deepEqual([p2.items.length, p2.hasMore], [1, false]);
      assert.ok(!p1.items.some((i) => i.id === p2.items[0].id));
      assert.equal((await get('/v1/me/records/timeline?type=imaging')).body.items.map((i) => i.title).join(), 'Eye screening');
      assert.equal((await get('/v1/me/records/timeline?cursor=garbage')).body.error.code, 'invalid_cursor');
      assert.equal((await get('/v1/me/records/timeline?limit=500')).status, 422);
      assert.equal((await get('/v1/me/records/timeline?type=bogus')).status, 422);
    });

    it('a document uploaded with a title and date lands first on the timeline', async () => {
      await uploadDocument(env, anna.id, { title: 'Neurology note', documentDate: '2026-12-01' });
      assert.equal((await get('/v1/me/records/timeline?limit=1')).body.items[0].title, 'Neurology note');
    });

    it('lab status rules include the one-sided boundary cases', () => {
      assert.equal(classifyResult(7, null, 7), 'above_target');
      assert.equal(classifyResult(130, 80, 130), 'in_range');
    });
  });

  describe('search dialog', () => {
    const search = (q, extra = '') => get(`/v1/me/records/search?q=${encodeURIComponent(q)}${extra}`);

    it('finds labs by prefix, newest first', async () => {
      const r = (await search('hba')).body;
      assert.equal(r.count, 2);
      assert.deepEqual(r.results.map((x) => [x.type, x.title, x.subtitle, x.date]), [
        ['lab_result', 'HbA1c', '7.4 %', '2026-10-28'], ['lab_result', 'HbA1c', '7.9 %', '2026-07-14'],
      ]);
    });

    it('finds conditions, medications and documents, and combines several words', async () => {
      assert.equal((await search('type 2')).body.results[0].type, 'condition');
      assert.deepEqual((await search('metformin')).body.results.map((x) => [x.type, x.subtitle]), [['medication', '500 mg twice daily']]);
      assert.deepEqual((await search('cardio')).body.results.map((x) => [x.type, x.subtitle]), [['document', "Doctor's note"]]);
      assert.equal((await search('ldl chol')).body.count, 2);
      assert.equal((await search('ldl nothingmatches')).body.count, 0);
    });

    it('honours the limit and validates the query', async () => {
      assert.equal((await search('hba', '&limit=1')).body.results.length, 1);
      assert.equal((await search('hba', '&limit=0')).status, 422);
      assert.equal((await get('/v1/me/records/search')).status, 422);
      assert.equal((await search('!!! ???')).body.error.code, 'invalid_query');
      assert.equal((await search('x'.repeat(101))).status, 422);
    });

    it('is safe against SQL injection and tsquery syntax abuse', async () => {
      for (const evil of ["'; DROP TABLE members; --", "hba:* | !x", "a' OR '1'='1", 'hba & (ldl', '\\\\']) {
        const r = await search(evil);
        assert.ok([200, 422].includes(r.status), `${evil} -> ${r.status}`);
      }
      assert.equal((await env.pool.query('SELECT count(*)::int n FROM members')).rows[0].n > 0, true);
    });

    it('never returns another member\'s records', async () => {
      const ben = await env.createUser();
      assert.equal((await env.api('GET', '/v1/me/records/search?q=hba', ben.token)).body.count, 0);
    });
  });

  describe('Ask for any record', () => {
    const ask = (question) => anna.post('/v1/me/records/ask', { question });

    it('answers "show my latest HbA1c" with the trend and target', async () => {
      const r = (await ask('Ask: show my latest HbA1c')).body.answer;
      assert.equal(r.kind, 'lab_trend');
      assert.equal(r.text, 'Your latest HbA1c is 7.4 % (28 Oct), down from 7.9 in July. Target below 7.0: above target.');
      assert.equal(r.status, 'above_target');
    });

    it('matches tests by short name and by full name', async () => {
      assert.match((await ask('show my latest ldl')).body.answer.text, /^Your latest LDL cholesterol is 118 mg\/dL \(28 Oct\), down from 124 in July\./);
      assert.match((await ask('what is my egfr?')).body.answer.text, /^Your latest Kidney function \(eGFR\) is 82 /);
    });

    it('answers medication, condition, allergy and report questions', async () => {
      assert.equal((await ask('What medications do I take?')).body.answer.text, 'You currently take Metformin 500 mg, Amlodipine 5 mg and Atorvastatin 20 mg.');
      assert.equal((await ask('list my conditions')).body.answer.text, 'Your active conditions are Type 2 diabetes and Hypertension.');
      assert.equal((await ask('do I have allergies')).body.answer.text, "I don't see any allergies in your records.");
      assert.equal((await ask('show my latest blood report')).body.answer.text, '2 of 5 results are above your target. Collected 28 Oct.');
    });

    it('admits when it cannot answer and offers suggestions', async () => {
      const r = (await ask('tell me a joke')).body;
      assert.equal(r.answer.kind, 'not_understood');
      assert.ok(r.suggestions.includes('What medications do I take?'));
    });

    it('validates the question and stays private', async () => {
      assert.equal((await ask('')).status, 422);
      assert.equal((await ask('x')).status, 422);
      assert.equal((await ask('y'.repeat(301))).status, 422);
      const ben = await env.createUser();
      assert.equal((await env.api('POST', '/v1/me/records/ask', ben.token, { question: 'show my latest HbA1c' })).body.answer.kind, 'not_understood');
    });
  });

  describe('Open original PDF', () => {
    const files = [];
    const store = async (patientId, name, bytes) => {
      const objectKey = `documents/${patientId}/${name}.gz`;
      const filePath = path.join(globalS3Storage.localFallbackDir, objectKey);
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, gzipSync(bytes));
      files.push(filePath);
      return `s3://${globalS3Storage.bucket}/${objectKey}`;
    };
    after(async () => { await Promise.all(files.map((f) => rm(f, { force: true }))); });

    it('streams the untouched bytes with safe headers', async () => {
      const bytes = Buffer.from('%PDF-1.4 fake pdf bytes');
      const doc = await uploadDocument(env, anna.id, { docType: 'lab_report', originalFilename: 'my report (final).pdf', storageKey: await store(anna.id, 'a1', bytes) });
      const res = await fetch(`${env.base}/v1/me/records/documents/${doc.id}/file`, { headers: { Authorization: `Bearer ${anna.token}` } });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'application/pdf');
      assert.equal(res.headers.get('content-disposition'), 'inline; filename="my_report__final_.pdf"');
      assert.equal(res.headers.get('cache-control'), 'private, no-store');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
    });

    it('404 for unknown, 422 for malformed, 401 anonymous, 404 for another member, 503 when storage lacks the file', async () => {
      assert.equal((await get(`/v1/me/records/documents/${UNKNOWN}/file`)).status, 404);
      assert.equal((await get('/v1/me/records/documents/xyz/file')).status, 422);
      const doc = await uploadDocument(env, anna.id, { storageKey: await store(anna.id, 'a2', Buffer.from('x')) });
      assert.equal((await env.api('GET', `/v1/me/records/documents/${doc.id}/file`)).status, 401);
      const ben = await env.createUser();
      assert.equal((await env.api('GET', `/v1/me/records/documents/${doc.id}/file`, ben.token)).status, 404);
      const missing = await uploadDocument(env, anna.id, { storageKey: `s3://${globalS3Storage.bucket}/documents/${anna.id}/gone.gz` });
      const r = await get(`/v1/me/records/documents/${missing.id}/file`);
      assert.equal(r.status, 503);
      assert.equal(r.body.error.code, 'storage_unavailable');
      assert.ok(!JSON.stringify(r.body).includes(globalS3Storage.localFallbackDir), 'no filesystem paths leak');
    });
  });

  describe('Doctor handoff', () => {
    const ALL = ['latest_blood_report', 'current_medications', 'last_14_days_of_vitals', 'conditions_and_history', 'hospital_discharge_summary'];
    const linesOf = (preview) => Object.fromEntries(preview.lines.map((l) => [l.label, l.text]));

    it('preview card matches the design, with 92 % adherence over 14 days', async () => {
      await doses();
      await env.pool.query(
        `INSERT INTO timeseries (member_id, provider, metric_type, aggregation, recorded_at, local_date, value, unit)
         VALUES ($1,'manual','blood_pressure_systolic','instant',$2,$3,128,'mmHg'), ($1,'manual','blood_glucose','instant',$2,$3,126,'mg/dL')`,
        [anna.id, await env.instant(-1, '08:00'), new Intl.DateTimeFormat('en-CA', { timeZone: env.timeZone }).format(new Date(env.now.getTime() - 86_400_000))]);
      await new (await import('../src/modules/medication/medication.repository.js')).MedicationRepository(env.pool).ensureDoses(
        anna.id, new Intl.DateTimeFormat('en-CA', { timeZone: env.timeZone }).format(new Date(env.now.getTime() - 13 * 86_400_000)),
        new Intl.DateTimeFormat('en-CA', { timeZone: env.timeZone }).format(env.now), env.timeZone);
      await env.pool.query(
        `UPDATE care_tasks SET status='done', completed_at=due_at WHERE member_id=$1 AND kind='medication' AND for_date < $2::date
           AND id NOT IN (SELECT id FROM care_tasks WHERE member_id=$1 AND kind='medication' AND for_date < $2::date ORDER BY due_at LIMIT 3)`,
        [anna.id, new Intl.DateTimeFormat('en-CA', { timeZone: env.timeZone }).format(env.now)]);
      const plan = (await get('/v1/me/care/plan')).body;
      const metformin = plan.medication.items.find((d) => d.time === '08:00');
      await anna.post(`/v1/me/care/doses/${metformin.id}/take`, { takenAt: (await env.instant(0, '08:04')).toISOString() });

      const r = await anna.post('/v1/me/records/handoff/preview', {});
      const lines = linesOf(r.body.preview);
      assert.equal(r.body.preview.pageCount, 1);
      assert.equal(lines.Patient, 'Anna · Type 2 diabetes, hypertension');
      assert.equal(lines.Medication, 'Metformin 500 mg twice daily, Amlodipine 5 mg, Atorvastatin 20 mg');
      assert.equal(lines['Latest labs (28 Oct)'], 'HbA1c 7.4 %, LDL 118 mg/dL, eGFR 82');
      assert.equal(lines['Last 14 days'], 'doses taken 92 %, BP and glucose logs attached');
      assert.equal(r.body.preview.attachments[0].kind, 'discharge_summary');
    });

    it('minimises what it shares: first name only, no email, honours the include list', async () => {
      const full = JSON.stringify((await anna.post('/v1/me/records/handoff/preview', {})).body.preview);
      assert.ok(!full.includes('Mercer') && !full.includes(anna.email));
      const subset = (await anna.post('/v1/me/records/handoff/preview', { include: ['latest_blood_report'] })).body.preview;
      assert.equal(subset.sections.medications, null);
      assert.equal(subset.lines.length, 2);
      assert.equal((await anna.post('/v1/me/records/handoff/preview', { include: [] })).status, 422);
      assert.equal((await anna.post('/v1/me/records/handoff/preview', { include: ['everything'] })).status, 422);
    });

    it('sends a one-time link by email, stores only a hash, and the link opens exactly once', async () => {
      env.sent.length = 0;
      const r = await anna.post('/v1/me/records/shares', { recipients: [{ contactId: anna.weber.id }], include: ALL });
      assert.equal(r.status, 201);
      const mail = env.sent.find((m) => m.template === 'SHARE_SUMMARY');
      assert.equal(mail.to, 'weber@clinic.test');
      assert.equal(mail.params.EXPIRES_IN_DAYS, 7);
      assert.equal(mail.params.SHARED_ITEMS, 'Latest blood report, Current medications, Last 14 days of vitals, Conditions and history, Hospital discharge summary');
      const token = mail.params.SHARE_URL.split('/').pop();
      const row = (await env.pool.query('SELECT token_hash, expires_at FROM record_shares WHERE id=$1', [r.body.shares[0].id])).rows[0];
      assert.notEqual(row.token_hash, token);
      assert.ok(Math.abs(new Date(row.expires_at).getTime() - (env.now.getTime() + 7 * 86_400_000)) < 1000);

      const open = await env.api('GET', `/v1/shared/${token}`);
      assert.equal(open.status, 200);
      assert.equal(open.body.recipientName, 'Dr. K. Weber');
      assert.equal(open.headers.get('cache-control'), 'no-store');
      const again = await env.api('GET', `/v1/shared/${token}`);
      assert.deepEqual([again.status, again.body.error.code, again.body.error.details[0].reason], [410, 'link_unavailable', 'used']);
    });

    it('two parallel opens of the same link: exactly one wins', async () => {
      env.sent.length = 0;
      await anna.post('/v1/me/records/shares', { recipients: [{ contactId: anna.daniel.id }], include: ['current_medications'] });
      const token = env.sent.at(-1).params.SHARE_URL.split('/').pop();
      const results = await Promise.all(Array.from({ length: 8 }, () => env.api('GET', `/v1/shared/${token}`)));
      assert.equal(results.filter((r) => r.status === 200).length, 1);
      assert.equal(results.filter((r) => r.status === 410).length, 7);
    });

    it('the patient can stop a link at any time, and expired links stop working', async () => {
      env.sent.length = 0;
      const r = await anna.post('/v1/me/records/shares', { recipients: [{ contactId: anna.daniel.id }], include: ['current_medications'] });
      const token = env.sent.at(-1).params.SHARE_URL.split('/').pop();
      assert.equal((await env.api('DELETE', `/v1/me/records/shares/${r.body.shares[0].id}`, anna.token)).body.share.status, 'revoked');
      assert.equal((await env.api('GET', `/v1/shared/${token}`)).body.error.details[0].reason, 'revoked');
      assert.equal((await env.api('DELETE', `/v1/me/records/shares/${r.body.shares[0].id}`, anna.token)).status, 200, 'idempotent');

      const e = await anna.post('/v1/me/records/shares', { recipients: [{ name: 'Dr. Outside', email: 'Outside@Hospital.TEST' }], include: ['conditions_and_history'] });
      assert.equal(e.body.shares[0].recipient.email, 'outside@hospital.test');
      const eToken = env.sent.at(-1).params.SHARE_URL.split('/').pop();
      await env.pool.query('UPDATE record_shares SET expires_at = $2 WHERE id = $1', [e.body.shares[0].id, new Date(env.now.getTime() - 60_000)]);
      assert.equal((await env.api('GET', `/v1/shared/${eToken}`)).body.error.details[0].reason, 'expired');
      const statuses = Object.fromEntries((await get('/v1/me/records/shares')).body.items.map((s) => [s.id, s.status]));
      assert.equal(statuses[r.body.shares[0].id], 'revoked');
      assert.equal(statuses[e.body.shares[0].id], 'expired');
    });

    it('malformed and unknown tokens are 404, and recipients are validated', async () => {
      assert.equal((await env.api('GET', '/v1/shared/abc')).status, 404);
      assert.equal((await env.api('GET', `/v1/shared/${'a'.repeat(64)}`)).status, 404);
      const send = (recipients, include = ['current_medications']) => anna.post('/v1/me/records/shares', { recipients, include });
      assert.equal((await send([{ contactId: anna.noEmail.id }])).body.error.code, 'recipient_email_required');
      assert.equal((await send([])).status, 422);
      assert.equal((await send(Array.from({ length: 6 }, (_, i) => ({ name: 'R', email: `r${i}@x.test` })))).status, 422);
      assert.equal((await send([{ name: 'X', email: 'nope' }])).status, 422);
      assert.equal((await send([{ contactId: UNKNOWN }])).status, 404);
      assert.equal((await send([{ contactId: anna.weber.id, name: 'mix', email: 'a@b.co' }])).status, 422);
    });

    it('a failed email revokes the orphan link', async () => {
      const failing = new ShareService({
        shareRepo: new ShareRepository(env.pool),
        caregiverRepo: new CaregiverRepository(env.pool),
        recordsService: { buildSummary: async () => ({ patientFirstName: 'Anna', madeAtLabel: 'x', lines: [] }) },
        memberRepo: null, appUrl: 'https://app.fitsure.test', now: () => env.now,
        emailService: { sendSummaryShare: async () => { throw new Error('provider down'); } },
      });
      const s = (await failing.create(anna.id, { recipients: [{ name: 'Z', email: 'z@x.test' }], include: ['current_medications'] })).shares[0];
      assert.deepEqual([s.delivery, s.status, s.devLink], ['failed', 'revoked', undefined]);
      assert.notEqual((await env.pool.query('SELECT revoked_at FROM record_shares WHERE id=$1', [s.id])).rows[0].revoked_at, null);
    });

    it('other members cannot read, revoke or reuse Anna\'s shares and contacts', async () => {
      const ben = await env.createUser();
      const list = (await get('/v1/me/records/shares')).body.items;
      assert.ok(list.length > 0);
      assert.equal((await env.api('DELETE', `/v1/me/records/shares/${list[0].id}`, ben.token)).status, 404);
      assert.equal((await env.api('GET', '/v1/me/records/shares', ben.token)).body.items.length, 0);
      assert.equal((await env.api('POST', '/v1/me/records/shares', ben.token, { recipients: [{ contactId: anna.weber.id }], include: ['current_medications'] })).status, 404);
    });
  });
});
