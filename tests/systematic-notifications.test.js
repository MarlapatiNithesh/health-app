import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { detectLanguage, detectMultilingualSymptom, extractCleanReplyPayload, localizedEmergencyText, toSpokenReply } from '../src/modules/chat/language.js';
import { NotificationRepository } from '../src/modules/notification/notification.repository.js';
import { NotificationService } from '../src/modules/notification/notification.service.js';

describe('Systematic Notifications (T-15m, Meals, Sleep) & 1-Hour Guardian Escalation', () => {
  let env;
  let user;
  let guardianEmail;

  before(async () => {
    env = await createTestEnv({ clock: '07:45' });
    user = await env.createUser({ name: 'Ramesh Sharma' });
    guardianEmail = `guardian_${Date.now()}@family.test`;

    // Grant data_access consent
    await env.api('POST', '/me/consents', user.token, { type: 'data_access', granted: true });
    await env.pool.query(
      `INSERT INTO consents (member_id, consent_type, granted, granted_at)
       VALUES ($1, 'data_access', true, now())
       ON CONFLICT DO NOTHING`,
      [user.id],
    ).catch(() => {});

    // Enroll CloseOne Guardian with email channel
    const g = await env.api('POST', '/me/guardians', user.token, {
      name: 'Priya Sharma',
      email: guardianEmail,
      relationship: 'Daughter',
      accessLevel: 'primary',
      alertChannels: ['email'],
    });
    assert.equal(g.status, 201);

    // Add a medication due at 08:00
    const med = await env.api('POST', '/me/care/medications', user.token, {
      name: 'Metformin',
      dose: '500 mg',
      schedule: [{ time: '08:00', note: 'Before breakfast' }],
      supply: { remaining: 30, perDose: 1, unit: 'tablet' },
    });
    assert.equal(med.status, 201);

    // Save systematic alarm schedule (15m pre-reminder, 08:00 breakfast, 12:30 lunch, 21:30 fasting, 22:30 bedtime, 60m escalation)
    const al = await env.api('PUT', '/me/alarms', user.token, {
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
      escalation: { enabled: true, afterMinutes: 120 },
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
    const res = await env.api('GET', '/notifications', user.token);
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

  it('2) sends 2-hour guardian SOS email for missed medicine EVEN IF patient snoozed 15m, never before 2h', async () => {
    // At 08:50, patient taps Not Taken / Snooze 15m (until 09:05)
    env.setNow(await env.instant(0, '08:50'));
    const plan = (await env.api('GET', '/me/care/plan', user.token)).body;
    const doseId = plan.medication.items[0].id;
    const snooze = await env.api('POST', `/me/care/doses/${doseId}/snooze`, user.token, { minutes: 15 });
    assert.equal(snooze.status, 200);

    // At 09:02 (62m past 08:00): MUST NOT fire guardian SOS before 2-hour (120m) threshold!
    env.setNow(await env.instant(0, '09:02'));
    let esc = await env.app.locals.doseEscalation.sweep();
    assert.equal(env.sent.filter((m) => m.to === guardianEmail && m.template === 'MISSED_DOSE_CAREGIVER').length, 0, 'NO guardian SOS before 2 hours');

    // Move clock to 10:02 (122 minutes after 08:00 scheduled time -> 2-hour SOS triggers!)
    env.setNow(await env.instant(0, '10:02'));
    esc = await env.app.locals.doseEscalation.sweep();
    assert.ok(esc.caregiverAlerts >= 1, '2-hour guardian SOS MUST fire after 120m');

    const doseMails = env.sent.filter((m) => m.to === guardianEmail && m.template === 'MISSED_DOSE_CAREGIVER');
    assert.equal(doseMails.length, 1);
    assert.equal(doseMails[0].params.MEDICATION_NAME, 'Metformin 500 mg');
    assert.equal(doseMails[0].params.MINUTES_OVERDUE, 122);

    // Mark dose taken -> clears all notifications for this dose from Bell
    const take = await env.api('POST', `/me/care/doses/${doseId}/take`, user.token, {});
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
    const complete = await env.api('POST', `/me/care/meals/${lunchNotif.sourceRefId}/complete`, user.token, {});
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

  it('6) tracks retryable push failures without duplicating notifications and suppresses resolved doses', async () => {
    const repo = new NotificationRepository(env.pool);
    let failPush = true;
    const mockFcm = {
      messaging: () => ({
        send: async () => {
          if (failPush) {
            const err = new Error('Temporary FCM outage');
            err.code = 'UNAVAILABLE';
            throw err;
          }
          return 'fcm_msg_ok_1';
        },
      }),
    };
    const svc = new NotificationService({ notificationRepo: repo, fcmClient: mockFcm });

    // Register a device token for the user
    await repo.upsertDeviceToken(user.id, { platform: 'android', token: `tok_retry_${Date.now()}` });

    const idemKey = `retry_test_${Date.now()}`;
    const notif = await repo.createNotification({
      memberId: user.id,
      category: 'medication_reminder',
      priority: 'high',
      title: 'Retry Test Reminder',
      body: 'Take Metformin 500mg',
      idempotencyKey: idemKey,
      metadata: { medication: 'Metformin 500mg' },
    });
    assert.ok(notif?.id);

    // 1st transient push failure moves notification to 'deferred' cleanly without creating a second row
    await svc.sendById(notif.id);
    let row = await repo.getById(notif.id);
    assert.equal(row.status, 'deferred');
    assert.equal(Number(row.metadata?.retryCount), 1);

    // Next attempt succeeds once FCM recovers -> marked 'sent', still single DB row
    failPush = false;
    await svc.sendById(notif.id);
    row = await repo.getById(notif.id);
    assert.equal(row.status, 'sent');
    const { rows: countRows } = await env.pool.query(
      'SELECT count(*)::int AS n FROM notifications WHERE member_id = $1 AND idempotency_key = $2',
      [user.id, idemKey],
    );
    assert.equal(countRows[0].n, 1, 'safe retry never creates duplicate notifications');

    // Re-calling sendById on already 'sent' notification is an idempotent no-op
    await svc.sendById(notif.id);

    // Exhausting maxRetries transitions permanently to 'failed'
    const deadNotif = await repo.createNotification({
      memberId: user.id,
      category: 'medication_reminder',
      priority: 'high',
      title: 'Terminal Fail Test',
      body: 'Take Amlodipine',
      idempotencyKey: `terminal_${Date.now()}`,
    });
    for (let i = 1; i <= 3; i += 1) {
      const r = await repo.recordRetryableFailure(deadNotif.id, 'Transient error', { maxRetries: 3, baseDelayMs: 1000 });
      assert.equal(r.retried, true);
    }
    const terminal = await repo.recordRetryableFailure(deadNotif.id, 'Transient error', { maxRetries: 3, baseDelayMs: 1000 });
    assert.equal(terminal.retried, false);
    assert.equal(terminal.notification.status, 'failed');

    // Deferred notification for an already 'done' dose is suppressed instead of pushed
    const plan = (await env.api('GET', '/me/care/plan', user.token)).body;
    const anyDoneDose = plan.medication.items.find((d) => d.status === 'done');
    if (anyDoneDose) {
      const stale = await repo.createNotification({
        memberId: user.id,
        category: 'medication_reminder',
        priority: 'high',
        title: 'Stale Taken Dose',
        body: 'Should be suppressed',
        sourceType: 'care_task',
        sourceRefId: anyDoneDose.id,
        idempotencyKey: `stale_done_${Date.now()}`,
      });
      await svc.sendById(stale.id);
      assert.equal((await repo.getById(stale.id)).status, 'suppressed');
    }
  });

  it('7) supports multilingual MediBot voice assistant, language switching, nutrition/medication grounding, and localized SOS', async () => {
    // Auto-detection across English, Hindi (Devanagari & Hinglish), Telugu (script & Tenglish), Tamil, Kannada, Malayalam, Spanish
    assert.equal(detectLanguage('I have a headache since morning').code, 'en');
    assert.equal(detectLanguage('मुझे सुबह से सिरदर्द है').code, 'hi');
    assert.equal(detectLanguage('mujhe sar dard hai aur bukhar lag raha hai').code, 'hi');
    assert.equal(detectLanguage('నాకు ఉదయం నుండి తలనొప్పిగా ఉంది').code, 'te');
    assert.equal(detectLanguage('naku talanoppi undi em cheyali').code, 'te');
    assert.equal(detectLanguage('ennaku thalaivali irukku').code, 'ta');
    assert.equal(detectLanguage('nanage talenovu ide').code, 'kn');
    assert.equal(detectLanguage('enikku thalavedana undu').code, 'ml');
    assert.equal(detectLanguage('Tengo dolor de cabeza desde ayer').code, 'es');
    assert.equal(detectMultilingualSymptom('నాకు తలనొప్పిగా ఉంది'), 'headache');
    assert.equal(toSpokenReply('### Header\n- **Drink water** 😊'), 'Header. Drink water');
    assert.ok(/112/.test(localizedEmergencyText('chest pain', 'Urgent', 'te')));

    // Raw JSON envelopes & escaped newlines are always unwrapped cleanly
    const unwrappedPrefixed = extractCleanReplyPayload('Here is JSON:\n{"message":"Rest today.\\n- Drink water","followUp":{"field":"severity","question":"How severe?","options":["Mild","Severe"]},"isComplete":false}');
    assert.equal(unwrappedPrefixed.message, 'Rest today.\n- Drink water');
    assert.equal(unwrappedPrefixed.followUp?.question, 'How severe?');
    assert.equal(unwrappedPrefixed.isComplete, false);
    const unwrappedTruncated = extractCleanReplyPayload('{"message":"Take rest and stay hydrated.\\nAsk your doctor if it worsens.","followUp":null,"isComplete":tr');
    assert.equal(unwrappedTruncated.message, 'Take rest and stay hydrated.\nAsk your doctor if it worsens.');

    // Live MediBot endpoint multi-turn flow in Hindi -> short follow-up -> switch to Telugu -> red-flag emergency
    const t1 = await env.api('POST', '/medibot/chat', user.token, {
      message: 'मुझे सुबह से सिरदर्द है',
      voiceMode: true,
    });
    assert.equal(t1.status, 200);
    assert.equal(t1.body.languageCode, 'hi');
    assert.equal(t1.body.languageTag, 'hi-IN');
    assert.ok(t1.body.spokenReply && t1.body.spokenReply.length > 0);
    assert.ok(t1.body.interactiveQuestion?.question, 'asks follow-up question on Turn 1');
    const encounterId = t1.body.encounterId;

    // Neutral short answer ("6") retains previous Hindi language within the same encounter
    const t2 = await env.api('POST', '/medibot/chat', user.token, {
      encounterId,
      message: '6',
      voiceMode: true,
    });
    assert.equal(t2.status, 200);
    assert.equal(t2.body.languageCode, 'hi');
    assert.ok(t2.body.interactiveQuestion?.question, 'continues contextual multi-turn symptom inquiry');

    // Language switch mid-conversation to Telugu
    const t3 = await env.api('POST', '/medibot/chat', user.token, {
      encounterId,
      message: 'నాకు ఇప్పుడు కొంచెం జ్వరం కూడా ఉంది',
      voiceMode: true,
    });
    assert.equal(t3.status, 200);
    assert.equal(t3.body.languageCode, 'te');
    assert.equal(t3.body.languageTag, 'te-IN');

    // Telugu chest pain triggers emergency warning safely without needing LLM roundtrip
    const redFlag = await env.api('POST', '/medibot/chat', user.token, {
      message: 'నాకు తీవ్రమైన ఛాతీ నొప్పి ఉంది',
      voiceMode: true,
    });
    assert.equal(redFlag.status, 200);
    assert.equal(redFlag.body.languageCode, 'te');
    assert.equal(redFlag.body.emergency?.flag, true);
    assert.ok(/112/.test(redFlag.body.content));
  });

  it('8) produces identical follow-up questions & selectable options for text and voice ("I have fever") across languages', async () => {
    const typed = await env.api('POST', '/medibot/chat', user.token, {
      message: 'I have fever',
      voiceMode: false,
    });
    const spoken = await env.api('POST', '/medibot/chat', user.token, {
      message: 'I have fever',
      voiceMode: true,
    });

    assert.equal(typed.status, 200);
    assert.equal(spoken.status, 200);
    assert.equal(spoken.body.isComplete, false);
    assert.equal(typed.body.isComplete, false);
    assert.equal(spoken.body.interactiveQuestion?.field, typed.body.interactiveQuestion?.field);
    assert.equal(spoken.body.interactiveQuestion?.question, typed.body.interactiveQuestion?.question);
    assert.deepEqual(spoken.body.interactiveQuestion?.options, typed.body.interactiveQuestion?.options);
    assert.equal(spoken.body.interactiveQuestion?.options?.length, 4);

    // Follow-up spoken answer continues the same conversation seamlessly and produces next question + options
    const turn2 = await env.api('POST', '/medibot/chat', user.token, {
      encounterId: spoken.body.encounterId,
      message: 'Mild fever for one day',
      voiceMode: true,
    });
    assert.equal(turn2.status, 200);
    assert.equal(turn2.body.isComplete, false);
    assert.ok(turn2.body.interactiveQuestion?.question);
    assert.ok(Array.isArray(turn2.body.interactiveQuestion?.options) && turn2.body.interactiveQuestion.options.length >= 2);
    assert.notEqual(turn2.body.interactiveQuestion?.field, 'temperatureReading');

    // Text/option switch back on turn 3 preserves conversation memory
    const turn3 = await env.api('POST', '/medibot/chat', user.token, {
      encounterId: spoken.body.encounterId,
      message: turn2.body.interactiveQuestion.options[0],
      voiceMode: false,
    });
    assert.equal(turn3.status, 200);
    assert.equal(turn3.body.isComplete, false);
    assert.ok(turn3.body.interactiveQuestion?.question);

    // Multilingual fever start keeps selectable localized options across Hindi, Telugu, Tamil, Kannada, Malayalam
    for (const [sample, expectedLang] of [
      ['मुझे बुखार है', 'hi'],
      ['నాకు జ్వరం ఉంది', 'te'],
      ['எனக்கு காய்ச்சல் உள்ளது', 'ta'],
      ['nanage jvara ide', 'kn'],
      ['enikku pani undu', 'ml'],
    ]) {
      const res = await env.api('POST', '/medibot/chat', user.token, {
        message: sample,
        voiceMode: true,
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.languageCode, expectedLang);
      assert.equal(res.body.isComplete, false);
      assert.ok(res.body.interactiveQuestion?.question, `expected follow-up question for ${expectedLang}`);
      assert.ok(Array.isArray(res.body.interactiveQuestion?.options) && res.body.interactiveQuestion.options.length >= 2, `expected selectable options for ${expectedLang}`);
    }
  });

  it('9) enforces today-only & emergency notifications (ignores past-day samples/alerts, reconciles steps, persists actions)', async () => {
    const freshUser = await env.createUser({ name: 'Today Filter User' });
    await env.api('POST', '/me/consents', freshUser.token, { type: 'data_access', granted: true });
    const repo = new NotificationRepository(env.pool);
    const yesterday = await env.instant(-1, '14:00');
    const twoDaysAgo = await env.instant(-2, '10:00');
    const nowTime = await env.instant(0, '10:30');
    env.setNow(nowTime);

    // Seed a past-day non-emergency notification and a past-day emergency notification (>24h ago) -> both must be hidden
    await env.pool.query(
      `INSERT INTO notifications (member_id, category, priority, status, title, body, idempotency_key, created_at)
       VALUES
         ($1, 'circadian_goal', 'normal', 'sent', 'Old Morning Water', 'From yesterday', $2, $4),
         ($1, 'emergency_protocol', 'critical', 'sent', 'Old Expired Emergency', 'Two days ago', $3, $5)`,
      [freshUser.id, `old_water_${Date.now()}`, `old_emerg_${Date.now()}`, yesterday, twoDaysAgo],
    );

    // Seed an unread critical emergency within 24h (e.g., 2 hours ago, or today) -> must stay visible
    const emergRes = await env.app.locals.notificationService?.onHypoglycemiaAlert?.(freshUser.id, {
      glucose: 61,
      sampleKey: `today_hypo_${Date.now()}`,
    });
    assert.equal(emergRes?.decision, 'allowed');

    // Past-day health samples (steps=15000 & hr=155 from yesterday) must NOT create any notifications today
    const pastSync = await env.api('POST', '/me/phone-health/sync', freshUser.token, {
      samples: [
        { metric: 'steps', value: 15000, unit: 'count', recordedAt: yesterday.toISOString(), aggregation: 'daily_total' },
        { metric: 'heart_rate', value: 155, unit: 'bpm', recordedAt: yesterday.toISOString() },
      ],
    });
    assert.equal(pastSync.status, 200);
    await new Promise((r) => setTimeout(r, 150));

    let list = (await env.api('GET', '/notifications', freshUser.token)).body.notifications;
    assert.ok(!list.some((n) => n.title === 'Old Morning Water'), 'past-day normal notification hidden');
    assert.ok(!list.some((n) => n.title === 'Old Expired Emergency'), 'expired >24h emergency hidden');
    assert.ok(!list.some((n) => /Daily Step Goal Achieved/i.test(n.title)), 'yesterday 15000 steps must not trigger today goal');
    assert.ok(!list.some((n) => /155 bpm/i.test(n.title)), 'yesterday tachycardia must not trigger today emergency');
    assert.ok(list.some((n) => /Low Sugar Urgent Alert/i.test(n.title)), 'today active emergency alert is shown');

    // Today's 6,000 steps fires Halfway; hitting 10,500 today supersedes Halfway cleanly
    const syncHalf = await env.api('POST', '/me/phone-health/sync', freshUser.token, {
      samples: [
        { metric: 'steps', value: 6000, unit: 'count', recordedAt: nowTime.toISOString(), aggregation: 'daily_total' },
      ],
    });
    assert.equal(syncHalf.status, 200);
    await new Promise((r) => setTimeout(r, 150));
    list = (await env.api('GET', '/notifications', freshUser.token)).body.notifications;
    assert.ok(list.some((n) => /Halfway to your Step Goal/i.test(n.title)), 'today 6000 steps fires halfway alert');

    const syncFull = await env.api('POST', '/me/phone-health/sync', freshUser.token, {
      samples: [
        { metric: 'steps', value: 10500, unit: 'count', recordedAt: nowTime.toISOString(), aggregation: 'daily_total' },
      ],
    });
    assert.equal(syncFull.status, 200);
    await new Promise((r) => setTimeout(r, 150));
    list = (await env.api('GET', '/notifications', freshUser.token)).body.notifications;
    assert.ok(list.some((n) => /Daily Step Goal Achieved/i.test(n.title)), 'today 10500 steps fires goal achieved');
    assert.ok(!list.some((n) => /Halfway to your Step Goal/i.test(n.title)), 'superseded halfway alert removed when goal achieved');

    // Action execution persists hydration telemetry
    const morningNotif = list.find((n) => /Morning Metabolic Ignition/i.test(n.title));
    assert.ok(morningNotif?.id);
    const actRes = await env.api('POST', `/notifications/${morningNotif.id}/action`, freshUser.token, {
      actionLabel: 'LOG 300ML GLASS',
    });
    assert.equal(actRes.status, 200);
    const todayYmd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(nowTime);
    const waterTotal = await repo.getDayMetricTotal(freshUser.id, todayYmd, 'hydration');
    assert.ok(waterTotal >= 300, 'LOG 300ML GLASS persists 300ml hydration');
  });
});
