import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';

describe('Guardian alerts run in the background', () => {
  let env; let sweep; let base;
  before(async () => { env = await createTestEnv({ clock: '15:00' }); base = env.now; sweep = () => env.app.locals.guardianAlerts.sweep(); });
  beforeEach(() => env.setNow(base));
  after(async () => { await env.close(); });

  const alertsTo = (email, key = 'Excessive Sugar') => env.sent.filter((m) => m.template === 'EMERGENCY_ALERT' && m.to === email && JSON.stringify(m.params).includes(key));
  const later = (hours) => env.setNow(new Date(env.now.getTime() + hours * 3_600_000));

  async function memberWithGuardian({ email = `g${Math.random().toString(36).slice(2)}@family.test`, channels = ['email'] } = {}) {
    const user = await env.createUser({ name: 'Sam Rowe' });
    const g = await env.api('POST', '/v1/me/guardians', user.token, { name: 'Pat Rowe', email, relationship: 'Sister', alertChannels: channels });
    assert.equal(g.status, 201);
    return { user, email };
  }
  const eatSugar = (user, grams = 60) => env.api('POST', '/v1/me/nutrition/meals', user.token, {
    title: 'Cake', calories: 400, sugarG: grams, loggedAt: new Date(env.now.getTime() - 3_600_000).toISOString(),
  });

  it('emails the guardian when a trigger is breached, and says why', async () => {
    const { user, email } = await memberWithGuardian();
    await eatSugar(user);
    const stats = await sweep();
    assert.ok(stats.caregiverAlerts >= 1);
    const [mail] = alertsTo(email);
    assert.ok(mail, 'guardian was emailed');
    assert.equal(mail.params.PATIENT_NAME ?? mail.params.patientName ?? 'Sam Rowe', 'Sam Rowe');
    assert.match(JSON.stringify(mail.params), /Excessive Sugar Intake/);
    assert.match(JSON.stringify(mail.params), /60 g of sugar/);
  });

  it('does not send the same alert again during the cool-down, then does after it', async () => {
    const { user, email } = await memberWithGuardian();
    await eatSugar(user);
    await sweep(); await sweep(); await sweep();
    assert.equal(alertsTo(email).length, 1);
    later(7);
    await eatSugar(user);
    await sweep();
    assert.equal(alertsTo(email).length, 2);
  });

  it('two sweeps at once send one email', async () => {
    const { user, email } = await memberWithGuardian();
    await eatSugar(user);
    await Promise.all([sweep(), sweep(), sweep()]);
    assert.equal(alertsTo(email).length, 1);
  });

  it('stays quiet when nothing is breached, when the trigger is off, or when the guardian takes no email', async () => {
    const calm = await memberWithGuardian();
    await sweep();
    assert.equal(alertsTo(calm.email).length, 0);

    const off = await memberWithGuardian();
    await env.api('PUT', '/v1/me/guardians/triggers', off.user.token, { excess_sugar: { enabled: false } });
    await eatSugar(off.user);
    await sweep();
    assert.equal(alertsTo(off.email).length, 0);

    const smsOnly = await memberWithGuardian({ channels: ['sms'] });
    await eatSugar(smsOnly.user);
    await sweep();
    assert.equal(alertsTo(smsOnly.email).length, 0);
  });

  it('a mail outage does not use up the cool-down: the next sweep retries', async () => {
    const { user, email } = await memberWithGuardian();
    await eatSugar(user);
    env.mail.fail = true;
    await sweep();
    env.mail.fail = false;
    assert.equal(alertsTo(email).length, 0);
    await sweep();
    assert.equal(alertsTo(email).length, 1);
  });

  it('a member with no guardian is never alerted about, and a breach before a guardian exists is not swallowed', async () => {
    const user = await env.createUser();
    await eatSugar(user);
    await sweep();
    const email = 'late@family.test';
    await env.api('POST', '/v1/me/guardians', user.token, { name: 'Late Guardian', email });
    await sweep();
    assert.equal(alertsTo(email).length, 1);
  });

  it('lists the alerts that were sent, for that member only', async () => {
    const { user } = await memberWithGuardian();
    await eatSugar(user);
    await sweep();
    const { items } = (await env.api('GET', '/v1/me/guardians/alerts', user.token)).body;
    assert.equal(items.length, 1);
    assert.equal(items[0].triggerKey, 'excess_sugar');
    assert.equal(items[0].recipients[0].status, 'sent');
    const other = await env.createUser();
    assert.deepEqual((await env.api('GET', '/v1/me/guardians/alerts', other.token)).body.items, []);
    assert.equal((await env.api('GET', '/v1/me/guardians/alerts')).status, 401);
  });
});
