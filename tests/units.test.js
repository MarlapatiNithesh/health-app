import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { CacheManager } from '../src/cache/cache-manager.js';
import { buildInsight, deltaLabel, minutesLabel } from '../src/domain/insights.js';
import { DoseEscalationWorker } from '../src/modules/caregiver/dose-escalation.worker.js';
import { cors, rejectUnsafeInput, securityHeaders } from '../src/middleware/http-safety.js';
import { dateOnly } from '../src/validation/schemas.js';

const base = { sleepMinutes: 450, sleepGoalMinutes: 420, steps: 8000, stepsGoal: 8000, hasDiabetes: true, vitalsSteady: true };

describe('insight rules (every branch)', () => {
  it('returns nothing without data', () => assert.equal(buildInsight({ ...base, sleepMinutes: null, steps: null }), null));
  it('flags unsteady vitals before anything else', () => assert.equal(buildInsight({ ...base, vitalsSteady: false, sleepMinutes: 100 }).key, 'review_readings'));
  it('short night and low steps together', () => {
    const i = buildInsight({ ...base, sleepMinutes: 330, steps: 1000 });
    assert.equal(i.key, 'short_night_behind_steps');
    assert.match(i.body, /would help your sugar levels/);
  });
  it('short night alone', () => assert.equal(buildInsight({ ...base, sleepMinutes: 330 }).key, 'short_night'));
  it('behind on steps alone, worded for non-diabetic members', () => {
    const i = buildInsight({ ...base, steps: 1000, hasDiabetes: false });
    assert.equal(i.key, 'behind_steps');
    assert.match(i.body, /can lift your energy/);
  });
  it('on track', () => assert.equal(buildInsight(base).key, 'on_track'));
  it('works with sleep only, steps only, and a zero goal', () => {
    assert.equal(buildInsight({ ...base, steps: null }).key, 'on_track');
    assert.equal(buildInsight({ ...base, sleepMinutes: null, steps: 100 }).key, 'behind_steps');
    assert.equal(buildInsight({ ...base, stepsGoal: 0, steps: 0 }).key, 'on_track');
  });
  it('formats durations', () => {
    assert.equal(minutesLabel(445), '7h 25');
    assert.equal(minutesLabel(60), '1h 00');
    assert.equal(deltaLabel(-50), '-50m');
    assert.equal(deltaLabel(75), '+1h 15m');
    assert.equal(deltaLabel(0), '+0m');
  });
});

describe('escalation worker lifecycle', () => {
  it('starts once, never overlaps sweeps, survives failures, and stops', async () => {
    let calls = 0; let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const worker = new DoseEscalationWorker({ intervalMs: 1_000_000, escalationService: { sweep: async () => { calls += 1; await gate; return { reminders: 1, caregiverAlerts: 0, failures: 0 }; } } });
    assert.equal(worker.start(), worker.start(), 'second start is a no-op');
    const first = worker.tick();
    assert.equal(await worker.tick(), null, 'a sweep already running is skipped');
    release();
    assert.deepEqual(await first, { reminders: 1, caregiverAlerts: 0, failures: 0 });
    assert.equal(calls, 1);
    worker.service = { sweep: async () => { throw new Error('db down'); } };
    assert.equal(await worker.tick(), null, 'a failing sweep is swallowed');
    assert.equal(worker.running, false, 'and the lock is released');
    worker.stop();
    worker.stop();
    assert.equal(worker.timer, null);
  });
});

