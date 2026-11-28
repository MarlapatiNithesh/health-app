import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';

describe('PDF reports', () => {
  let env; let anna;
  before(async () => { env = await createTestEnv({ clock: '15:00' }); anna = await seedAnna(env, { appointments: false }); });
  after(async () => { await env.close(); });

  let client = 0;
  const download = async (path, token = anna.token) => {
    const headers = { 'X-Forwarded-For': `10.9.${(client >> 8) & 255}.${client++ & 255}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) };
    const res = await fetch(`${env.base}${path}`, { headers });
    return { res, bytes: Buffer.from(await res.arrayBuffer()) };
  };

  it('requires authentication', async () => {
    assert.equal((await download('/v1/me/analytics/export.pdf', null)).res.status, 401);
    assert.equal((await download('/v1/me/dossier/export.pdf', null)).res.status, 401);
  });

  it('the analytics report is a real PDF download, even for a member with no data', async () => {
    const fresh = await env.createUser({ name: 'Empty Member' });
    for (const token of [anna.token, fresh.token]) {
      const { res, bytes } = await download('/v1/me/analytics/export.pdf?days=30', token);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'application/pdf');
      assert.match(res.headers.get('content-disposition'), /attachment; filename="fitsure-analytics-30d\.pdf"/);
      assert.equal(res.headers.get('cache-control'), 'private, no-store');
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
      assert.match(bytes.subarray(-8).toString(), /%%EOF/);
      assert.ok(bytes.length > 1500);
      assert.equal(Number(res.headers.get('content-length')), bytes.length);
    }
  });

  it('the dossier is a PDF in both detail levels, and concise is smaller', async () => {
    await anna.post('/v1/me/history', { kind: 'surgical', title: 'Appendectomy', occurredYear: 2016 });
    const clinical = await download('/v1/me/dossier/export.pdf');
    const concise = await download('/v1/me/dossier/export.pdf?detail=concise');
    for (const { res, bytes } of [clinical, concise]) {
      assert.equal(res.status, 200);
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    }
    assert.ok(concise.bytes.length < clinical.bytes.length);
  });

  it('rejects bad parameters and respects consent', async () => {
    assert.equal((await download('/v1/me/analytics/export.pdf?days=5')).res.status, 422);
    assert.equal((await download('/v1/me/dossier/export.pdf?detail=x')).res.status, 422);
    const noConsent = await env.createUser({ consent: false });
    assert.equal((await download('/v1/me/analytics/export.pdf', noConsent.token)).res.status, 403);
  });
});
