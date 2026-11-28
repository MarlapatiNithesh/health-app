import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';

describe('database rights', () => {
  let env;
  before(async () => { env = await createTestEnv({ leastPrivilege: true }); });
  after(async () => { await env.close(); });

  it('the app role is a plain role: no superuser, no BYPASSRLS, cannot create roles or databases', async () => {
    const { rows } = await env.pool.query('SELECT current_user AS name, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = current_user');
    assert.deepEqual(
      [rows[0].rolsuper, rows[0].rolbypassrls, rows[0].rolcreaterole, rows[0].rolcreatedb], [false, false, false, false], rows[0].name);
  });

  it('no table relies on row-level security that the app never switches on', async () => {
    const { rows } = await env.pool.query(
      "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND (relrowsecurity OR relforcerowsecurity)");
    assert.deepEqual(rows, []);
    assert.equal((await env.pool.query("SELECT count(*)::int n FROM pg_policies WHERE schemaname = 'public'")).rows[0].n, 0);
  });

  it('every screen works for that role and members still only see their own data', async () => {
    const anna = await seedAnna(env);
    const ben = await env.createUser();
    for (const path of ['/v1/me/today', '/v1/me/care/plan', '/v1/me/records', '/v1/me/vitals', '/v1/me/emergency']) {
      assert.equal((await anna.get(path)).status, 200, path);
    }
    assert.equal((await env.api('GET', '/v1/me/records', ben.token)).body.latestReport, null);
    assert.equal((await env.api('GET', `/v1/me/records/reports/${anna.reportDoc.id}`, ben.token)).status, 404);
  });

  it('the app role cannot alter the schema or read other databases\' roles', async () => {
    await assert.rejects(env.pool.query('DROP TABLE members'), /must be owner|permission denied/);
    await assert.rejects(env.pool.query('CREATE ROLE intruder'), /permission denied/);
    await assert.rejects(env.pool.query('TRUNCATE audit_log'), /permission denied|must be owner/, 'the audit trail cannot be wiped');
  });
});
