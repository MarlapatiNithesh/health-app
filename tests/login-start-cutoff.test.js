import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';

describe('Login/Signup Onwards Cutoff for Meals & Medicines', () => {
  let env;

  before(async () => {
    env = await createTestEnv({ timeZone: 'Asia/Kolkata', clock: '13:00' });
  });

  after(async () => {
    await env.close();
  });

  it('skips past breakfast & morning medicines when signing up and adding meds at lunch (13:00)', async () => {
    env.setNow(await env.instant(0, '13:00'));

    const p = await env.api('POST', '/auth/signup', null, {
      email: `lunch-signup-${Date.now()}@example.com`,
      password: 'Password123!',
      fullName: 'Lunch User',
      acceptTerms: true,
    });
    assert.equal(p.status, 201);
    const token = p.body.accessToken;

    const g = await env.createUser({ name: 'Lunch Guardian', primaryRole: 'guardian' });
    await env.api('POST', '/me/guardians', token, {
      name: 'Lunch Guardian',
      email: g.email,
      relationship: 'Sibling',
      alertChannels: ['email'],
    });

    // Save meal windows including an earlier breakfast (08:00-10:00) and current lunch (12:30-14:30)
    await env.api('PUT', '/me/alarms', token, {
      mealWindows: {
        breakfast: { start: '08:00', end: '10:00', reminderMinutesBefore: 15 },
        lunch: { start: '12:30', end: '14:30', reminderMinutesBefore: 15 },
        dinner: { start: '19:30', end: '21:30', reminderMinutesBefore: 15 },
      },
    });

    // Prescribe a twice-daily medicine (08:00 & 20:00) at 13:00 with startedOn = today
    const todayDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(env.now);
    const medRes = await env.api('POST', '/me/care/medications', token, {
      name: 'Metformin 500mg',
      dose: '500 mg',
      startedOn: todayDate,
      schedule: [{ time: '08:00', note: 'Before breakfast' }, { time: '20:00', note: 'Before dinner' }],
      supply: { remaining: 30, perDose: 1, unit: 'tablet' },
    });
    assert.equal(medRes.status, 201);

    // Run sweeps at 13:05 (5 mins after lunch signup)
    env.setNow(await env.instant(0, '13:05'));
    await env.app.locals.dailyChrono.sweep();
    await env.app.locals.doseEscalation.sweep();

    // Verify care plan only has the 20:00 dose today (08:00 morning dose must NOT appear or be overdue)
    const care = (await env.api('GET', '/me/care/plan', token)).body;
    assert.deepEqual(care.medication.items.map((d) => d.time), ['20:00']);

    // Verify Today attention items & notifications have zero breakfast or 08:00 medication overdue alerts
    const pNotifs = (await env.api('GET', '/notifications', token)).body.notifications;
    assert.ok(!pNotifs.some((n) => /breakfast|08:00|metformin/i.test(`${n.title} ${n.body}`)), 'no breakfast or 08:00 med reminder at 13:05');

    const gNotifs = (await env.api('GET', '/notifications', g.token)).body.notifications;
    assert.ok(!gNotifs.some((n) => /breakfast|08:00|metformin/i.test(`${n.title} ${n.body}`)), 'guardian receives zero pre-signup missed alerts');

    // Evening dose at 20:00 still triggers normally on time
    env.setNow(await env.instant(0, '20:05'));
    await env.app.locals.dailyChrono.sweep();
    await env.app.locals.doseEscalation.sweep();
    const afterDinner = (await env.api('GET', '/notifications', token)).body.notifications;
    assert.ok(afterDinner.some((n) => /Metformin 500mg/i.test(n.title)), 'evening 20:00 dose triggers normally');
  });

  it('skips pre-login morning meals & doses when an existing member logs in at lunch (13:00)', async () => {
    // Existing account created yesterday with 08:00 medicine and breakfast window
    env.setNow(await env.instant(-1, '07:00'));
    const email = `returning-${Date.now()}@example.com`;
    const password = 'Password123!';
    const signup = await env.api('POST', '/auth/signup', null, {
      email,
      password,
      fullName: 'Returning User',
      acceptTerms: true,
    });
    assert.equal(signup.status, 201);
    const signupToken = signup.body.accessToken;

    const g = await env.createUser({ name: 'Return Guardian', primaryRole: 'guardian' });
    await env.api('POST', '/me/guardians', signupToken, {
      name: 'Return Guardian',
      email: g.email,
      relationship: 'Spouse',
      alertChannels: ['email'],
    });
    await env.api('PUT', '/me/alarms', signupToken, {
      mealWindows: {
        breakfast: { start: '08:00', end: '10:00', reminderMinutesBefore: 15 },
        lunch: { start: '12:30', end: '14:30', reminderMinutesBefore: 15 },
      },
    });
    await env.api('POST', '/me/care/medications', signupToken, {
      name: 'Amlodipine',
      dose: '5 mg',
      schedule: [{ time: '08:00', note: 'Morning' }, { time: '20:00', note: 'Night' }],
      supply: { remaining: 20, perDose: 1, unit: 'tablet' },
    });

    // Today 13:00: member logs in at Lunch time
    env.setNow(await env.instant(0, '13:00'));
    const login = await env.api('POST', '/auth/login', null, { email, password });
    assert.equal(login.status, 200);
    const loginToken = login.body.accessToken;

    env.setNow(await env.instant(0, '13:05'));
    await env.app.locals.dailyChrono.sweep();
    await env.app.locals.doseEscalation.sweep();

    const pNotifs = (await env.api('GET', '/notifications', loginToken)).body.notifications;
    assert.ok(!pNotifs.some((n) => /breakfast|08:00/i.test(`${n.title} ${n.body}`)), 'pre-login breakfast/08:00 dose must not trigger reminders');

    const gNotifs = (await env.api('GET', '/notifications', g.token)).body.notifications;
    assert.ok(!gNotifs.some((n) => /breakfast|08:00/i.test(`${n.title} ${n.body}`)), 'guardian must not receive pre-login morning SOS');
  });
});
