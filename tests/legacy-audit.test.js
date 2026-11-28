import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv, WEBHOOK_SECRET } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';

const UUID = '00000000-0000-4000-8000-000000000000';
const LEAK = /(\bat\s+\S+\s+\(|node_modules|\.js:\d+|syntax error at|relation ".*" does not exist|ECONN|password authentication|violates|invalid input syntax|stack)/i;

// [method, path]  (":x" placeholders are filled per test)
const SESSION_ROUTES = [
  ['GET', '/v1/me/profile'], ['GET', '/v1/me/profile/history'], ['GET', '/v1/me/profile/weight-progress'], ['PATCH', '/v1/me/profile'],
  ['POST', '/v1/me/consents'], ['GET', '/v1/me/daily-summary'],
  ['GET', '/v1/me/wearables/providers'], ['GET', '/v1/me/wearables/connections'], ['DELETE', '/v1/me/wearables/connections/:x'],
  ['POST', '/v1/me/wearables/connections/:x/sync'], ['GET', '/v1/me/wearables/sync/runs'], ['GET', '/v1/me/wearables/sync/recent'],
  ['POST', '/v1/me/wearables/connect-session'], ['GET', '/v1/me/wearables/devices'], ['POST', '/v1/me/wearables/devices'],
  ['PATCH', '/v1/me/wearables/devices/:x'], ['DELETE', '/v1/me/wearables/devices/:x'], ['POST', '/v1/me/wearables/devices/:x/sync'],
  ['GET', '/v1/me/wearables/timeseries'], ['GET', '/v1/me/wearables/workouts'], ['GET', '/v1/me/wearables/sleep'],
  ['GET', '/v1/me/wearables/health-scores'], ['GET', '/v1/me/wearables/sync-logs'],
  ['GET', '/medibot/status'],
  ['GET', '/medibot/patients/:x'], ['PUT', '/medibot/patients/:x'], ['GET', '/medibot/patients/:x/context'], ['GET', '/medibot/patients/:x/timeline'],
  ['GET', '/medibot/patients/:x/conditions'], ['POST', '/medibot/patients/:x/conditions'], ['GET', '/medibot/patients/:x/medications'],
  ['POST', '/medibot/patients/:x/medications'], ['GET', '/medibot/patients/:x/allergies'], ['POST', '/medibot/patients/:x/allergies'],
  ['GET', '/medibot/patients/:x/labs'], ['POST', '/medibot/patients/:x/labs'],
  ['POST', '/medibot/consents'], ['POST', '/medibot/consents/:x'], ['GET', '/medibot/consents/:x'],
  ['POST', '/medibot/encounters'], ['GET', '/medibot/encounters'], ['GET', '/medibot/encounters/:x'], ['GET', '/medibot/encounters/:x/symptom-state'],
  ['PUT', '/medibot/encounters/:x/symptom-state'], ['PUT', '/medibot/encounters/:x/status'], ['POST', '/medibot/encounters/:x/messages'],
  ['POST', '/medibot/documents'], ['GET', '/medibot/documents'], ['GET', '/medibot/documents/:x'], ['POST', '/medibot/documents/:x/commit'],
  ['POST', '/medibot/chat'], ['POST', '/medibot/rag'], ['POST', '/medibot/rules/validate'],
  ['DELETE', '/v1/notifications/tokens/:x'], ['POST', '/v1/notifications/simulate-stream'], ['POST', '/v1/notifications/sync-live'],
  ['POST', '/v1/notifications/chrono-regimen'], ['POST', '/v1/notifications/:x/engage'], ['POST', '/v1/notifications/:x/action'],
  ['POST', '/v1/notifications/test'],
];
const WEBHOOK_ROUTES = [['POST', '/api/webhooks/health'], ['POST', '/v1/webhooks/open-wearables'], ['POST', '/api/webhooks/providers/garmin/webhooks']];

const BODIES = [
  {}, [], null, 'text', 123, [[]], { a: { b: { c: {} } } },
  { name: null, value: null, status: null, message: null, scope: null, granted: null, patientId: null, content: null },
  { name: 1, value: 'x', status: 1, message: 1, scope: 1, granted: 'yes', patientId: 1, content: 1, fullName: 1, weight: 'x', height: [] },
  { name: [], value: {}, status: {}, message: [], scope: [], granted: [], patientId: [], content: {}, fullName: {}, weight: {}, height: {} },
  { name: 'x'.repeat(50_000), message: 'y'.repeat(50_000), content: 'z'.repeat(50_000), fullName: 'q'.repeat(50_000) },
  { name: '\u0000', message: '\u0000', fullName: '\u0000', scope: '\u0000' },
  JSON.parse('{"__proto__":{"admin":true},"constructor":{"prototype":{"admin":true}}}'),
  { weight: -5, height: 1e9, dob: '2026-13-45', timezone: 'Mars/Olympus', sex: 'x' },
  { startAt: '0000-00-00', endAt: 'tomorrow', value: 1e308, unit: ''.padEnd(500, 'u') },
];
const QUERIES = ['limit=-1', 'limit=abc', 'limit=999999999', 'limit=1&limit=2', 'limit[]=1', 'from=notadate', 'to=2026-99-99', 'offset=-5', 'type=__proto__', 'cursor=%00', 'q[]=x', 'page=1e9'];
const PATHS = ['xyz', 'a'.repeat(3000), '%00', "'%20OR%201=1--", '..%2f..%2fetc%2fpasswd', UUID, '-1'];

const group = (failures) => [...new Set(failures.map((f) => f.replace(/ (\{|\[|param=|body=|null|"|\d).*-> /, ' -> ').replace(/\?.*-> /, ' -> ').replace(/\{"error.*$/, '')))].sort();
const fill = (path, value) => path.replace(/:x/g, value);

describe('legacy modules: hostile input, isolation, webhooks, uploads, cache', () => {
  let env; let anna; let ben;
  before(async () => { env = await createTestEnv(); anna = await seedAnna(env); ben = await env.createUser({ name: 'Ben' }); });
  after(async () => { await env.close(); });

  const call = (method, path, { token = anna.token, body, type = 'application/json', headers = {} } = {}) => fetch(env.base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': type } : {}),
      'X-Forwarded-For': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, ...headers },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
  const check = async (res, label) => {
    const text = await res.text();
    assert.ok(res.status < 500, `${label} -> ${res.status} ${text.slice(0, 160)}`);
    assert.ok(!LEAK.test(text), `${label} leaks: ${text.slice(0, 240)}`);
    return text;
  };

  it('every legacy route requires authentication', async () => {
    for (const [method, path] of SESSION_ROUTES) {
      if (path === '/medibot/status') continue;
      const res = await call(method, fill(path, UUID), { token: null, body: method === 'GET' || method === 'DELETE' ? undefined : {} });
      assert.equal(res.status, 401, `${method} ${path}`);
    }
  });

  it('hostile request bodies never cause a 5xx or leak internals', async () => {
    const failures = [];
    for (const [method, path] of SESSION_ROUTES) {
      if (method === 'GET' || method === 'DELETE') continue;
      for (const body of BODIES) {
        const res = await call(method, fill(path, UUID), { body: JSON.stringify(body), type: 'application/json' }).catch((e) => ({ status: 599, text: async () => String(e) }));
        const text = await res.text();
        if (res.status >= 500 || LEAK.test(text)) failures.push(`${method} ${path} ${JSON.stringify(body)?.slice(0, 50)} -> ${res.status} ${text.slice(0, 100)}`);
      }
    }
    assert.deepEqual(group(failures), []);
  });

  it('hostile path parameters and query strings never cause a 5xx', async () => {
    const failures = [];
    for (const [method, path] of SESSION_ROUTES) {
      const bodyInit = method === 'GET' || method === 'DELETE' ? {} : { body: '{}' };
      if (path.includes(':x')) {
        for (const bad of PATHS) {
          const res = await call(method, fill(path, bad), bodyInit);
          const text = await res.text();
          if (res.status >= 500 || LEAK.test(text)) failures.push(`${method} ${path} param=${bad.slice(0, 20)} -> ${res.status} ${text.slice(0, 100)}`);
        }
      }
      if (method === 'GET') {
        for (const q of QUERIES) {
          const res = await call(method, `${fill(path, UUID)}?${q}`);
          const text = await res.text();
          if (res.status >= 500 || LEAK.test(text)) failures.push(`${method} ${path}?${q} -> ${res.status} ${text.slice(0, 100)}`);
        }
      }
    }
    assert.deepEqual(group(failures), []);
  });

  it('account deletion works once, then the token is dead (and nothing 500s)', async () => {
    const doomed = await env.createUser();
    const res = await call('DELETE', '/v1/me', { token: doomed.token });
    await check(res, 'DELETE /v1/me');
    assert.ok(res.status < 300, String(res.status));
    assert.ok([401, 403, 404].includes((await call('GET', '/v1/me/profile', { token: doomed.token })).status));
    assert.ok((await call('DELETE', '/v1/me', { token: doomed.token })).status >= 400);
  });

  describe('one member can never reach another member\'s data (IDOR)', () => {
    it('patient records under /medibot/patients/:patientId', async () => {
      for (const suffix of ['', '/context', '/timeline', '/conditions', '/medications', '/allergies', '/labs']) {
        const res = await call('GET', `/medibot/patients/${anna.id}${suffix}`, { token: ben.token });
        const text = await check(res, `ben reads anna ${suffix}`);
        assert.ok([401, 403, 404].includes(res.status), `GET patients/anna${suffix} -> ${res.status} ${text.slice(0, 120)}`);
      }
      const write = await call('POST', `/medibot/patients/${anna.id}/conditions`, { token: ben.token, body: { name: 'Planted condition' } });
      assert.ok([401, 403, 404].includes(write.status), `write -> ${write.status}`);
      const put = await call('PUT', `/medibot/patients/${anna.id}`, { token: ben.token, body: { fullName: 'Hacked' } });
      assert.ok([401, 403, 404].includes(put.status), `put -> ${put.status}`);
      const rows = await env.pool.query("SELECT count(*)::int n FROM clinical_records WHERE patient_id = $1 AND name = 'Planted condition'", [anna.id]);
      assert.equal(rows.rows[0].n, 0);
    });

    it('clinical record reads AND writes under another member\'s patient id are refused', async () => {
      for (const kind of ['conditions', 'medications', 'allergies', 'labs']) {
        assert.equal((await call('GET', `/medibot/patients/${anna.id}/${kind}`, { token: ben.token })).status, 403, `read ${kind}`);
        assert.equal((await call('POST', `/medibot/patients/${anna.id}/${kind}`, { token: ben.token, body: { name: 'Planted', substance: 'Planted', value: 1 } })).status, 403, `write ${kind}`);
      }
      assert.equal((await call('GET', `/medibot/patients/${anna.id}/timeline`, { token: ben.token })).status, 403);
      const planted = await env.pool.query("SELECT count(*)::int n FROM clinical_records WHERE patient_id = $1 AND name = 'Planted'", [anna.id]);
      assert.equal(planted.rows[0].n, 0);
      assert.equal((await call('GET', '/medibot/patients/me/conditions', { token: anna.token })).status, 200, 'me alias still works');
      assert.equal((await call('GET', `/medibot/patients/${anna.id}/conditions`, { token: anna.token })).status, 200, 'own id still works');
    });

    it('encounters: cannot be created for, listed from, or read through the cache by another member', async () => {
      const made = await call('POST', '/medibot/encounters', { token: anna.token, body: { chiefComplaint: 'Annas private headache' } });
      assert.equal(made.status, 201);
      const encounterId = (await made.json()).id;
      assert.equal((await call('GET', `/medibot/encounters/${encounterId}`, { token: anna.token })).status, 200, 'Anna warms the cache');
      const peek = await call('GET', `/medibot/encounters/${encounterId}`, { token: ben.token });
      const peekText = await peek.text();
      assert.equal(peek.status, 403, peekText.slice(0, 120));
      assert.ok(!peekText.includes('private headache'));
      assert.equal((await call('POST', '/medibot/encounters', { token: ben.token, body: { patientId: anna.id, chiefComplaint: 'Planted' } })).status, 403);
      const list = await call('GET', `/medibot/encounters?patientId=${anna.id}`, { token: ben.token });
      assert.equal(list.status, 403);
      assert.ok(!(await list.text()).includes('private headache'));
      const mine = await (await call('GET', `/medibot/encounters?patientId=${ben.id}`, { token: ben.token })).json();
      assert.ok(!JSON.stringify(mine).includes('private headache'));
      assert.equal((await call('POST', `/medibot/encounters/${encounterId}/messages`, { token: ben.token, body: { content: 'hi' } })).status, 403);
      assert.equal((await call('PUT', `/medibot/encounters/${encounterId}/status`, { token: ben.token, body: { status: 'closed' } })).status, 403);
    });

    it('encounter input is validated', async () => {
      for (const body of [{ intent: 'hack' }, { riskLevel: 9 }, { symptoms: 'cough' }, { symptoms: Array(21).fill('x') }, { chiefComplaint: 'x'.repeat(501) }, { symptomState: 'no' }, { patientId: 'nope' }]) {
        assert.equal((await call('POST', '/medibot/encounters', { body })).status, 422, JSON.stringify(body).slice(0, 40));
      }
      assert.equal((await call('POST', '/medibot/encounters', { body: { intent: 'symptom', symptoms: ['cough'], chiefComplaint: 'Cough' } })).status, 201);
    });

    it('list limits are clamped, not trusted', async () => {
      for (const q of ['limit=-5', 'limit=abc', 'limit=99999999999', 'limit=1&limit=2', 'limit=0']) {
        for (const path of ['/medibot/encounters', '/medibot/documents', '/medibot/patients/me/timeline']) {
          assert.equal((await call('GET', `${path}?${q}`)).status, 200, `${path}?${q}`);
        }
      }
    });

    it('documents, encounters, notifications and wearable devices by id', async () => {
      const doc = anna.reportDoc.id;
      for (const [method, path, body] of [
        ['GET', `/medibot/documents/${doc}`], ['POST', `/medibot/documents/${doc}/commit`, {}],
        ['GET', `/medibot/encounters/${UUID}`], ['PUT', `/medibot/encounters/${UUID}/status`, { status: 'closed' }],
        ['POST', `/v1/notifications/${UUID}/engage`, {}], ['POST', `/v1/notifications/${UUID}/action`, {}],
        ['PATCH', `/v1/me/wearables/devices/${UUID}`, {}], ['DELETE', `/v1/me/wearables/devices/${UUID}`],
      ]) {
        const res = await call(method, path, { token: ben.token, body });
        await check(res, `${method} ${path}`);
        assert.ok([400, 403, 404, 422].includes(res.status), `${method} ${path} -> ${res.status}`);
      }
    });

    it('lists contain only the caller\'s rows', async () => {
      for (const path of ['/medibot/documents', '/medibot/encounters', '/v1/me/wearables/devices', '/v1/me/wearables/connections']) {
        const res = await call('GET', path, { token: ben.token });
        const text = await check(res, path);
        assert.ok(!text.includes(anna.id), `${path} exposes another member's id`);
      }
    });

    it('the response cache never serves one member\'s list to another', async () => {
      await env.pool.query(
        `INSERT INTO health_documents (patient_id, doc_type, original_filename, storage_key, mime_type, size_bytes, sha256, title)
         VALUES ($1,'lab_report','secret.pdf','k','application/pdf',1,'sha-secret-cache','Anna private')`, [anna.id]);
      const mine = await (await call('GET', '/medibot/documents', { token: anna.token })).text();
      assert.match(mine, /Anna private|secret\.pdf/);
      const theirs = await (await call('GET', '/medibot/documents', { token: ben.token })).text();
      assert.ok(!/Anna private|secret\.pdf/.test(theirs));
    });
  });

  describe('webhooks', () => {
    it('refuse missing, wrong and almost-right secrets, with a generic error', async () => {
      for (const [, path] of WEBHOOK_ROUTES) {
        for (const headers of [{}, { 'x-webhook-secret': 'wrong' }, { 'x-webhook-secret': `${WEBHOOK_SECRET}x` }, { 'x-webhook-secret': WEBHOOK_SECRET.slice(0, -1) }, { authorization: 'Bearer nope' }, { 'svix-signature': 'v1,AAAA', 'svix-timestamp': '1', 'svix-id': 'x' }]) {
          const res = await call('POST', path, { token: null, body: { event: 'x' }, headers });
          const text = await check(res, `${path} ${JSON.stringify(headers)}`);
          assert.equal(res.status, 401, `${path} ${JSON.stringify(headers)} -> ${res.status} ${text.slice(0, 100)}`);
        }
      }
    });

    it('with the right secret, junk payloads are rejected cleanly (no 5xx), including huge and malformed ones', async () => {
      const headers = { 'x-webhook-secret': WEBHOOK_SECRET };
      for (const [, path] of WEBHOOK_ROUTES) {
        for (const body of ['{"broken":', '[]', 'null', '"s"', JSON.stringify({ event: 'x'.repeat(100_000) }), JSON.stringify({ data: [{ user_id: UUID, value: 'NaN' }] }), '{}']) {
          await check(await call('POST', path, { token: null, body, headers }), `${path} body=${body.slice(0, 30)}`);
        }
      }
    });

    it('compares secrets without short-circuiting on length mismatch errors', async () => {
      const res = await call('POST', '/api/webhooks/health', { token: null, body: {}, headers: { 'x-webhook-secret': 'a'.repeat(5000) } });
      assert.equal(res.status, 401);
    });
  });

  describe('file uploads', () => {
    const upload = async (parts, token = anna.token) => {
      const form = new FormData();
      for (const [name, value, filename] of parts) {
        if (filename === undefined) form.append(name, value); else form.append(name, value, filename);
      }
      return fetch(`${env.base}/medibot/documents/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Forwarded-For': '10.7.7.7' }, body: form });
    };

    it('rejects a missing file, an empty file, a wrong field name and a non-file value', async () => {
      for (const parts of [[], [['file', new Blob([]), 'empty.pdf']], [['wrong', new Blob(['x']), 'a.pdf']], [['file', 'just text']]]) {
        const res = await upload(parts);
        const text = await check(res, 'upload');
        assert.ok(res.status >= 400 && res.status < 500, `${res.status} ${text.slice(0, 100)}`);
      }
    });

    it('rejects unsupported types, executables and mismatched content, whatever the filename claims', async () => {
      for (const [bytes, type, name] of [
        ['MZ\u0090\u0000\u0003', 'application/x-msdownload', 'virus.exe'],
        ['<script>alert(1)</script>', 'text/html', 'page.html'],
        ['not a pdf at all', 'application/pdf', 'fake.pdf'],
        ['GIF89a', 'image/png', 'wrong.png'],
        ['x', 'application/pdf', '../../../etc/passwd'],
        ['x', 'application/pdf', `${'a'.repeat(400)}.pdf`],
        ['x', 'application/pdf', 'bad\u0000name.pdf'],
      ]) {
        const res = await upload([['file', new Blob([bytes], { type }), name]]);
        const text = await check(res, `upload ${name.slice(0, 20)}`);
        assert.ok(res.status >= 400 && res.status < 500, `${name.slice(0, 20)} -> ${res.status} ${text.slice(0, 100)}`);
      }
      const saved = await env.pool.query("SELECT count(*)::int n FROM health_documents WHERE patient_id = $1 AND original_filename LIKE '%passwd%'", [anna.id]);
      assert.equal(saved.rows[0].n, 0, 'a path-traversal filename was stored');
    });

    it('refuses to fetch internal or non-https URLs (SSRF) and never contacts them', async () => {
      const http = await import('node:http');
      let hits = 0;
      const listener = http.createServer((_req, res) => { hits += 1; res.end('%PDF-1.4 secret'); });
      await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
      const { port } = listener.address();
      try {
        for (const url of [
          `http://127.0.0.1:${port}/x.pdf`, `https://127.0.0.1:${port}/x.pdf`, 'https://localhost/x.pdf', 'https://169.254.169.254/latest/meta-data/',
          'https://[::1]/x.pdf', 'https://[::ffff:127.0.0.1]/x.pdf', 'https://2130706433/x.pdf', 'https://0x7f000001/x.pdf', 'https://10.0.0.5/x.pdf',
          'https://192.168.1.1/x.pdf', 'https://user:pass@example.com/x.pdf', 'file:///etc/passwd', 'ftp://example.com/x.pdf', 'javascript:alert(1)',
          'https://example.com:8443/x.pdf', 'https://service.internal/x.pdf', 'not a url', 'https://metadata.google.internal/',
        ]) {
          const res = await call('POST', '/medibot/documents/upload', { body: { url } });
          const text = await check(res, `ssrf ${url}`);
          assert.ok(res.status >= 400 && res.status < 500, `${url} -> ${res.status} ${text.slice(0, 100)}`);
          assert.ok(!text.includes('secret'), url);
        }
        assert.equal(hits, 0, 'the internal listener must never be contacted');
      } finally { listener.close(); }
    });

    it('classifies private addresses correctly', async () => {
      const { isPrivateAddress } = await import('../src/util/safe-fetch.js');
      for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '224.0.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:10.0.0.1', 'garbage']) assert.equal(isPrivateAddress(a), true, a);
      for (const a of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) assert.equal(isPrivateAddress(a), false, a);
    });

    it('accepts real files by content and ignores the claimed type and filename', async () => {
      const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
      const res = await upload([['file', new Blob([png], { type: 'application/octet-stream' }), '../../weird name?.txt']]);
      const text = await check(res, 'png upload');
      assert.ok(res.status === 201 || res.status === 200, `${res.status} ${text.slice(0, 160)}`);
      const row = (await env.pool.query('SELECT original_filename, mime_type FROM health_documents WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 1', [anna.id])).rows[0];
      assert.equal(row.mime_type, 'image/png');
      assert.ok(row.original_filename.endsWith('.png') && !row.original_filename.includes('/') && !row.original_filename.includes('..'), row.original_filename);
    });

    it('an oversized file is refused with 413, not a crash', async () => {
      const res = await upload([['file', new Blob([Buffer.alloc(21 * 1024 * 1024, 1)], { type: 'application/pdf' }), 'big.pdf']]);
      const text = await check(res, 'oversize');
      assert.ok(res.status === 413 || (res.status >= 400 && res.status < 500), `${res.status} ${text.slice(0, 100)}`);
    });

    it('server stays healthy afterwards', async () => {
      assert.equal((await call('GET', '/health', { token: null })).status, 200);
    });
  });
});
