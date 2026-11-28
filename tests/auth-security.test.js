import { createRefreshToken } from '../src/security/tokens.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';

const PASSWORD = 'supersecret1';

describe('auth: security edge cases', () => {
  let env;
  const realFetch = globalThis.fetch;
  let google; let facebook;
  before(async () => {
    env = await createTestEnv();
    const json = (body, ok = true, status = 200) => ({ ok, status, json: async () => body });
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/tokeninfo')) return google ? json(google) : json({}, false, 400);
      if (u.includes('graph.facebook.com/me')) return facebook ? json(facebook) : json({ error: {} }, false, 400);
      return realFetch(url, opts);
    };
  });
  after(async () => { globalThis.fetch = realFetch; await env.close(); });
  const post = (path, body, token) => env.api('POST', path, token ?? null, body);
  const stamp = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;

  it('does not reveal a suspended account to someone who does not know the password', async () => {
    const user = await env.createUser();
    await env.pool.query("UPDATE members SET status = 'suspended' WHERE id = $1", [user.id]);
    const wrong = await post('/auth/login', { email: user.email, password: 'WrongPass1!' });
    assert.deepEqual([wrong.status, wrong.body.error.code], [401, 'invalid_credentials']);
    const right = await post('/auth/login', { email: user.email, password: PASSWORD });
    assert.deepEqual([right.status, right.body.error.code], [403, 'member_inactive']);
  });

  it('tells a social-only account to use its provider, and never accepts an empty password', async () => {
    google = { sub: 'g-social', email: `social${stamp()}@fitsure.test`, email_verified: 'true', name: 'Soc', aud: 'google-client' };
    const made = await post('/auth/oauth/google', { idToken: 'x', acceptTerms: true });
    assert.equal(made.status, 200);
    assert.equal(made.body.isNewUser, true);
    assert.equal((await post('/auth/login', { email: google.email, password: 'anything-at-all' })).body.error.code, 'no_password_set');
    assert.equal((await post('/auth/login', { email: google.email, password: '' })).status, 400);
  });

  it('Google ID-token flow: verified email required, audience checked, terms needed for a new account', async () => {
    const email = `gid${stamp()}@fitsure.test`;
    google = { sub: 'g-10', email, email_verified: 'false', aud: 'google-client' };
    assert.equal((await post('/auth/oauth/google', { idToken: 'x', acceptTerms: true })).body.error.code, 'oauth_email_unverified');
    google = { sub: 'g-10', email, email_verified: 'true', aud: 'someone-elses-app' };
    assert.equal((await post('/auth/oauth/google', { idToken: 'x', acceptTerms: true })).body.error.code, 'oauth_error');
    google = { sub: 'g-10', email, email_verified: 'true', aud: 'google-client' };
    assert.equal((await post('/auth/oauth/google', { idToken: 'x' })).body.error.code, 'terms_required');
    google = null;
    assert.equal((await post('/auth/oauth/google', { idToken: 'x', acceptTerms: true })).status, 401);
    assert.equal((await post('/auth/oauth/google', {})).status, 400);
    google = { sub: 'g-10', email, email_verified: true, aud: 'google-client' };
    assert.equal((await post('/auth/oauth/google', { idToken: 'x', acceptTerms: true })).status, 200);
  });

  it('an unverified provider email can NOT take over an existing password account', async () => {
    const victim = await env.createUser();
    google = { sub: 'attacker-1', email: victim.email.toUpperCase(), email_verified: 'false', aud: 'google-client' };
    assert.equal((await post('/auth/oauth/google', { idToken: 'x', acceptTerms: true })).status, 401);
    const linked = await env.pool.query("SELECT 1 FROM members WHERE id = $1 AND oauth_accounts ? 'google'", [victim.id]);
    assert.equal(linked.rowCount, 0, 'no provider link was created');
  });

  it('Facebook token flow: new account needs terms, repeat login works, a missing email is refused', async () => {
    facebook = { id: 'fb-1', name: 'Fay', email: `fay${stamp()}@fitsure.test` };
    assert.equal((await post('/auth/oauth/facebook', { accessToken: 'x' })).body.error.code, 'terms_required');
    const first = await post('/auth/oauth/facebook', { accessToken: 'x', acceptTerms: true });
    assert.deepEqual([first.status, first.body.isNewUser], [200, true]);
    const again = await post('/auth/oauth/facebook', { accessToken: 'x' });
    assert.deepEqual([again.status, again.body.isNewUser], [200, false]);
    facebook = { id: 'fb-2', name: 'No Mail' };
    assert.equal((await post('/auth/oauth/facebook', { accessToken: 'x', acceptTerms: true })).body.error.code, 'oauth_no_email');
    facebook = null;
    assert.equal((await post('/auth/oauth/facebook', { accessToken: 'x', acceptTerms: true })).status, 401);
    assert.equal((await post('/auth/oauth/facebook', {})).status, 400);
  });

  it('the OAuth email is stored lower-case so it matches a later password login', async () => {
    const mixed = `MiXed${stamp()}@Fitsure.Test`;
    google = { sub: 'g-mixed', email: mixed, email_verified: 'true', aud: 'google-client' };
    const made = await post('/auth/oauth/google', { idToken: 'x', acceptTerms: true });
    assert.equal(made.body.member.email, mixed.toLowerCase());
  });

  it('resend-verification answers identically for unknown and real emails and mails only unverified ones', async () => {
    const user = await env.createUser();
    env.sent.length = 0;
    const unknown = await post('/auth/resend-verification', { email: 'nobody@example.com' });
    const real = await post('/auth/resend-verification', { email: user.email });
    assert.deepEqual([unknown.status, unknown.body], [real.status, real.body]);
    const mails = env.sent.filter((m) => m.template === 'VERIFY_EMAIL');
    assert.deepEqual(mails.map((m) => m.to), [user.email]);
  });

  it('verify-email and reset-password reject empty, wrong and over-long tokens', async () => {
    for (const body of [{}, { token: '' }, { token: 'nope' }, { token: 'a'.repeat(10_000) }]) {
      const verify = await post('/auth/verify-email', body);
      assert.ok(verify.status >= 400 && verify.status < 500, `verify ${JSON.stringify(body).slice(0, 30)} -> ${verify.status}`);
    }
    for (const resetToken of [undefined, '', 'nope', 'a'.repeat(10_000), createRefreshToken('x', 'test-secret-key-at-least-32-characters-long', 60, 0)]) {
      const reset = await post('/auth/reset-password', { resetToken, newPassword: PASSWORD });
      assert.ok(reset.status >= 400 && reset.status < 500, `reset -> ${reset.status}`);
    }
    const weak = await post('/auth/reset-password', { resetToken: 'x', newPassword: 'short' });
    assert.ok(weak.status >= 400 && weak.status < 500);
  });

  it('an expired refresh token is refused', async () => {
    const user = await env.createUser();
    const expired = createRefreshToken(user.id, 'test-secret-key-at-least-32-characters-long', -60, 0);
    assert.equal((await post('/auth/refresh', { refreshToken: expired })).body.error.code, 'refresh_expired');
  });

  it('a failing email provider does not break signup or forgot-password', async () => {
    env.mail.fail = true;
    try {
      const email = `mailfail${stamp()}@fitsure.test`;
      assert.equal((await post('/auth/signup', { email, password: PASSWORD, fullName: 'M F', acceptTerms: true })).status, 201);
      assert.equal((await post('/auth/forgot-password', { email })).status, 200);
    } finally { env.mail.fail = false; }
  });

  it('logout-all ends every session of the member', async () => {
    const user = await env.createUser();
    const second = await post('/auth/login', { email: user.email, password: PASSWORD });
    assert.equal((await post('/auth/logout-all', {}, user.token)).status, 200);
    assert.equal((await post('/auth/refresh', { refreshToken: second.body.refreshToken })).status, 401);
    assert.equal((await post('/auth/refresh', { refreshToken: user.refreshToken })).status, 401);
  });
});
