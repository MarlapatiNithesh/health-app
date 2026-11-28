import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createTestEnv } from './helpers/harness.js';

describe('auth: signup, login, sessions, social', () => {
  let env;
  before(async () => { env = await createTestEnv(); });
  after(async () => { await env.close(); });

  const signup = (over = {}) => env.api('POST', '/auth/signup', null, {
    email: `a${Date.now()}${Math.random().toString(36).slice(2, 6)}@fitsure.test`,
    password: 'supersecret1', fullName: 'Asha Rao', acceptTerms: true, ...over,
  });

  it('signs up, stores terms acceptance and grants consent so clinical screens work immediately', async () => {
    const r = await signup();
    assert.equal(r.status, 201);
    assert.ok(r.body.accessToken && r.body.refreshToken);
    const row = (await env.pool.query('SELECT terms_accepted_at FROM members WHERE id=$1', [r.body.member.id])).rows[0];
    assert.ok(row.terms_accepted_at);
    const care = await env.api('GET', '/v1/me/records', r.body.accessToken);
    assert.equal(care.status, 200);
  });

  it('requires the terms checkbox (422 terms_required)', async () => {
    const r = await signup({ acceptTerms: false });
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'terms_required');
    assert.equal((await signup({ acceptTerms: undefined })).status, 422);
  });

  it('validates email and password strength', async () => {
    assert.equal((await signup({ email: 'nope' })).status, 400);
    assert.equal((await signup({ password: 'short1' })).status, 400);
    assert.equal((await signup({ password: 'allletters' })).body.error.code, 'weak_password');
    assert.equal((await signup({ password: 'x'.repeat(201) + '1' })).status, 400);
  });

  it('rejects a duplicate email (case-insensitive) with 409', async () => {
    const first = await signup();
    const dup = await signup({ email: first.body.member.email.toUpperCase() });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'email_taken');
  });

  it('logs in, rejects bad credentials without revealing which part was wrong', async () => {
    const s = await signup();
    const email = s.body.member.email;
    const ok = await env.api('POST', '/auth/login', null, { email, password: 'supersecret1' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.isNewUser, false);
    const bad = await env.api('POST', '/auth/login', null, { email, password: 'wrongpass1' });
    const ghost = await env.api('POST', '/auth/login', null, { email: 'ghost@fitsure.test', password: 'wrongpass1' });
    assert.equal(bad.status, 401);
    assert.deepEqual(bad.body.error.message, ghost.body.error.message);
  });

  it('refresh issues a fresh session and rejects garbage and access tokens', async () => {
    const s = await signup();
    const first = (await env.api('POST', '/auth/login', null, { email: s.body.member.email, password: 'supersecret1' })).body;
    const refreshed = await env.api('POST', '/auth/refresh', null, { refreshToken: first.refreshToken });
    assert.equal(refreshed.status, 200);
    assert.ok(refreshed.body.accessToken && refreshed.body.refreshToken);
    assert.equal((await env.api('POST', '/auth/refresh', null, { refreshToken: 'nonsense' })).status, 401);
    assert.equal((await env.api('POST', '/auth/refresh', null, { refreshToken: first.accessToken })).status, 401);
    assert.equal((await env.api('GET', '/v1/me/records', refreshed.body.refreshToken)).status, 401, 'a refresh token is not an access token');
  });

  const lastCode = () => env.sent.filter((m) => m.template === 'RESET_PASSWORD').at(-1).params.RESET_CODE;

  it('forgot-password never reveals whether the account exists and emails a 6-digit code', async () => {
    const s = await signup();
    env.sent.length = 0;
    const known = await env.api('POST', '/auth/forgot-password', null, { email: s.body.member.email });
    const unknown = await env.api('POST', '/auth/forgot-password', null, { email: 'nobody@fitsure.test' });
    assert.deepEqual(known.body, unknown.body);
    assert.equal(env.sent.filter((m) => m.template === 'RESET_PASSWORD').length, 1);
    assert.match(lastCode(), /^\d{6}$/);
    assert.equal(JSON.stringify(known.body).includes(lastCode()), false, 'the code is only ever sent by email');
  });

  it('reset with the emailed code: verify, choose a password, sessions end, the reset works once', async () => {
    const s = await signup();
    const email = s.body.member.email;
    const login = (await env.api('POST', '/auth/login', null, { email, password: 'supersecret1' })).body;
    env.sent.length = 0;
    await env.api('POST', '/auth/forgot-password', null, { email });

    const verified = await env.api('POST', '/auth/verify-reset-code', null, { email, code: lastCode() });
    assert.equal(verified.status, 200);
    const { resetToken } = verified.body;
    assert.ok(resetToken);
    assert.equal((await env.api('POST', '/auth/verify-reset-code', null, { email, code: lastCode() })).status, 400, 'a code works once');

    assert.equal((await env.api('POST', '/auth/reset-password', null, { resetToken, newPassword: 'short' })).status, 400);
    assert.equal((await env.api('POST', '/auth/reset-password', null, { resetToken, newPassword: 'brandnewpass9' })).status, 200);
    assert.equal((await env.api('POST', '/auth/reset-password', null, { resetToken, newPassword: 'another1pass' })).status, 400, 'the reset token works once');
    assert.equal((await env.api('POST', '/auth/refresh', null, { refreshToken: login.refreshToken })).status, 401);
    assert.equal((await env.api('POST', '/auth/login', null, { email, password: 'brandnewpass9' })).status, 200);
    assert.equal(env.sent.filter((m) => m.template === 'PASSWORD_CHANGED').length, 1);
  });

  it('a wrong code is refused, and five wrong guesses lock the code', async () => {
    const s = await signup();
    const email = s.body.member.email;
    env.sent.length = 0;
    await env.api('POST', '/auth/forgot-password', null, { email });
    const real = lastCode();
    const wrong = real === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) {
      const res = await env.api('POST', '/auth/verify-reset-code', null, { email, code: wrong });
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'invalid_code');
    }
    assert.equal((await env.api('POST', '/auth/verify-reset-code', null, { email, code: real })).status, 400, 'locked after 5 wrong guesses');
    assert.equal((await env.api('POST', '/auth/verify-reset-code', null, { email, code: '12ab56' })).status, 400);
    assert.equal((await env.api('POST', '/auth/verify-reset-code', null, { email: 'nobody@fitsure.test', code: '123456' })).status, 400);
  });

  it('a member can set the health goal, and it is returned with the profile', async () => {
    const s = await signup();
    const token = s.body.accessToken;
    assert.equal((await env.api('PUT', '/v1/me/goal', token, { goal: 'nonsense' })).status, 422);
    assert.equal((await env.api('PUT', '/v1/me/goal', token, { goal: 'cardio' })).body.goal, 'cardio');
    assert.equal((await env.api('GET', '/v1/me/profile', token)).body.goal, 'cardio');
  });

  it('verifies email once', async () => {
    env.sent.length = 0;
    const s = await signup();
    const token = env.sent.find((m) => m.template === 'VERIFY_EMAIL').params.VERIFY_EMAIL_URL.split('=').pop();
    assert.equal((await env.api('POST', '/auth/verify-email', null, { token })).status, 200);
    assert.equal((await env.api('POST', '/auth/verify-email', null, { token })).status, 400);
    assert.equal(s.status, 201);
  });

  describe('social sign-in (web authorization-code flow)', () => {
    it('builds the provider URL with a signed state for both providers', async () => {
      const g = await env.api('GET', '/auth/oauth/google/url');
      assert.equal(g.status, 200);
      const url = new URL(g.body.url);
      assert.equal(url.hostname, 'accounts.google.com');
      assert.equal(url.searchParams.get('client_id'), 'google-client');
      assert.equal(url.searchParams.get('response_type'), 'code');
      assert.equal(url.searchParams.get('state'), g.body.state);
      const f = await env.api('GET', '/auth/oauth/facebook/url');
      assert.equal(new URL(f.body.url).hostname, 'www.facebook.com');
      assert.equal((await env.api('GET', '/auth/oauth/twitter/url')).status, 404);
    });

    const signState = (claims) => {
      const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
      return `${payload}.${createHmac('sha256', env.jwtSecret).update(payload).digest('base64url')}`;
    };
    const callback = (state, extra = {}, provider = 'google') =>
      env.api('POST', `/auth/oauth/${provider}/callback`, null, { code: 'abc', state, ...extra });

    it('rejects a forged, tampered, expired or wrong-provider state (login CSRF)', async () => {
      const real = (await env.api('GET', '/auth/oauth/google/url')).body.state;
      assert.equal((await callback('garbage')).body.error.code, 'invalid_oauth_state');
      assert.equal((await callback(real.slice(0, -2) + 'xx')).body.error.code, 'invalid_oauth_state');
      assert.equal((await callback(real, {}, 'facebook')).body.error.code, 'invalid_oauth_state');
      const expired = signState({ p: 'google', n: 'x', t: Date.now() - 11 * 60_000 });
      assert.equal((await callback(expired)).body.error.code, 'invalid_oauth_state');
      const future = signState({ p: 'google', n: 'x', t: Date.now() + 10 * 60_000 });
      assert.equal((await callback(future)).body.error.code, 'invalid_oauth_state');
      assert.equal((await env.api('POST', '/auth/oauth/google/callback', null, { state: real })).status, 422);
    });

    describe('with the provider stubbed', () => {
      const realFetch = globalThis.fetch;
      let profile;
      before(() => {
        const json = (body) => ({ ok: true, status: 200, json: async () => body });
        globalThis.fetch = async (url, opts) => {
          const u = String(url);
          if (u.includes('oauth2.googleapis.com/token')) return json({ access_token: 'tok' });
          if (u.includes('googleapis.com/oauth2/v3/userinfo')) return json(profile);
          return realFetch(url, opts);
        };
      });
      after(() => { globalThis.fetch = realFetch; });

      it('creates the account once terms are accepted, then signs the same user in again', async () => {
        profile = { sub: 'g-1', email_verified: true, email: `gina${Date.now()}@fitsure.test`, name: 'Gina Gomez', picture: 'http://x/p.png' };
        const state = (await env.api('GET', '/auth/oauth/google/url')).body.state;
        const first = await callback(state, { acceptTerms: true });
        assert.equal(first.status, 200);
        assert.equal(first.body.isNewUser, true);
        assert.equal(first.body.member.emailVerified, true);
        assert.equal((await env.api('GET', '/v1/me/records', first.body.accessToken)).status, 200);
        const again = await callback((await env.api('GET', '/auth/oauth/google/url')).body.state);
        assert.equal(again.status, 200);
        assert.equal(again.body.isNewUser, false);
        assert.equal(again.body.member.id, first.body.member.id);
      });

      it('refuses to create a new account without accepting the terms', async () => {
        profile = { sub: 'g-2', email_verified: true, email: `noterms${Date.now()}@fitsure.test`, name: 'No Terms' };
        const r = await callback((await env.api('GET', '/auth/oauth/google/url')).body.state);
        assert.equal(r.status, 422);
        assert.equal(r.body.error.code, 'terms_required');
        const exists = await env.pool.query('SELECT 1 FROM members WHERE lower(email)=lower($1)', [profile.email]);
        assert.equal(exists.rowCount, 0);
      });

      it('links to an existing email/password account instead of duplicating it', async () => {
        const s = await signup();
        profile = { sub: 'g-3', email_verified: true, email: s.body.member.email, name: 'Same Person' };
        const r = await callback((await env.api('GET', '/auth/oauth/google/url')).body.state);
        assert.equal(r.status, 200);
        assert.equal(r.body.member.id, s.body.member.id);
        assert.equal(r.body.isNewUser, false);
      });

      it('rejects a provider account that has no email', async () => {
        profile = { sub: 'g-4', name: 'No Email' };
        const r = await callback((await env.api('GET', '/auth/oauth/google/url')).body.state, { acceptTerms: true });
        assert.ok([400, 401].includes(r.status));
      });
    });
  });

  it('rate limits login attempts per client (brute force protection)', async () => {
    const statuses = [];
    const pinned = { 'X-Forwarded-For': '203.0.113.9' };
    for (let i = 0; i < 14; i += 1) {
      statuses.push((await env.api('POST', '/auth/login', null, { email: 'x@fitsure.test', password: 'wrongpass1' }, pinned)).status);
    }
    assert.ok(statuses.includes(429), `expected a 429 in ${statuses.join(',')}`);
    // a different client is unaffected
    assert.notEqual((await env.api('POST', '/auth/login', null, { email: 'x@fitsure.test', password: 'wrongpass1' }, { 'X-Forwarded-For': '203.0.113.10' })).status, 429);
  });

  it('ignores a spoofed X-Forwarded-For when the proxy is not trusted (default config)', async () => {
    const { createApp } = await import('../src/app.js');
    const { EmailService } = await import('../src/integrations/email/email.service.js');
    const { app } = createApp({
      jwtSecret: env.jwtSecret, pool: env.pool, startNotificationScheduler: false, startDoseEscalation: false,
      emailService: new EmailService({ brevo: { sendEmail: async () => ({}) }, appUrl: 'http://x' }), appUrl: 'http://x',
    });
    const server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    try {
      const statuses = [];
      for (let i = 0; i < 14; i += 1) {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `198.51.100.${i}` },
          body: JSON.stringify({ email: 'x@fitsure.test', password: 'wrongpass1' }),
        });
        statuses.push(res.status);
      }
      assert.ok(statuses.includes(429), `rotating the header must not evade the limit: ${statuses.join(',')}`);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it('never leaks internals on malformed input', async () => {
    const r = await env.api('POST', '/auth/login', null, { email: { $ne: 1 }, password: ['x'] });
    assert.ok([400, 401, 429].includes(r.status));
    assert.ok(!JSON.stringify(r.body).match(/stack|pg_|postgres|SELECT /i));
  });
});
