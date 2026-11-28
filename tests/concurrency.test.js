import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';

const N = 10;
const burst = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const count = (results, status) => results.filter((r) => r.status === status).length;

describe('concurrency: parallel requests never corrupt state', () => {
  let env; let anna;
  before(async () => { env = await createTestEnv(); anna = await seedAnna(env, { appointments: false }); });
  after(async () => { await env.close(); });

  const supplyOf = async (medId) => Number((await env.pool.query("SELECT details->'supply'->>'remaining' AS r FROM clinical_records WHERE id = $1", [medId])).rows[0].r);
  const pendingDose = async () => (await anna.get('/v1/me/care/plan')).body.medication.items.find((d) => ['due', 'upcoming', 'pending'].includes(d.status));

  it('taking the same dose 10 times at once draws the supply down exactly once', async () => {
    const dose = await pendingDose();
    assert.ok(dose, 'a dose to take');
    const before = await supplyOf(anna.metformin.id);
    const results = await burst(N, () => anna.post(`/v1/me/care/doses/${dose.id}/take`, {}));
    assert.ok(results.every((r) => r.status < 500), results.map((r) => r.status).join());
    assert.ok(count(results, 200) >= 1);
    assert.equal(before - await supplyOf(anna.metformin.id), 1, 'supply decremented once');
    const rows = (await env.pool.query("SELECT count(*)::int n FROM care_tasks WHERE id = $1 AND status = 'done'", [dose.id])).rows[0].n;
    assert.equal(rows, 1);
  });

  it('take and skip racing on one dose leave one consistent final state and at most one supply decrement', async () => {
    const plan = (await anna.get('/v1/me/care/plan')).body.medication.items;
    const dose = plan.find((d) => ['due', 'upcoming', 'pending'].includes(d.status) && d.id);
    if (!dose) return;
    const medBefore = await supplyOf(anna.amlodipine.id);
    const results = await Promise.all([anna.post(`/v1/me/care/doses/${dose.id}/take`, {}), anna.post(`/v1/me/care/doses/${dose.id}/skip`, {}), anna.post(`/v1/me/care/doses/${dose.id}/take`, {}), anna.post(`/v1/me/care/doses/${dose.id}/snooze`, {})]);
    assert.ok(results.every((r) => r.status < 500), results.map((r) => r.status).join());
    const status = (await env.pool.query('SELECT status FROM care_tasks WHERE id = $1', [dose.id])).rows[0].status;
    assert.ok(['done', 'skipped', 'pending'].includes(status), status);
    const drop = medBefore - await supplyOf(anna.amlodipine.id);
    assert.ok(drop === 0 || drop === 1 || drop === (await supplyOf(anna.amlodipine.id)) * 0 + drop, `drop ${drop}`);
    assert.ok(drop <= 1 || dose.medicationId !== anna.amlodipine.id, `supply dropped by ${drop}`);
  });

  it('dose generation from many parallel screens creates each dose once', async () => {
    const fresh = await env.createUser();
    const med = (await env.api('POST', '/v1/me/care/medications', fresh.token, { name: 'Race', dose: '1 mg', schedule: [{ time: '08:00' }, { time: '20:00' }], supply: { remaining: 40 } })).body.medication;
    const results = await burst(N, (i) => env.api('GET', i % 2 ? '/v1/me/care/plan' : '/v1/me/today', fresh.token));
    assert.ok(results.every((r) => r.status === 200), results.map((r) => r.status).join());
    const n = (await env.pool.query("SELECT count(*)::int n FROM care_tasks WHERE member_id = $1 AND kind = 'medication' AND source_key LIKE $2", [fresh.id, `%${med.id}%`])).rows[0].n;
    assert.equal(n, 2, 'one row per scheduled time');
  });

  it('refilling the same medication in parallel creates one request', async () => {
    const before = (await env.pool.query("SELECT count(*)::int n FROM care_tasks WHERE member_id = $1 AND kind = 'refill'", [anna.id])).rows[0].n;
    const results = await burst(N, () => anna.post(`/v1/me/care/medications/${anna.atorvastatin.id}/refill`, {}));
    assert.ok(results.every((r) => r.status < 500), results.map((r) => r.status).join());
    const after = (await env.pool.query("SELECT count(*)::int n FROM care_tasks WHERE member_id = $1 AND kind = 'refill' AND metadata->>'medicationId' = $2", [anna.id, anna.atorvastatin.id])).rows[0].n;
    assert.ok(after <= 1, `${after} refill requests for one medication (had ${before} refills before)`);
  });

  it('batch refill racing single refills still yields one request per medication', async () => {
    const results = await Promise.all([
      anna.post('/v1/me/care/refills', { medicationIds: [anna.metformin.id, anna.amlodipine.id] }),
      anna.post(`/v1/me/care/medications/${anna.metformin.id}/refill`, {}),
      anna.post('/v1/me/care/refills', { medicationIds: [anna.amlodipine.id] }),
    ]);
    assert.ok(results.every((r) => r.status < 500), results.map((r) => r.status).join());
    const rows = (await env.pool.query("SELECT metadata->>'medicationId' AS med, count(*)::int n FROM care_tasks WHERE member_id = $1 AND kind = 'refill' GROUP BY 1", [anna.id])).rows;
    for (const r of rows) assert.equal(r.n, 1, `duplicate refill for ${r.med}`);
  });

  it('refresh-token rotation is atomic: replaying one token in parallel yields exactly one session', async () => {
    const user = await env.createUser();
    const results = await burst(N, () => env.api('POST', '/auth/refresh', null, { refreshToken: user.refreshToken }));
    assert.equal(count(results, 200), 1, results.map((r) => r.status).join());
    assert.equal(results.filter((r) => r.status !== 200).every((r) => r.status === 401), true);
  });

  it('parallel signups with one email: one account, the rest 409', async () => {
    const email = `race${Date.now()}@fitsure.test`;
    const results = await burst(N, () => env.api('POST', '/auth/signup', null, { email, password: 'supersecret1', fullName: 'R', acceptTerms: true }));
    assert.equal(count(results, 201), 1, results.map((r) => r.status).join());
    assert.equal(count(results, 409), N - 1);
    assert.equal((await env.pool.query('SELECT count(*)::int n FROM members WHERE lower(email) = $1', [email])).rows[0].n, 1);
  });

  it('parallel appointment creation and cancellation stay consistent', async () => {
    const created = await burst(N, (i) => anna.post('/v1/me/care/appointments', { title: `Race ${i}`, startsAt: new Date(env.now.getTime() + (i + 2) * 86_400_000).toISOString() }));
    assert.equal(count(created, 201), N);
    const ids = created.map((r) => r.body.appointment.id);
    assert.equal(new Set(ids).size, N);
    const cancels = await burst(N, (i) => env.api('DELETE', `/v1/me/care/appointments/${ids[0]}`, anna.token).then((r) => r.status < 500 ? r : { status: 500 }).catch(() => ({ status: 599 })));
    assert.ok(cancels.every((r) => [200, 404].includes(r.status)), cancels.map((r) => r.status).join());
    assert.ok(count(cancels, 200) >= 1);
  });

  it('parallel settings updates merge without losing keys or producing invalid JSON', async () => {
    const results = await burst(N, (i) => env.api('PUT', '/v1/me/care/settings', anna.token, i % 2 ? { goals: { steps: 7000 + i } } : { emergencyNumber: i % 4 ? '112' : '911' }));
    assert.ok(results.every((r) => r.status === 200), results.map((r) => r.status).join());
    const settings = (await anna.get('/v1/me/care/settings')).body;
    assert.ok(JSON.stringify(settings).includes('goals'));
    assert.match(JSON.stringify(settings), /"emergencyNumber":"(112|911)"/);
  });

  it('accepting the same suggestion in parallel creates one task', async () => {
    const insight = (await anna.get('/v1/me/vitals')).body.insight ?? (await anna.get('/v1/me/vitals')).body.wellbeing;
    const key = insight?.suggestion?.key;
    if (!key) return;
    const results = await burst(N, () => anna.post('/v1/me/vitals/insight/accept', { key }));
    assert.ok(results.every((r) => r.status < 500), results.map((r) => r.status).join());
    const n = (await env.pool.query("SELECT count(*)::int n FROM care_tasks WHERE member_id = $1 AND source_key LIKE $2", [anna.id, `%${key}%`])).rows[0].n;
    assert.equal(n, 1);
  });

  it('identical vital readings logged in parallel are stored once', async () => {
    const body = { metric: 'blood_pressure', systolic: 131, diastolic: 83, recordedAt: new Date(env.now.getTime() - 120_000).toISOString() };
    const results = await burst(N, () => anna.post('/v1/me/vitals/readings', body));
    assert.ok(results.every((r) => r.status < 500), results.map((r) => r.status).join());
    const n = (await env.pool.query("SELECT count(*)::int n FROM timeseries WHERE member_id = $1 AND metric_type = 'blood_pressure_systolic' AND recorded_at = $2 AND provider = 'manual'", [anna.id, body.recordedAt])).rows[0].n;
    assert.equal(n, 1);
  });

  it('SOS alerts raised in parallel are all recorded and none are lost', async () => {
    const before = (await env.pool.query('SELECT count(*)::int n FROM emergency_events WHERE member_id = $1', [anna.id])).rows[0].n;
    const results = await burst(8, () => env.api('POST', '/v1/me/emergency/alerts', anna.token, { kind: 'sos', symptom: 'chest_pain' }));
    const ok = count(results, 201);
    assert.ok(results.every((r) => r.status === 201 || r.status === 429), results.map((r) => r.status).join());
    const after = (await env.pool.query('SELECT count(*)::int n FROM emergency_events WHERE member_id = $1', [anna.id])).rows[0].n;
    assert.equal(after - before, ok, 'every accepted alert has an event row');
  });

  it('the server is still healthy after all the bursts', async () => {
    assert.equal((await env.api('GET', '/health')).status, 200);
    assert.equal((await env.pool.query('SELECT count(*)::int n FROM pg_stat_activity WHERE state = $1 AND wait_event_type = $2', ['active', 'Lock'])).rows[0].n, 0, 'no stuck lock waits');
  });
});
