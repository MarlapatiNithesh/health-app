import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createTestEnv } from './helpers/harness.js';
import { openapi } from '../src/docs/openapi.js';

const UUID = '00000000-0000-4000-8000-000000000000';
const SAMPLE = { id: UUID, taskId: UUID, provider: 'google', token: 'a'.repeat(64) };
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const concrete = (p) => p.replace(/\{(\w+)\}/g, (_, name) => SAMPLE[name]);

const operations = Object.entries(openapi.paths).flatMap(([path, item]) => METHODS.filter((m) => item[m]).map((m) => ({ path, method: m, op: item[m] })));

describe('API documentation (OpenAPI)', () => {
  let env;
  before(async () => { env = await createTestEnv(); });
  after(async () => { await env.close(); });

  it('every $ref resolves', () => {
    const missing = [];
    (function walk(node) {
      if (Array.isArray(node)) return node.forEach(walk);
      if (node && typeof node === 'object') {
        if (typeof node.$ref === 'string' && !openapi.components.schemas[node.$ref.split('/').pop()]) missing.push(node.$ref);
        Object.values(node).forEach(walk);
      }
    }(openapi));
    assert.deepEqual(missing, []);
  });

  it('every operation has a summary, a tag and at least one response', () => {
    for (const { path, method, op } of operations) {
      assert.ok(op.summary && op.tags?.length && Object.keys(op.responses).length, `${method} ${path}`);
    }
  });

  it('every documented operation exists on the running server', async () => {
    for (const { path, method, op } of operations) {
      const withBody = ['post', 'put', 'patch'].includes(method) ? {} : undefined;
      const res = await env.api(method.toUpperCase(), concrete(path), null, withBody);
      assert.notEqual(res.status, 405, `${method} ${path}`);
      if (op.security?.length) assert.equal(res.status, 401, `${method} ${path} should require a token`);
      else if (!path.includes('{')) assert.notEqual(res.status, 404, `${method} ${path} is documented but missing`);
    }
  });

  it('every route in the route files is documented', async () => {
    const files = {
      'auth/auth.routes.js': ['/auth'], 'dashboard/dashboard.routes.js': ['/v1/me'], 'medication/medication.routes.js': ['/v1/me/care'],
      'records/records.routes.js': ['/v1/me/records'], 'vitals/vitals.routes.js': ['/v1/me/vitals'], 'emergency/emergency.routes.js': ['/v1/me/emergency'],
    };
    const undocumented = [];
    for (const [file, [prefix]] of Object.entries(files)) {
      const source = await readFile(new URL(`../src/modules/${file}`, import.meta.url), 'utf8');
      for (const [, method, route] of source.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']*)'/g)) {
        let full = (file === 'records/records.routes.js' && route === '/:token' ? '/v1/shared' : prefix) + (route === '/' || route === '/:token' ? '' : route);
        if (route === '/:token') full += '/:token';
        const key = full.replace(/:(\w+)/g, '{$1}').replace(/\/oauth\/(google|facebook)\/callback$/, '/oauth/{provider}/callback');
        const documented = openapi.paths[key]?.[method]
          ?? openapi.paths[key.replace(/\{(?!provider|token|taskId)\w+\}/g, '{id}')]?.[method];
        if (!documented) undocumented.push(`${method.toUpperCase()} ${key}`);
      }
    }
    assert.deepEqual(undocumented, []);
  });

  it('serves the interactive page and the raw spec', async () => {
    const page = await fetch(`${env.base}/docs/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /swagger/i);
    const raw = await (await fetch(`${env.base}/openapi.json`)).json();
    assert.equal(raw.info.title, 'FitSure API');
    assert.equal(Object.keys(raw.paths).length, Object.keys(openapi.paths).length);
  });
});
