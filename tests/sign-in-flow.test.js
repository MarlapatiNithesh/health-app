import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';

describe('first-run flow: sign-in options, goal, health access, Home', () => {
  let env;
  before(async () => { env = await createTestEnv(); });
  after(async () => { await env.close(); });

  it('publishes only the public client ids the app needs for Google and Facebook sign-in', async () => {
    const res = await env.api('GET', '/auth/oauth/config');
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body).sort(), ['facebookAppId', 'googleClientId', 'status']);
  });

  it('the removed unverified social endpoints are gone', async () => {
    assert.equal((await env.api('POST', '/auth/social', null, { email: 'victim@example.com', provider: 'google' })).status, 404);
    assert.equal((await env.api('POST', '/auth/google/complete-profile', null, { email: 'victim@example.com' })).status, 404);
  });

  it('a new member has no goal until they choose one', async () => {
    const user = await env.createUser();
    assert.equal((await env.api('GET', '/v1/me/profile', user.token)).body.goal, null);
    assert.equal((await env.api('PUT', '/v1/me/goal', user.token, { goal: 'weight' })).status, 200);
    assert.equal((await env.api('GET', '/v1/me/profile', user.token)).body.goal, 'weight');
  });

  it('body details are saved step by step, so an unfinished sign-up resumes where it stopped', async () => {
    const user = await env.createUser();
    const fresh = (await env.api('GET', '/v1/me/profile', user.token)).body;
    assert.equal(fresh.bloodGroup, null);
    assert.equal(fresh.gender, null);

    const saved = await env.api('PATCH', '/v1/me/profile', user.token, { gender: 'female', bloodGroup: 'O+', heightCm: 162, weightKg: 68.5 });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.bloodGroup, 'O+');

    // A later session (another sign-in) sees everything that was saved.
    const again = (await env.api('GET', '/v1/me/profile', user.token)).body;
    assert.deepEqual([again.gender, again.bloodGroup, again.heightCm, again.weightKg], ['female', 'O+', 162, 68.5]);

    const bad = await env.api('PATCH', '/v1/me/profile', user.token, { bloodGroup: 'Z+' });
    assert.equal(bad.status, 422);
  });

  it('Home lists only the health metrics the member switched on, and starts empty', async () => {
    const user = await env.createUser();
    const before = await env.api('GET', '/v1/me/today', user.token);
    assert.equal(before.status, 200);
    assert.deepEqual(before.body.healthAccess.enabledMetrics, []);
    assert.equal(before.body.heartRate, null);
    assert.equal(before.body.recentActivity.steps, 0);
    assert.equal(before.body.essentials.items.filter((i) => i.kind === 'medication').length, 0, 'a new member has no medicines until they add one');

    const connect = await env.api('PUT', '/v1/me/phone-health/connection', user.token, {
      provider: 'health_connect', platform: 'android', permissions: ['steps', 'heart_rate'],
    });
    assert.equal(connect.status, 200);
    const after = await env.api('GET', '/v1/me/today', user.token);
    assert.deepEqual(after.body.healthAccess.enabledMetrics, ['heart_rate', 'steps']);
  });
});