describe('http safety middleware', () => {
  const run = (middleware, req) => new Promise((resolve) => {
    const headers = {};
    const res = { setHeader: (k, v) => { headers[k] = v; }, removeHeader: (k) => { delete headers[k]; }, status: (code) => ({ end: () => resolve({ headers, ended: code }) }) };
    middleware({ method: 'GET', headers: {}, ...req }, res, (err) => resolve({ headers, err }));
  });

  it('adds hardening headers', async () => assert.equal((await run(securityHeaders, {})).headers['X-Content-Type-Options'], 'nosniff'));

  it('CORS: listed origins only; dev reflects; production without a list allows none; preflight is answered', async () => {
    assert.equal((await run(cors({ allowedOrigins: ['https://a.test'] }), { headers: { origin: 'https://a.test' } })).headers['Access-Control-Allow-Origin'], 'https://a.test');
    assert.equal((await run(cors({ allowedOrigins: ['https://a.test'] }), { headers: { origin: 'https://evil.test' } })).headers['Access-Control-Allow-Origin'], undefined);
    assert.equal((await run(cors({ isProduction: false }), { headers: { origin: 'http://localhost:5173' } })).headers['Access-Control-Allow-Origin'], 'http://localhost:5173');
    assert.equal((await run(cors({ isProduction: true }), { headers: { origin: 'https://evil.test' } })).headers['Access-Control-Allow-Origin'], undefined);
    assert.equal((await run(cors({ isProduction: true }), { method: 'OPTIONS' })).ended, 204);
    const credentials = (await run(cors({ isProduction: false }), { headers: { origin: 'http://x.test' } })).headers['Access-Control-Allow-Credentials'];
    assert.equal(credentials, undefined, 'credentials are never advertised');
  });

  it('rejects NUL bytes anywhere, including keys and very deep nesting, without recursing', async () => {
    for (const body of [{ a: '\u0000' }, { 'k\u0000': 1 }, { a: [{ b: ['x\u0000'] }] }]) {
      assert.equal((await run(rejectUnsafeInput, { body, query: {}, params: {} })).err.code, 'invalid_input');
    }
    let deep = {};
    for (let i = 0; i < 100_000; i += 1) deep = { d: deep };
    assert.ok((await run(rejectUnsafeInput, { body: deep, query: {}, params: {} })).err, 'absurdly large input is refused, not crashed on');
    assert.equal((await run(rejectUnsafeInput, { body: { ok: 'fine' }, query: { q: 'x' }, params: {} })).err, undefined);
  });
});

describe('calendar dates', () => {
  it('accepts real days only', () => {
    for (const good of ['2026-02-28', '2028-02-29', '2026-12-31']) assert.ok(dateOnly.safeParse(good).success, good);
    for (const bad of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '26-01-01', '2026-1-1', '', '2026-01-01T00:00:00Z']) assert.ok(!dateOnly.safeParse(bad).success, bad);
  });
});

describe('CacheManager O(1) LRU & Route Coalescing', () => {
  it('maintains true O(1) LRU order on get() and evicts least-recently-used key', () => {
    const cache = new CacheManager({ maxEntries: 3, evictionPolicy: 'LRU' });
    cache.set('k1', 1, 10_000);
    cache.set('k2', 2, 10_000);
    cache.set('k3', 3, 10_000);

    // Touch k1 so k2 becomes oldest
    assert.equal(cache.get('k1'), 1);

    cache.set('k4', 4, 10_000);
    assert.equal(cache.get('k2'), undefined);
    assert.equal(cache.get('k1'), 1);
    assert.equal(cache.get('k3'), 3);
    assert.equal(cache.get('k4'), 4);
  });

  it('coalesces 200 concurrent cold-cache GETs into a single handler execution', async () => {
    const cache = new CacheManager({ evictionPolicy: 'LRU' });
    const app = express();
    let executions = 0;

    app.get('/burst', cache.routeCache(5_000), async (_req, res) => {
      executions += 1;
      await new Promise((r) => setTimeout(r, 25));
      res.json({ status: 'ok', count: executions });
    });

    const server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
      const results = await Promise.all(
        Array.from({ length: 200 }, () => fetch(`${base}/burst`).then((r) => r.json())),
      );
      assert.equal(executions, 1);
      assert.equal(results.length, 200);
      assert.ok(results.every((r) => r.status === 'ok' && r.count === 1));
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
