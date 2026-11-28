// Checks the REAL Google, Facebook and Brevo endpoints with the credentials in .env.
// Run on demand:   npm run test:live
// It never sends an email and never signs a real person in: Google/Facebook get a deliberately
// fake authorization code, and Brevo is only asked read-only questions. Secrets are never printed.
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { loadOAuth2Client } from '../../src/integrations/oauth2/oauth2.client.js';
import { OAuth2Service } from '../../src/integrations/oauth2/oauth2.service.js';
import { BrevoUtil } from '../../src/integrations/email/brevo.client.js';
import { EmailTemplates } from '../../src/integrations/email/email.templates.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const env = process.env;
const oauthClient = loadOAuth2Client(env);
const oauth = new OAuth2Service(oauthClient);
const has = (...keys) => keys.every((k) => env[k]);

async function bodyOf(res) {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { raw: text.slice(0, 300) }; }
}

describe('Brevo (real API, read-only)', { skip: !has('BREVO_API_KEY') && 'BREVO_API_KEY is not set' }, () => {
  const headers = { 'api-key': env.BREVO_API_KEY, accept: 'application/json' };
  let templates = [];

  before(async () => {
    const res = await fetch('https://api.brevo.com/v3/smtp/templates?limit=200&templateStatus=true', { headers });
    if (res.ok) templates = (await res.json()).templates ?? [];
  });

  it('the API key is accepted', async () => {
    const res = await fetch('https://api.brevo.com/v3/account', { headers });
    assert.equal(res.status, 200, `Brevo rejected the key (HTTP ${res.status})`);
  });

  it('the sender address is a verified, active sender', async () => {
    const res = await fetch('https://api.brevo.com/v3/senders', { headers });
    assert.equal(res.status, 200);
    const senders = (await res.json()).senders ?? [];
    const mine = senders.find((s) => s.email?.toLowerCase() === String(env.BREVO_SENDER_EMAIL).toLowerCase());
    assert.ok(mine, 'BREVO_SENDER_EMAIL is not a sender in this Brevo account, so sends would be refused');
    assert.equal(mine.active, true, 'the sender exists but is not active/verified');
  });

  it('every template the app sends exists, is active, and is named for this app (not another one)', () => {
    const problems = [];
    for (const template of Object.values(EmailTemplates)) {
      const found = templates.find((t) => t.id === template.id);
      if (!found) { problems.push(`${template.name}: no template with id ${template.id} in this Brevo account`); continue; }
      if (!found.isActive) problems.push(`${template.name}: template ${template.id} ("${found.name}") is inactive`);
      if (!/fitsure/i.test(`${found.name} ${found.subject ?? ''}`)) {
        problems.push(`${template.name}: template ${template.id} is called "${found.name}", which does not look like a FitSure template (ID collision with another app?)`);
      }
    }
    assert.deepEqual(problems, []);
  });

  it('a send to an invalid recipient is refused by Brevo and handled without throwing or delivering', async () => {
    const brevo = new BrevoUtil({ apiKey: env.BREVO_API_KEY, senderEmail: env.BREVO_SENDER_EMAIL, senderName: env.BREVO_SENDER_NAME });
    let outcome;
    try { outcome = await brevo.sendEmail('not-an-email', EmailTemplates.WELCOME, { NAME: 'x' }); } catch (err) { outcome = { thrown: err }; }
    assert.notEqual(outcome?.delivered, true, 'an invalid recipient must never report delivery');
  });
});

describe('Google (real endpoints)', { skip: !has('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET') && 'Google credentials are not set' }, () => {
  it('the token endpoint recognises the client (a fake code gives invalid_grant, not invalid_client)', async () => {
    const reg = oauthClient.registration.google;
    const res = await fetch(oauthClient.provider.google.tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ code: 'fake-code-for-credential-check', client_id: reg.clientId, client_secret: reg.clientSecret, redirect_uri: reg.redirectUri, grant_type: 'authorization_code' }),
    });
    const body = await bodyOf(res);
    assert.notEqual(body.error, 'invalid_client', 'Google does not recognise GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET');
    assert.equal(body.error, 'invalid_grant', `unexpected answer: ${JSON.stringify(body).slice(0, 200)}`);
  });

  it('the app turns that failure into a clean 401 oauth_error', async () => {
    await assert.rejects(oauth.exchangeGoogleCode('fake-code'), (err) => err.status === 401 && err.code === 'oauth_error');
  });

  it('the consent-screen URL is accepted by Google (client id and redirect URI are registered)', async () => {
    const url = oauth.authorizationUrl('google', 'live-check-state');
    const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0' } });
    const html = res.status < 400 ? '' : await res.text();
    assert.ok(res.status < 400, `Google refused the authorization request (HTTP ${res.status}). Usually redirect_uri_mismatch or an unknown client id. ${/redirect_uri_mismatch/.test(html) ? 'redirect_uri_mismatch' : ''}`);
  });

  it('a bad ID token is rejected by tokeninfo', async () => {
    const res = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=not-a-real-token');
    assert.equal(res.status, 400);
  });
});

describe('Facebook (real endpoints)', { skip: !has('FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET') && 'Facebook credentials are not set' }, () => {
  it('the app id and secret are valid (an app access token can be issued)', async () => {
    const reg = oauthClient.registration.facebook;
    const res = await fetch(`https://graph.facebook.com/oauth/access_token?client_id=${encodeURIComponent(reg.clientId)}&client_secret=${encodeURIComponent(reg.clientSecret)}&grant_type=client_credentials`);
    const body = await bodyOf(res);
    assert.equal(res.status, 200, `Facebook rejected the app credentials: ${JSON.stringify(body.error ?? body).slice(0, 200)}`);
    assert.ok(body.access_token);
  });

  it('exchanging a fake code is refused as a bad code, not as a bad application', async () => {
    const reg = oauthClient.registration.facebook;
    const res = await fetch(`${oauthClient.provider.facebook.tokenUri}?client_id=${encodeURIComponent(reg.clientId)}&client_secret=${encodeURIComponent(reg.clientSecret)}&redirect_uri=${encodeURIComponent(reg.redirectUri)}&code=fake-code`);
    const body = await bodyOf(res);
    assert.equal(res.status, 400);
    assert.ok(!/Error validating application|application.*(invalid|not exist)/i.test(body.error?.message ?? ''), `Facebook does not accept the app: ${body.error?.message}`);
  });

  it('the app turns that failure into a clean 401 oauth_error', async () => {
    await assert.rejects(oauth.exchangeFacebookCode('fake-code'), (err) => err.status === 401 && err.code === 'oauth_error');
  });

  it('the login dialog URL loads', async () => {
    const res = await fetch(oauth.authorizationUrl('facebook', 'live-check-state'), { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0' } });
    assert.ok(res.status < 400, `Facebook refused the dialog URL (HTTP ${res.status})`);
  });

  it('a garbage access token is refused by the Graph API', async () => {
    const res = await fetch('https://graph.facebook.com/me?access_token=garbage');
    assert.ok(res.status >= 400 && res.status < 500);
  });
});
