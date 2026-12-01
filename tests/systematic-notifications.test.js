import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';

describe('Systematic Notifications (T-15m, Meals, Sleep) & 1-Hour Guardian Escalation', () => {
  let env;
  let user;
  let guardianEmail;

  before(async () => {
    env = await createTestEnv({ clock: '07:45' });
    user = await env.createUser({ name: 'Ramesh Sharma' });
    guardianEmail = `guardian_${Date.now()}@family.test`;

    // Grant data_access consent
    await env.api('POST', '/v1/me/consents', user.token, { type: 'data_access', granted: true });
    await env.pool.query(
      `INSERT INTO consents (member_id, consent_type, granted, granted_at)
       VALUES ($1, 'data_access', true, now())
       ON CONFLICT DO NOTHING`,
      [user.id],
    ).catch(() => {});

    // Enroll CloseOne Guardian with email channel
    const g = await env.api('POST', '/v1/me/guardians', user.token, {
      name: 'Priya Sharma',
      email: guardianEmail,
      relationship: 'Daughter',
      accessLevel: 'primary',
      alertChannels: ['email'],
    });
    assert.equal(g.status, 201);

    // Add a medication due at 08:00
    const med = await env.api('POST', '/v1/me/care/medications', user.token, {
      name: 'Metformin',
      dose: '500 mg',
      schedule: [{ time: '08:00', note: 'Before breakfast' }],
      supply: { remaining: 30, perDose: 1, unit: 'tablet' },
    });
    assert.equal(med.status, 201);

    // Save systematic alarm schedule (15m pre-reminder, 08:00 breakfast, 12:30 lunch, 21:30 fasting, 22:30 bedtime, 60m escalation)
    const al = await env.api('PUT', '/v1/me/alarms', user.token, {
      preReminderMinutes: 15,
      mealWindows: {
        breakfast: { start: '08:00', end: '09:30', reminderMinutesBefore: 15 },
        lunch: { start: '12:30', end: '14:00', reminderMinutesBefore: 15 },
        dinner: { start: '19:30', end: '21:00', reminderMinutesBefore: 15 },
      },
      sleepSchedule: {
        enabled: true,
        fastingStartsAt: '21:30',
        bedtime: '22:30',
        wakeTime: '07:00',
        quietHoursEnabled: true,
      },
      escalation: { enabled: true, afterMinutes: 60 },
      missedMealEscalation: { enabled: true, afterMinutes: 60 },
    });
    assert.equal(al.status, 200);
    assert.equal(al.body.alarms.preReminderMinutes, 15);
    assert.equal(al.body.alarms.sleepSchedule.bedtime, '22:30');
    assert.equal(al.body.alarms.missedMealEscalation.afterMinutes, 60);
  });

  after(async () => {
    await env.close();
  });

  const notifications = async () => {
    const res = await env.api('GET', '/v1/notifications', user.token);
    assert.equal(res.status, 200);
    return res.body.notifications;
  };

  it('1) triggers T-15m pre-reminders for both medicine and breakfast at 07:45', async () => {
    const stats = await env.app.locals.dailyChrono.sweep();
    assert.ok(stats.preReminders >= 2, 'should emit both med and breakfast pre-reminders');

    const list = await notifications();
    assert.ok(list.some((n) => n.category === 'medication_reminder' && /Upcoming in/i.test(n.title)), 'med pre-reminder present');
    assert.ok(list.some((n) => n.category === 'nutrition_reminder' && /Upcoming Breakfast/i.test(n.title)), 'breakfast pre-reminder present');
  });

  it('2) sends 1-hour guardian email for missed medicine EVEN IF patient snoozed 15m', async () => {
    // At 08:50, patient taps Not Taken / Snooze 15m (until 09:05)
    env.setNow(await env.instant(0, '08:50'));
    const plan = (await env.api('GET', '/v1/me/care/plan', user.token)).body;
    const doseId = plan.medication.items[0].id;
    const snooze = await env.api('POST', `/v1/me/care/doses/${doseId}/snooze`, user.token, { minutes: 15 });
    assert.equal(snooze.status, 200);

    // Move clock to 09:02 (62 minutes after 08:00 scheduled time, while still snoozed until 09:05!)
    env.setNow(await env.instant(0, '09:02'));
    const esc = await env.app.locals.doseEscalation.sweep();
    assert.ok(esc.caregiverAlerts >= 1, '1-hour guardian alert MUST fire even while snoozed');

    const doseMails = env.sent.filter((m) => m.to === guardianEmail && m.template === 'MISSED_DOSE_CAREGIVER');
    assert.equal(doseMails.length, 1);
    assert.equal(doseMails[0].params.MEDICATION_NAME, 'Metformin 500 mg');
    assert.equal(doseMails[0].params.MINUTES_OVERDUE, 62);

    // Mark dose taken -> clears all notifications for this dose from Bell
    const take = await env.api('POST', `/v1/me/care/doses/${doseId}/take`, user.token, {});
    assert.equal(take.status, 200);
    const afterList = await notifications();
    assert.ok(!afterList.some((n) => n.sourceType === 'care_task' && n.sourceRefId === doseId), 'taken dose notification cleared from bell');
  });

  it('3) sends 1-hour guardian email for missed Breakfast if not logged within 60 minutes', async () => {
    // Clock is 09:02 (62 minutes after 08:00 breakfast, and no meal logged)
    const mealMails = env.sent.filter((m) => m.to === guardianEmail && m.template === 'EMERGENCY_ALERT' && /Missed Meal: Breakfast/i.test(JSON.stringify(m.params)));
    assert.equal(mealMails.length, 1, 'Breakfast missed >60m triggers 1-hr guardian email');

    // Sweeping again is idempotent (no duplicate email)
    await env.app.locals.doseEscalation.sweep();
    const mealMailsAgain = env.sent.filter((m) => m.to === guardianEmail && m.template === 'EMERGENCY_ALERT' && /Missed Meal: Breakfast/i.test(JSON.stringify(m.params)));
    assert.equal(mealMailsAgain.length, 1);
  });

  it('4) logging or completing Lunch cancels reminders and prevents 1-hour guardian email', async () => {
    env.setNow(await env.instant(0, '12:15'));
    await env.app.locals.dailyChrono.sweep();

    let list = await notifications();
    const lunchNotif = list.find((n) => n.category === 'nutrition_reminder' && /Lunch/i.test(n.title));
    assert.ok(lunchNotif, 'Lunch T-15m reminder created');

    // User completes meal via voice / complete endpoint at 12:35
    env.setNow(await env.instant(0, '12:35'));
    const complete = await env.api('POST', `/v1/me/care/meals/${lunchNotif.sourceRefId}/complete`, user.token, {});
    assert.equal(complete.status, 200);
    assert.equal(complete.body.meal.status, 'done');

    // Notification disappears from Bell immediately
    list = await notifications();
    assert.ok(!list.some((n) => n.sourceRefId === lunchNotif.sourceRefId), 'completed meal notification removed from bell');

    // Advance past +1 hour (13:40): NO Missed Meal: Lunch email should be sent!
    env.setNow(await env.instant(0, '13:40'));
    await env.app.locals.doseEscalation.sweep();
    const lunchMails = env.sent.filter((m) => m.to === guardianEmail && /Missed Meal: Lunch/i.test(JSON.stringify(m.params)));
    assert.equal(lunchMails.length, 0);
  });

  it('5) dispatches Sleep & Fasting Guard notifications on schedule (21:30 & 22:30)', async () => {
    env.setNow(await env.instant(0, '21:31'));
    await env.app.locals.dailyChrono.sweep();

    env.setNow(await env.instant(0, '22:31'));
    await env.app.locals.dailyChrono.sweep();

    const list = await notifications();
    assert.ok(list.some((n) => n.category === 'sleep_guard' && /Fasting/i.test(n.title)), 'fasting start notification fired');
    assert.ok(list.some((n) => n.category === 'sleep_guard' && /Sleep/i.test(n.title)), 'bedtime wind-down notification fired');
  });
});
