import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';
import { openapi } from '../src/docs/openapi.js';

const UUID = '00000000-0000-4000-8000-000000000000';
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const LEAK = /(\bat\s+\S+\s+\(|node_modules|\.js:\d+|syntax error at|relation ".*" does not exist|pg_|ECONN|password authentication|stack)/i;

const BAD_PATH = ['xyz', 'a'.repeat(3000), '%00', "'%20OR%201=1--", '..%2f..%2fetc%2fpasswd', '%E0%A4%A', UUID, '0', '-1'];
const BAD_BODIES = [
  {}, [], null, 'text', 123, true, [[]], { a: { b: { c: { d: { e: {} } } } } },
  { name: null, email: null, password: null, value: null, metric: null, status: null, question: null, key: null, include: null, recipients: null },
  { name: 1, email: 1, password: 1, value: 'x', metric: 1, status: 1, question: 1, key: 1, include: 'x', recipients: 'x', schedule: 'x', minutes: 'x' },
  { name: [], email: {}, password: [], value: [], metric: {}, status: {}, question: [], key: [], include: {}, recipients: {}, schedule: {}, minutes: [] },
  { name: 'x'.repeat(50_000), question: 'y'.repeat(50_000), email: `${'a'.repeat(300)}@x.test` },
  { name: '\u0000\u0001', question: '‮\ud800', email: 'a\u0000@x.test', status: '__proto__' },
  { __proto__: { admin: true }, constructor: { prototype: { x: 1 } } },
  JSON.parse('{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}'),
  { value: 1e308, systolic: -1, diastolic: 1e9, metric: 'blood_pressure' },
  { value: NaN, metric: 'weight' },
  { metric: 'blood_glucose', value: '120', unit: 'mg/dL' },
  { recipients: Array.from({ length: 1000 }, () => ({ contactId: UUID })), include: ['x'] },
  { startsAt: '2026-13-45T99:99:99Z', dueBy: '2026-02-30' },
  { takenAt: '0000-00-00', minutes: 1e9 },
];
const BAD_QUERY = [
  'limit=-1', 'limit=abc', 'limit=1e9', 'limit=1&limit=2', 'limit[]=1', 'limit[a]=1', 'cursor=%00', `cursor=${'a'.repeat(5000)}`,
  'q=%00', 'q[]=x', 'q[a]=b', 'metric=__proto__', 'type=constructor', 'scope=toString', 'include=a,b,,c', 'include[]=x',
];

const fill = (path, value) => path.replace(/\{\w+\}/g, value);

describe('Edge cases and hostile input', () => {
  let env; let anna;
  before(async () => { env = await createTestEnv(); anna = await seedAnna(env); });
  after(async () => { await env.close(); });

  const raw = (method, path, { token = anna.token, body, headers = {} } = {}) => fetch(env.base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'X-Forwarded-For': `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, ...headers },
    ...(body !== undefined ? { body } : {}),
  });
  const verdict = async (res, label) => {
    const text = await res.text();
    assert.ok(res.status < 500, `${label} -> ${res.status} ${text.slice(0, 200)}`);
    assert.ok(!LEAK.test(text), `${label} leaks internals: ${text.slice(0, 300)}`);
    return text;
  };

  const ops = Object.entries(openapi.paths).flatMap(([path, item]) => METHODS.filter((m) => item[m]).map((m) => ({ path, method: m.toUpperCase() })))
    .filter(({ path }) => path !== '/health');

  it('no endpoint returns 5xx or leaks internals for hostile bodies (all documented operations)', async () => {
    for (const { path, method } of ops) {
      if (method === 'GET' || method === 'DELETE') continue;
      if (path.startsWith('/auth/logout-all')) continue; // would end Anna's session; covered separately
      for (const body of BAD_BODIES) {
        const res = await raw(method, fill(path, UUID), { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
        await verdict(res, `${method} ${path} body=${JSON.stringify(body)?.slice(0, 60)}`);
      }
    }
  });

  it('no endpoint returns 5xx for hostile path parameters or query strings', async () => {
    for (const { path, method } of ops) {
      if (path.startsWith('/auth/logout-all')) continue;
      const bodyInit = method === 'GET' || method === 'DELETE' ? {} : { body: '{}', headers: { 'Content-Type': 'application/json' } };
      if (path.includes('{')) {
        for (const bad of BAD_PATH) await verdict(await raw(method, fill(path, bad), bodyInit), `${method} ${path} param=${bad.slice(0, 30)}`);
      }
      if (method === 'GET') {
        for (const q of BAD_QUERY) await verdict(await raw(method, `${fill(path, UUID)}?${q}`), `${method} ${path}?${q.slice(0, 40)}`);
      }
    }
  });

  it('rejects malformed, oversized and mistyped request bodies cleanly', async () => {
    const cases = [
      ['{"broken":', 'application/json', 400],
      ['not json at all', 'application/json', 400],
      ['a=1&b=2', 'application/x-www-form-urlencoded', null],
      ['<xml/>', 'text/xml', null],
      ['x'.repeat(5_000_000), 'application/json', 413],
    ];
    for (const [body, type, expected] of cases) {
      const res = await raw('POST', '/v1/me/vitals/readings', { body, headers: { 'Content-Type': type } });
      const text = await verdict(res, `content-type ${type}`);
      if (expected) assert.equal(res.status, expected, text.slice(0, 120));
      assert.ok(res.status >= 400, 'must not succeed');
    }
  });

  it('absurdly deep JSON nesting is refused cleanly, and the server keeps serving', async () => {
    const depth = 200_000;
    const body = '['.repeat(depth) + ']'.repeat(depth);
    const res = await raw('POST', '/v1/me/vitals/readings', { body, headers: { 'Content-Type': 'application/json' } });
    const text = await verdict(res, 'deep nesting');
    assert.ok(res.status >= 400 && res.status < 500, `${res.status} ${text.slice(0, 100)}`);
    assert.equal((await raw('GET', '/v1/me/today')).status, 200);
  });

  it('authentication edge cases', async () => {
    const jwtParts = anna.token.split('.');
    const forged = [
      null, '', 'garbage', 'a.b.c', `${jwtParts[0]}.${jwtParts[1]}.`, `${jwtParts[0]}.${jwtParts[1]}.${'A'.repeat(43)}`,
      `${Buffer.from('{"alg":"none"}').toString('base64url')}.${jwtParts[1]}.`, 'Bearer', anna.token.slice(0, -2),
    ];
    for (const token of forged) {
      const res = await raw('GET', '/v1/me/today', { token, headers: token === '' ? { Authorization: 'Bearer ' } : {} });
      assert.equal(res.status, 401, `token ${String(token).slice(0, 20)}`);
    }
    for (const header of ['Basic abc', `bearer ${anna.token}x`, `${anna.token}`, `Bearer  ${anna.token}`]) {
      const res = await fetch(`${env.base}/v1/me/today`, { headers: { Authorization: header } });
      assert.ok([200, 401].includes(res.status), header.slice(0, 20));
      if (header.startsWith('Basic') || header === anna.token) assert.equal(res.status, 401);
    }
  });

  it('a token for a deleted or suspended member stops working', async () => {
    const ghost = await env.createUser();
    assert.equal((await env.api('GET', '/v1/me/today', ghost.token)).status, 200);
    await env.pool.query("UPDATE members SET status = 'suspended' WHERE id = $1", [ghost.id]);
    assert.ok([401, 403].includes((await env.api('GET', '/v1/me/today', ghost.token)).status), 'suspended members are refused');
    await env.pool.query("UPDATE members SET status = 'active' WHERE id = $1", [ghost.id]);
    await env.pool.query('DELETE FROM members WHERE id = $1', [ghost.id]);
    assert.equal((await env.api('GET', '/v1/me/today', ghost.token)).status, 401);
  });

  it('login and signup edge cases', async () => {
    const post = (path, body) => env.api('POST', path, null, body);
    const email = `edge${Date.now()}@example.com`;
    for (const bad of [
      { email: 'not-an-email', password: 'Passw0rd!xyz', acceptTerms: true },
      { email, password: 'short', acceptTerms: true },
      { email, password: 'x'.repeat(10_000), acceptTerms: true },
      { email: `${'a'.repeat(300)}@x.test`, password: 'Passw0rd!xyz', acceptTerms: true },
      { email, password: 'Passw0rd!xyz', acceptTerms: 'true' },
      { email, password: 'Passw0rd!xyz' },
      { email: ['a@b.co'], password: 'Passw0rd!xyz', acceptTerms: true },
      { email, password: { $ne: 1 }, acceptTerms: true },
    ]) {
      const res = await post('/auth/signup', bad);
      assert.ok(res.status >= 400 && res.status < 500, JSON.stringify(bad).slice(0, 80) + ` -> ${res.status}`);
    }
    // case-insensitive duplicate email, whitespace trimmed
    const ok = await post('/auth/signup', { email: `  ${email.toUpperCase()}  `, password: 'Passw0rd!xyz', acceptTerms: true });
    assert.equal(ok.status, 201);
    assert.equal((await post('/auth/signup', { email, password: 'Passw0rd!xyz', acceptTerms: true })).status, 409);
    assert.equal((await post('/auth/login', { email: email.toUpperCase(), password: 'Passw0rd!xyz' })).status, 200);
    // wrong password and unknown user must look identical (no account enumeration)
    const wrong = await post('/auth/login', { email, password: 'WrongPass1!' });
    const unknown = await post('/auth/login', { email: 'nobody@example.com', password: 'WrongPass1!' });
    assert.deepEqual([wrong.status, wrong.body.error.code, wrong.body.error.message], [unknown.status, unknown.body.error.code, unknown.body.error.message]);
    // a refresh token cannot be reused after rotation
    const login = await post('/auth/login', { email, password: 'Passw0rd!xyz' });
    const first = await post('/auth/refresh', { refreshToken: login.body.refreshToken });
    assert.equal(first.status, 200);
    assert.equal((await post('/auth/refresh', { refreshToken: login.body.refreshToken })).status, 401);
    assert.equal((await post('/auth/refresh', { refreshToken: first.body.refreshToken })).status, 401, 'reuse revokes the whole family');
  });

  it('input is stored and returned safely (unicode, markup, quotes)', async () => {
    const name = `Dr. O'Brien <script>alert(1)</script> é中😀`;
    const res = await anna.post('/v1/me/care/contacts', { name, role: 'doctor' });
    assert.equal(res.status, 201);
    assert.equal(res.body.contact.name, name, 'stored verbatim, escaped by the client');
    const list = await anna.get('/v1/me/care/contacts');
    assert.ok(JSON.stringify(list.body).includes('O\'Brien'));
    assert.match(list.headers.get('content-type'), /application\/json/);
    assert.equal(list.headers.get('x-content-type-options'), 'nosniff');
  });

  it('whitespace-only and boundary-length text is handled', async () => {
    assert.equal((await anna.post('/v1/me/care/contacts', { name: '   ', role: 'other' })).status, 422);
    assert.equal((await anna.post('/v1/me/care/contacts', { name: 'x'.repeat(200), role: 'other' })).status, 201);
    assert.equal((await anna.post('/v1/me/care/contacts', { name: 'x'.repeat(201), role: 'other' })).status, 422);
    assert.equal((await anna.post('/v1/me/records/ask', { question: ' a ' })).status, 422);
  });

  it('vital readings: numeric boundaries, units and dedupe', async () => {
    const log = (b) => anna.post('/v1/me/vitals/readings', b);
    assert.equal((await log({ metric: 'blood_glucose', value: 19.9 })).status, 422);
    assert.equal((await log({ metric: 'blood_glucose', value: 20 })).status, 201);
    assert.equal((await log({ metric: 'blood_glucose', value: 601 })).status, 422);
    assert.equal((await log({ metric: 'blood_glucose', value: 1.0, unit: 'mmol/L' })).status, 422);
    assert.equal((await log({ metric: 'blood_pressure', systolic: 80, diastolic: 80 })).status, 422);
    assert.equal((await log({ metric: 'blood_pressure', systolic: 120.5, diastolic: 80 })).status, 422);
    assert.equal((await log({ metric: 'heart_rate', value: 19 })).status, 422);
    assert.equal((await log({ metric: 'spo2', value: 100.1 })).status, 422);
    assert.equal((await log({ metric: 'weight', value: Infinity })).status, 422);
    assert.equal((await log({ metric: 'steps', value: 5 })).status, 422);
    const future = new Date(env.now.getTime() + 7 * 86_400_000).toISOString();
    const res = await log({ metric: 'heart_rate', value: 70, recordedAt: future });
    assert.ok([201, 422].includes(res.status));
  });

  it('dates and times: impossible values are rejected, not stored', async () => {
    const appt = (b) => anna.post('/v1/me/care/appointments', b);
    assert.equal((await appt({ title: 'x', dueBy: '2026-02-30' })).status, 422);
    assert.equal((await appt({ title: 'x', dueBy: '2026-13-01' })).status, 422);
    assert.equal((await appt({ title: 'x', startsAt: 'tomorrow' })).status, 422);
    assert.equal((await appt({ title: 'x', startsAt: new Date(env.now.getTime() + 3600_000).toISOString(), dueBy: '2026-12-31' })).status, 422);
    assert.equal((await appt({ title: 'x' })).status, 422);
    assert.equal((await anna.post('/v1/me/care/medications', { name: 'M', schedule: [{ time: '24:00' }] })).status, 422);
    assert.equal((await anna.post('/v1/me/care/medications', { name: 'M', schedule: [{ time: '08:00' }, { time: '08:00' }] })).status, 422);
    assert.equal((await anna.post('/v1/me/care/medications', { name: 'M', schedule: [] })).status, 422);
    assert.equal((await anna.post('/v1/me/care/medications', { name: 'M', schedule: [{ time: '08:00' }], supply: { remaining: -1 } })).status, 422);
  });

  it('cannot touch another member\'s data by guessing ids (every id-taking endpoint)', async () => {
    const ben = await env.createUser();
    const doseId = (await anna.get('/v1/me/care/plan')).body.medication?.items?.[0]?.id ?? anna.metformin.id;
    const targets = [
      ['POST', `/v1/me/care/doses/${doseId}/take`, {}], ['POST', `/v1/me/care/doses/${doseId}/skip`, {}], ['POST', `/v1/me/care/doses/${doseId}/snooze`, {}],
      ['PATCH', `/v1/me/care/medications/${anna.metformin.id}`, { purpose: 'hacked' }], ['POST', `/v1/me/care/medications/${anna.metformin.id}/refill`, {}],
      ['PATCH', `/v1/me/care/appointments/${anna.appt.id}`, { title: 'hacked' }], ['DELETE', `/v1/me/care/appointments/${anna.appt.id}`],
      ['DELETE', `/v1/me/care/contacts/${anna.weber.id}`], ['GET', `/v1/me/records/reports/${anna.reportDoc.id}`],
      ['GET', `/v1/me/records/documents/${anna.reportDoc.id}/file`], ['PATCH', `/v1/me/today/tasks/${doseId}`, { status: 'skipped' }],
      ['POST', '/v1/me/care/refills', { medicationIds: [anna.metformin.id] }],
    ];
    for (const [method, path, body] of targets) {
      const res = await env.api(method, path, ben.token, body);
      assert.equal(res.status, 404, `${method} ${path} -> ${res.status}`);
    }
    const still = await anna.get('/v1/me/care/medications');
    assert.ok(!JSON.stringify(still.body).includes('hacked'));
    assert.ok((await anna.get('/v1/me/care/appointments')).body.items.some((a) => a.id === anna.appt.id));
  });

  it('idempotency: repeating actions does not double-apply', async () => {
    const plan = (await anna.get('/v1/me/care/plan')).body;
    const dose = plan.medication.items.find((d) => d.status === 'pending' || d.status === 'due');
    if (!dose) return;
    const before = (await env.pool.query('SELECT (details->\'supply\'->>\'remaining\')::numeric r FROM clinical_records WHERE id = $1', [dose.medicationId ?? anna.metformin.id])).rows[0]?.r;
    const results = await Promise.all(Array.from({ length: 6 }, () => anna.post(`/v1/me/care/doses/${dose.id}/take`, {})));
    assert.ok(results.every((r) => r.status < 500), results.map((r) => r.status).join());
    const after = (await env.pool.query('SELECT (details->\'supply\'->>\'remaining\')::numeric r FROM clinical_records WHERE id = $1', [dose.medicationId ?? anna.metformin.id])).rows[0]?.r;
    if (before != null) assert.ok(Number(before) - Number(after) <= 1, `supply dropped ${before} -> ${after}`);
    const again = await anna.post(`/v1/me/care/doses/${dose.id}/skip`, {});
    assert.ok(again.status < 500);
  });

  it('concurrent writes: no duplicate rows, no 5xx', async () => {
    const same = { metric: 'heart_rate', value: 71, recordedAt: new Date(env.now.getTime() - 60_000).toISOString() };
    const r = await Promise.all(Array.from({ length: 10 }, () => anna.post('/v1/me/vitals/readings', same)));
    assert.ok(r.every((x) => x.status < 500), r.map((x) => x.status).join());
    const n = (await env.pool.query("SELECT count(*)::int n FROM timeseries WHERE member_id=$1 AND metric_type='heart_rate' AND provider='manual' AND recorded_at=$2", [anna.id, same.recordedAt])).rows[0].n;
    assert.equal(n, 1);
    const plans = await Promise.all(Array.from({ length: 8 }, () => anna.get('/v1/me/care/plan')));
    assert.ok(plans.every((x) => x.status === 200));
    const dupes = (await env.pool.query("SELECT count(*)::int n FROM (SELECT source_key FROM care_tasks WHERE member_id=$1 AND source_key IS NOT NULL GROUP BY source_key HAVING count(*) > 1) d", [anna.id])).rows[0].n;
    assert.equal(dupes, 0);
  });

  it('HTTP-level edge cases: unknown routes, methods, HEAD/OPTIONS, trailing slashes, huge headers', async () => {
    for (const [method, path] of [['GET', '/nope'], ['POST', '/v1/me/unknown'], ['PUT', '/v1/me/today'], ['DELETE', '/auth/login'], ['GET', '/v1/me/%'], ['GET', '//v1//me//today']]) {
      const res = await raw(method, path);
      assert.ok([200, 401, 404, 405].includes(res.status) || res.status === 400, `${method} ${path} -> ${res.status}`);
      await verdict(res, `${method} ${path}`);
    }
    assert.equal((await raw('GET', '/v1/me/today/')).status, 200, 'trailing slash');
    const big = await raw('GET', '/v1/me/today', { headers: { 'X-Junk': 'a'.repeat(4000) } });
    assert.ok(big.status < 500);
    const opt = await raw('OPTIONS', '/v1/me/today', { token: null });
    assert.ok(opt.status < 500);
    const notFound = await (await raw('GET', '/definitely/not/here', { token: null })).text();
    assert.ok(!LEAK.test(notFound));
  });

  it('error responses have one consistent shape', async () => {
    const samples = [
      await raw('GET', '/v1/me/today', { token: null }),
      await raw('POST', '/v1/me/vitals/readings', { body: '{}', headers: { 'Content-Type': 'application/json' } }),
      await raw('GET', '/v1/me/records/reports/xyz'),
      await raw('GET', `/v1/me/records/reports/${UUID}`),
      await raw('POST', '/v1/me/care/contacts', { body: '{bad', headers: { 'Content-Type': 'application/json' } }),
    ];
    for (const res of samples) {
      const body = JSON.parse(await res.text());
      assert.equal(typeof body.error?.code, 'string', JSON.stringify(body));
      assert.equal(typeof body.error?.message, 'string');
      assert.deepEqual(Object.keys(body).filter((k) => k !== 'requestId'), ['error']);
    }
  });

  it('prototype pollution payloads leave the process untouched', () => {
    assert.equal({}.polluted, undefined);
    assert.equal({}.admin, undefined);
    assert.equal(Object.prototype.x, undefined);
  });

  it('a database outage returns a generic 503/500 without leaking, and the app recovers', async () => {
    const victim = await env.createUser();
    const real = env.pool.query.bind(env.pool);
    env.pool.query = () => Promise.reject(Object.assign(new Error('connect ECONNREFUSED 10.1.2.3:5432 password=hunter2'), { code: 'ECONNREFUSED' }));
    try {
      const res = await env.api('GET', '/v1/me/records', victim.token);
      const text = JSON.stringify(res.body);
      assert.ok(res.status >= 500, String(res.status));
      assert.ok(!/ECONNREFUSED|10\.1\.2\.3|hunter2/.test(text), text);
      assert.equal(typeof res.body.error.code, 'string');
    } finally {
      env.pool.query = real;
    }
    assert.equal((await env.api('GET', '/v1/me/today', victim.token)).status, 200);
  });
});
