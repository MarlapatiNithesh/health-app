import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { evaluatePrescription, STOCK_STATUS, COURSE_STATUS } from '../src/domain/medication.js';
import { isUnclearSpeechInput, buildClarificationPayload } from '../src/modules/chat/language.js';

describe('Prescription scheduling, stock logic, lifecycle notifications & voice parity', () => {
  let env;
  before(async () => { env = await createTestEnv(); });
  after(async () => { await env.close(); });

  it('schedules 5-day 3x/day prescription cleanly for 5 days and stops automatically after Day 5', async () => {
    const user = await env.createUser({ name: 'Rajesh Sharma' });
    // Anchor on Day 1 morning
    const day1 = await env.instant(0, '07:00');
    env.setNow(day1);

    const createRes = await env.api('POST', '/me/care/medications', user.token, {
      name: 'Paracetamol',
      dose: '500 mg',
      frequency: 'three times daily',
      durationDays: 5,
      startedAt: day1.toISOString(),
      schedule: [
        { time: '08:00', note: 'After breakfast' },
        { time: '14:00', note: 'After lunch' },
        { time: '20:00', note: 'After dinner' },
      ],
      supply: { remaining: 15, perDose: 1, unit: 'tablet' },
      prescribedQuantity: 15,
    });
    assert.equal(createRes.status, 201);
    const med = createRes.body.medication;
    assert.equal(med.durationDays, 5);
    assert.equal(med.prescription.totalPrescribedDoses, 15);
    assert.equal(med.prescription.courseStatus, COURSE_STATUS.ACTIVE);
    assert.equal(med.prescription.stockStatus, STOCK_STATUS.SUFFICIENT);

    // Day 1..5 materialize 15 doses; Day 6 yields 0 extra doses
    const tz = env.timeZone;
    const day6 = await env.instant(5, '09:00');
    await env.app.locals.doseEscalation.medicationRepo.ensureDoses(
      user.id,
      med.startedOn,
      new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(day6),
      tz,
    );
    const { rows: allDoses } = await env.pool.query(
      `SELECT for_date::text AS "forDate", status FROM care_tasks
        WHERE member_id = $1 AND kind = 'medication' AND metadata ->> 'medicationId' = $2
        ORDER BY due_at`,
      [user.id, med.id],
    );
    assert.equal(allDoses.length, 15, '5 days x 3 doses = 15 doses');

    // Scenario A on Day 4: 4 doses remain + 6 tablets left => ends tomorrow, NOT low stock
    const day4 = await env.instant(3, '09:00');
    env.setNow(day4);
    const planDay4 = (await env.api('GET', '/me/care/plan', user.token)).body;
    assert.equal(planDay4.refillAlerts.length, 0, 'Sufficient tablets for 5-day course must NEVER trigger low-stock alert');
    const notice = planDay4.courseNotices.find((n) => n.medicationId === med.id);
    assert.ok(notice);
    assert.equal(notice.type, 'course_ending_tomorrow');
    assert.equal(notice.continuationPrompt.options.length, 3);

    // DailyChrono emits course_ending_tomorrow notification once
    const memberRow = { id: user.id, timezone: tz, mealWindows: null, hydration: null, sleepSchedule: null, preReminderMinutes: 15 };
    await env.app.locals.dailyChrono.processMember(memberRow, day4);
    const { rows: endTomorrowNotifs } = await env.pool.query(
      `SELECT title, body, metadata FROM notifications
        WHERE member_id = $1 AND metadata ->> 'phase' = 'course_ending_tomorrow'`,
      [user.id],
    );
    assert.equal(endTomorrowNotifs.length, 1);
    assert.match(endTomorrowNotifs[0].title, /ends tomorrow/i);

    // Scenario C after Day 5 ends: course completes, reminders stop, never auto-extends
    const afterDay5 = await env.instant(5, '08:30');
    env.setNow(afterDay5);
    const escStats = await env.app.locals.doseEscalation.sweep();
    assert.equal(escStats.reminders, 0, 'Completed course must not emit overdue reminders');
    const planAfter = (await env.api('GET', '/me/care/plan', user.token)).body;
    assert.equal(planAfter.refillAlerts.length, 0, 'Completed course must not show as running low');
    assert.ok(planAfter.completedCourses.some((c) => c.id === med.id && c.prescription.courseStatus === 'COMPLETED'));
    const { rows: completedNotifs } = await env.pool.query(
      `SELECT title, body FROM notifications
        WHERE member_id = $1 AND metadata ->> 'phase' = 'course_completed'`,
      [user.id],
    );
    assert.equal(completedNotifs.length, 1);
    assert.match(completedNotifs[0].body, /complete/i);
  });

  it('Scenario B flags insufficient supply based on remaining prescribed doses and separates from Scenario A', async () => {
    const user = await env.createUser({ name: 'Priya Nair' });
    const day1 = await env.instant(0, '07:00');
    env.setNow(day1);

    // 5 days x 3/day = 15 needed, only 9 available (3 days)
    const createRes = await env.api('POST', '/me/care/medications', user.token, {
      name: 'Amoxicillin',
      dose: '500 mg',
      frequency: 'three times daily',
      durationDays: 5,
      startedAt: day1.toISOString(),
      schedule: [{ time: '08:00' }, { time: '14:00' }, { time: '20:00' }],
      supply: { remaining: 9, perDose: 1, unit: 'capsule' },
    });
    assert.equal(createRes.status, 201);
    const med = createRes.body.medication;
    assert.equal(med.prescription.stockStatus, STOCK_STATUS.INSUFFICIENT_FOR_COURSE);
    assert.equal(med.prescription.shortageQuantity, 6);

    const plan = (await env.api('GET', '/me/care/plan', user.token)).body;
    assert.equal(plan.refillAlerts.length, 1);
    assert.equal(plan.refillAlerts[0].alertType, 'insufficient_supply');
    assert.match(plan.refillAlerts[0].message, /may not be sufficient to complete your prescribed course/i);

    const gStatus = (await env.api('GET', '/me/guardians/status', user.token)).body;
    assert.ok(gStatus.breached.some((b) => b.key === 'low_medicine' && b.subject === 'Amoxicillin'));

    // Missing duration does not assume unlimited ongoing duration
    const unconf = (await env.api('POST', '/me/care/medications', user.token, {
      name: 'Vitamin D3',
      schedule: [{ time: '09:00' }],
    })).body.medication;
    assert.equal(unconf.prescription.needsDurationConfirmation, true);
    assert.equal(unconf.prescription.stockStatus, STOCK_STATUS.DURATION_UNCONFIRMED);
  });

  it('requires doctor confirmation before renewing an expired or ending prescription', async () => {
    const user = await env.createUser({ name: 'Anil Kumar' });
    const day1 = await env.instant(0, '07:00');
    env.setNow(day1);

    const med = (await env.api('POST', '/me/care/medications', user.token, {
      name: 'Azithromycin',
      dose: '500 mg',
      durationDays: 3,
      startedAt: day1.toISOString(),
      schedule: [{ time: '10:00' }],
      supply: { remaining: 3, perDose: 1, unit: 'tablet' },
    })).body.medication;

    const contRes = await env.api('POST', `/me/care/medications/${med.id}/continuation`, user.token, {
      decision: 'doctor_advised_continue',
    });
    assert.equal(contRes.status, 200);
    assert.equal(contRes.body.autoExtended, false);
    assert.equal(contRes.body.requiresNewPrescription, true);

    // Renewal without doctorConfirmed must be rejected
    const badRenew = await env.api('POST', `/me/care/medications/${med.id}/renew`, user.token, {
      doctorConfirmed: false,
      durationDays: 5,
    });
    assert.equal(badRenew.status, 422);

    // Confirmed renewal creates a new active prescription with history
    const okRenew = await env.api('POST', `/me/care/medications/${med.id}/renew`, user.token, {
      doctorConfirmed: true,
      durationDays: 5,
      prescribedQuantity: 5,
    });
    assert.equal(okRenew.status, 201);
    assert.equal(okRenew.body.previousMedicationId, med.id);
    assert.equal(okRenew.body.medication.durationDays, 5);
    assert.equal(okRenew.body.medication.prescription.renewalHistory.length, 1);
  });

  it('pure prescription evaluator separates Day 4 ending-soon with exact supply vs shortfall', () => {
    const now = new Date('2026-12-04T09:00:00Z');
    const endAt = new Date('2026-12-05T23:59:59Z');
    const row = {
      id: 'med-1',
      name: 'Paracetamol',
      dose: '500 mg',
      status: 'active',
      startAt: new Date('2026-12-01T00:00:00Z'),
      endAt,
      details: {
        schedule: [{ time: '08:00' }, { time: '14:00' }, { time: '20:00' }],
        supply: { remaining: 5, perDose: 1, unit: 'tablet' },
        prescription: { durationDays: 5, startedOn: '2026-12-01', endsOn: '2026-12-05', courseType: 'fixed', durationConfirmed: true },
      },
    };
    // 5 pending doses remain (2 today + 3 tomorrow) and 5 tablets left -> ending soon, NOT insufficient
    const sufficient = evaluatePrescription(row, { remainingScheduledDoses: 5, takenDosesCount: 10, timeZone: 'UTC', now });
    assert.equal(sufficient.stockStatus, STOCK_STATUS.COURSE_ENDING_SOON);
    assert.equal(sufficient.needsLowStockWarning, false);
    assert.equal(sufficient.endsTomorrow, true);

    // With 3 tablets left for 5 remaining doses -> insufficient!
    const shortRow = { ...row, details: { ...row.details, supply: { remaining: 3, perDose: 1, unit: 'tablet' } } };
    const insufficient = evaluatePrescription(shortRow, { remainingScheduledDoses: 5, takenDosesCount: 10, timeZone: 'UTC', now });
    assert.equal(insufficient.stockStatus, STOCK_STATUS.INSUFFICIENT_FOR_COURSE);
    assert.equal(insufficient.needsLowStockWarning, true);
    assert.equal(insufficient.shortageQuantity, 2);
  });

  it('gives equivalent responses, follow-ups, and unclear-speech clarification for both voice and text', async () => {
    const user = await env.createUser({ name: 'Meera Iyer' });

    assert.equal(isUnclearSpeechInput('uh'), true);
    assert.equal(isUnclearSpeechInput('...'), true);
    assert.equal(isUnclearSpeechInput('I ate 2 idlis for breakfast'), false);
    assert.equal(buildClarificationPayload('en').followUp.options.length, 4);

    // Unclear speech via Chat endpoint asks user to repeat with options
    const unclearRes = await env.api('POST', '/medibot/chat', user.token, {
      message: '...',
      voiceMode: true,
    });
    assert.equal(unclearRes.status, 200);
    assert.match(unclearRes.body.content, /repeat|didn't catch/i);
    assert.ok(unclearRes.body.interactiveQuestion?.options?.length >= 3);

    // Food / Nutrition voice interaction receives structured follow-up question + equivalent spokenReply
    const foodVoice = await env.api('POST', '/medibot/chat', user.token, {
      message: 'What healthy food should I eat for lunch today?',
      voiceMode: true,
    });
    const foodText = await env.api('POST', '/medibot/chat', user.token, {
      message: 'What healthy food should I eat for lunch today?',
      voiceMode: false,
    });
    assert.equal(foodVoice.status, 200);
    assert.equal(foodText.status, 200);
    assert.ok(foodVoice.body.spokenReply && foodVoice.body.spokenReply.length >= 20);
    assert.ok(foodVoice.body.interactiveQuestion?.options?.length >= 2, 'Food voice query returns interactive follow-up options');
    assert.ok(foodText.body.interactiveQuestion?.options?.length >= 2, 'Food text query returns interactive follow-up options');
  });
});
