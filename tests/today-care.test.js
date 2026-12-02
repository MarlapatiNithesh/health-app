import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';
import { evaluatePlan } from '../src/domain/daily-plan.js';

const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const count = async (env, sql, params) => (await env.pool.query(sql, params)).rows[0].n;
const supplyOf = async (env, id) => Number((await env.pool.query("SELECT details #>> '{supply,remaining}' AS v FROM clinical_records WHERE id=$1", [id])).rows[0].v);
const dose = (plan, name, time) => plan.medication.items.find((d) => d.name === name && d.time === time);

describe('daily plan rules (pure)', () => {
  const now = new Date('2026-11-10T04:00:00Z'); // 09:30 Asia/Kolkata
  const plan = [
    { key: 'g', kind: 'metric_log', metric: 'blood_glucose', title: 'Fasting blood sugar', subtitle: 'Needed every morning', dueTime: '09:00' },
    { key: 'bp', kind: 'metric_log', metric: 'blood_pressure_systolic', title: 'Blood pressure', subtitle: 'Needed once a day', dueTime: '18:00', staleAfterHours: 24 },
    { key: 'walk', kind: 'activity', metric: 'active_minutes', title: '20 minute walk', target: 20, unit: 'min' },
  ];
  const read = (map) => new Map(Object.entries(map));
  const run = (readings) => evaluatePlan(plan, read(readings), { now, timeZone: 'Asia/Kolkata' });

  it('flags a morning log as missing once its time has passed, with the design wording', () => {
    const [g] = run({});
    assert.equal(g.status, 'missing');
    assert.equal(g.attention.title, 'Fasting blood sugar not logged');
  });

  it('says "No blood pressure for 36 hours" when the last reading is stale', () => {
    const last = new Date(now.getTime() - 36.5 * 3_600_000);
    const bp = run({ blood_pressure_systolic: { lastAt: last, todayCount: 0, todayTotal: 0 } })[1];
    assert.equal(bp.status, 'missing');
    assert.equal(bp.attention.title, 'No blood pressure for 36 hours');
  });

  it('is pending (not missing) before the due time and recent enough', () => {
    const last = new Date(now.getTime() - 10 * 3_600_000);
    assert.equal(run({ blood_pressure_systolic: { lastAt: last, todayCount: 0, todayTotal: 0 } })[1].status, 'pending');
  });

  it('is done when a reading exists today, and a walk reports progress then completes', () => {
    assert.equal(run({ blood_glucose: { lastAt: now, todayCount: 1, todayTotal: 98 } })[0].status, 'done');
    assert.deepEqual(run({ active_minutes: { lastAt: now, todayCount: 1, todayTotal: 12 } })[2].progress, { current: 12, target: 20, unit: 'min' });
    assert.equal(run({ active_minutes: { lastAt: now, todayCount: 1, todayTotal: 20 } })[2].status, 'done');
  });
});

describe('Today + Care plan (full flow)', () => {
  let env; let anna;
  before(async () => { env = await createTestEnv(); anna = await seedAnna(env); });
  after(async () => { await env.close(); });
  const get = (path) => anna.get(path);

  it('requires authentication and consent', async () => {
    assert.equal((await env.api('GET', '/me/today')).status, 401);
    const noConsent = await env.createUser({ consent: false });
    assert.equal((await env.api('GET', '/me/care/plan', noConsent.token)).body.error.code, 'consent_required');
    assert.equal((await env.api('GET', '/me/today', noConsent.token)).status, 200);
  });

  it('shows the three attention items from the design: two overdue doses and the missing glucose log', async () => {
    const r = await get('/me/today');
    assert.equal(r.status, 200);
    const today = r.body;
    assert.equal(today.carePlan.subtitle, 'Your essentials for living well with diabetes and high blood pressure.');
    assert.equal(today.needsAttention.count, 3);
    const titles = today.needsAttention.items.map((i) => i.title);
    assert.ok(titles.includes('Amlodipine 5 mg is due') && titles.includes('Metformin 500 mg is due') && titles.includes('Fasting blood sugar not logged'));
    const amlo = today.needsAttention.items.find((i) => i.title === 'Amlodipine 5 mg is due');
    assert.equal(amlo.subtitle, 'Scheduled 09:00 · 12 minutes ago');
    assert.equal(amlo.actionLabel, 'Take');
    assert.equal(amlo.action.type, 'take_dose');
    assert.deepEqual(today.needsAttention.items.find((i) => i.kind === 'metric_log').action, { type: 'log_reading', metric: 'blood_glucose' });
  });

  it('lists the whole checklist under Today\'s essentials (logs appear in both lists, as designed)', async () => {
    const e = (await get('/me/today')).body.essentials;
    assert.equal(e.total, 7);
    assert.equal(e.done, 0);
    const byTitle = Object.fromEntries(e.items.map((i) => [i.title, i]));
    assert.equal(byTitle['Fasting blood sugar'].statusLabel, 'Missing');
    assert.equal(byTitle['20 minute walk'].statusLabel, '0 of 20 min');
    assert.equal(byTitle['Metformin 500 mg'] !== undefined, true);
    assert.ok(e.items.some((i) => i.statusLabel === 'At 22:00'));
  });

  it('shows the refill card, the next real appointment, and the watch steps', async () => {
    const t = (await get('/me/today')).body;
    assert.equal(t.refill.daysLeft, 6);
    assert.equal(t.refill.summary, 'Atorvastatin 20 mg supply low');
    assert.equal(t.refill.actionLabel, 'Reorder 1-tap');
    assert.equal(t.appointment.provider, 'Dr. K. Weber');
    assert.equal(t.appointment.specialty, 'Endocrinology');
    assert.equal(t.appointment.time, '10:30');
    assert.equal(t.recentActivity.steps, 3120);
  });

  it('care plan: 4 doses with correct states, ordered by time', async () => {
    const plan = (await get('/me/care/plan')).body;
    assert.equal(plan.medication.total, 4);
    assert.equal(plan.medication.taken, 0);
    assert.equal(plan.medication.items.map((d) => d.time).join(), '08:00,09:00,20:00,22:00');
    assert.equal(dose(plan, 'Metformin 500 mg', '08:00').minutesOverdue, 72);
    assert.equal(dose(plan, 'Amlodipine 5 mg', '09:00').status, 'due');
    assert.equal(dose(plan, 'Metformin 500 mg', '20:00').status, 'upcoming');
    assert.equal(dose(plan, 'Amlodipine 5 mg', '09:00').note, 'For blood pressure');
  });

  it('care plan: refill alert with the visit weekday, and doses are never duplicated', async () => {
    const plan = (await get('/me/care/plan')).body;
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone: env.timeZone, weekday: 'long' }).format(new Date(anna.appt.startsAt));
    assert.equal(plan.refillAlert.title, 'Atorvastatin runs out in 6 days');
    assert.equal(plan.refillAlert.message, `Request a refill before ${weekday}'s visit.`);
    assert.equal(plan.refillAlerts.length, 1);
    assert.equal((await get('/me/care/plan')).body.medication.total, 4);
    assert.equal(await count(env, "SELECT count(*)::int n FROM care_tasks WHERE member_id=$1 AND kind='medication' AND for_date = $2::date", [anna.id, plan.date]), 4);
  });

  it('care plan: the "If a dose is missed" protocol is the escalation policy from the design', async () => {
    const p = (await get('/me/care/plan')).body.missedDoseProtocol;
    assert.equal(p.title, 'If a dose is missed');
    assert.deepEqual(p.rules, ['Remind again every 30 minutes for 2 hours', 'Tell Daniel (caregiver) if still missed after 120 minutes']);
    assert.equal(p.settings.caregiverContactId, anna.daniel.id);
  });

  it('care plan: appointments show a booked visit and an unbooked "due by" item', async () => {
    const a = (await get('/me/care/plan')).body.appointments.items;
    assert.equal(a.length, 2);
    assert.equal(a[0].displayTitle, 'Dr. K. Weber · Endocrinology');
    assert.equal(a[0].detail, '10:30 · Reminders: day before, 2 hours before');
    assert.equal(a[0].booked, true);
    assert.equal(a[1].title, 'Yearly eye screening');
    assert.equal(a[1].booked, false);
    assert.equal(a[1].month, 'DEC');
    assert.equal(a[1].day, null);
    assert.equal(a[1].detail, 'Due by December · not booked yet');
  });

  it('marks a dose taken at a given time, draws down supply, and is idempotent', async () => {
    const plan = (await get('/me/care/plan')).body;
    const met = dose(plan, 'Metformin 500 mg', '08:00');
    const r = await anna.post(`/me/care/doses/${met.id}/take`, { takenAt: (await env.instant(0, '08:04')).toISOString() });
    assert.equal(r.status, 200);
    assert.equal(r.body.dose.status, 'taken');
    assert.equal(r.body.dose.takenTime, '08:04');
    assert.deepEqual(r.body.medication, { taken: 1, total: 4 });
    assert.equal(await supplyOf(env, anna.metformin.id), 59);
    const again = await anna.post(`/me/care/doses/${met.id}/take`, {});
    assert.equal(again.body.transitioned, false);
    assert.equal(await supplyOf(env, anna.metformin.id), 59);
  });

  it('rejects impossible dose actions', async () => {
    const plan = (await get('/me/care/plan')).body;
    const amlo = dose(plan, 'Amlodipine 5 mg', '09:00');
    assert.equal((await anna.post(`/me/care/doses/${amlo.id}/take`, { takenAt: (await env.instant(0, '12:00')).toISOString() })).body.error.code, 'taken_in_future');
    assert.equal((await anna.post('/me/care/doses/not-a-uuid/take', {})).status, 422);
    assert.equal((await anna.post(`/me/care/doses/${UNKNOWN}/take`, {})).status, 404);
    assert.equal((await anna.post(`/me/care/doses/${amlo.id}/snooze`, { minutes: 0 })).status, 422);
    assert.equal((await anna.post(`/me/care/doses/${amlo.id}/snooze`, { minutes: 500 })).status, 422);
  });

  it('snoozes for 15 minutes by default, schedules a reminder, and removes the item from attention', async () => {
    const amlo = dose((await get('/me/care/plan')).body, 'Amlodipine 5 mg', '09:00');
    const r = await anna.post(`/me/care/doses/${amlo.id}/snooze`, {});
    assert.equal(r.body.dose.status, 'snoozed');
    assert.equal(new Date(r.body.dose.snoozedUntil).getTime(), env.now.getTime() + 15 * 60_000);
    assert.equal(await count(env, "SELECT count(*)::int n FROM notifications WHERE member_id=$1 AND category='medication_reminder' AND status='scheduled'", [anna.id]), 1);
    const t = (await get('/me/today')).body;
    assert.ok(!t.needsAttention.items.some((i) => i.medicationId === amlo.medicationId));
  });

  it('logging a reading from the Today "Log" button resolves the alert (cross-screen)', async () => {
    const r = await anna.post('/me/vitals/readings', { metric: 'blood_glucose', value: 98, context: 'fasting' });
    assert.equal(r.status, 201);
    const t = (await get('/me/today')).body;
    assert.ok(!t.needsAttention.items.some((i) => i.kind === 'metric_log'));
    assert.equal(t.essentials.items.find((i) => i.title === 'Fasting blood sugar').status, 'done');
    assert.equal(t.essentials.done, 2);
  });

  it('Today PATCH on a dose also draws down supply', async () => {
    const amlo = dose((await get('/me/care/plan')).body, 'Amlodipine 5 mg', '09:00');
    const before = await supplyOf(env, anna.amlodipine.id);
    const r = await env.api('PATCH', `/me/today/tasks/${amlo.id}`, anna.token, { status: 'done' });
    assert.equal(r.status, 200);
    assert.equal(await supplyOf(env, anna.amlodipine.id), before - 1);
  });

  it('skips an upcoming dose, but not a taken one', async () => {
    const plan = (await get('/me/care/plan')).body;
    const evening = dose(plan, 'Metformin 500 mg', '20:00');
    assert.equal((await anna.post(`/me/care/doses/${evening.id}/skip`)).body.dose.status, 'skipped');
    const taken = dose(plan, 'Metformin 500 mg', '08:00');
    assert.equal((await anna.post(`/me/care/doses/${taken.id}/skip`)).body.error.code, 'dose_not_pending');
    assert.equal((await anna.post(`/me/care/doses/${taken.id}/snooze`, {})).body.error.code, 'dose_not_pending');
  });

  it('refill: one tap covers several medications at once, a second tap is a no-op, restocking clears it', async () => {
    const r = await anna.post('/me/care/refills', { medicationIds: [anna.atorvastatin.id, anna.metformin.id] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.items.map((i) => i.alreadyRequested), [false, false]);
    assert.deepEqual((await anna.post('/me/care/refills', { medicationIds: [anna.atorvastatin.id] })).body.items.map((i) => i.alreadyRequested), [true]);
    const plan = (await get('/me/care/plan')).body;
    assert.equal(plan.refillAlert.requested, true);
    assert.equal(plan.refillAlert.message, 'Refill requested.');
    assert.equal((await get('/me/today')).body.refill.requested, true);
    const restock = await env.api('PATCH', `/me/care/medications/${anna.atorvastatin.id}`, anna.token, { supply: { remaining: 60 } });
    assert.equal(restock.body.medication.refillRequested, false);
    assert.equal((await get('/me/care/plan')).body.refillAlert, null);
  });

  it('refill validation and ownership', async () => {
    assert.equal((await anna.post('/me/care/refills', { medicationIds: [] })).status, 422);
    assert.equal((await anna.post('/me/care/refills', { medicationIds: ['x'] })).status, 422);
    assert.equal((await anna.post('/me/care/refills', { medicationIds: [UNKNOWN] })).status, 404);
    const stranger = await env.createUser();
    assert.equal((await env.api('POST', '/me/care/refills', stranger.token, { medicationIds: [anna.metformin.id] })).status, 404);
  });

  it('changing a schedule moves only pending doses', async () => {
    const r = await env.api('PATCH', `/me/care/medications/${anna.atorvastatin.id}`, anna.token, { schedule: [{ time: '21:00', note: 'After dinner' }] });
    assert.equal(r.status, 200);
    const plan = (await get('/me/care/plan')).body;
    assert.ok(dose(plan, 'Atorvastatin 20 mg', '21:00'));
    assert.ok(!dose(plan, 'Atorvastatin 20 mg', '22:00'));
    assert.equal(plan.medication.taken >= 1, true);
  });

  it('appointments: a past booking, unknown contact and a missing title are rejected', async () => {
    const past = (await env.instant(-1, '10:00')).toISOString();
    assert.equal((await anna.post('/me/care/appointments', { title: 'X', startsAt: past })).body.error.code, 'appointment_in_past');
    assert.equal((await anna.post('/me/care/appointments', { startsAt: (await env.instant(3, '10:00')).toISOString() })).status, 422);
    assert.equal((await anna.post('/me/care/appointments', { contactId: UNKNOWN, startsAt: (await env.instant(3, '10:00')).toISOString() })).status, 404);
    assert.equal((await anna.post('/me/care/appointments', { title: 'X' })).status, 422);
    assert.equal((await anna.post('/me/care/appointments', { title: 'X', startsAt: (await env.instant(3, '10:00')).toISOString(), dueBy: '2030-01-01' })).status, 422);
    assert.equal((await anna.post('/me/care/appointments', { title: 'X', dueBy: '2001-01-01' })).body.error.code, 'due_by_in_past');
  });

  it('appointments: reminders are scheduled, rescheduled, and suppressed on cancel', async () => {
    assert.equal(await count(env, "SELECT count(*)::int n FROM notifications WHERE member_id=$1 AND source_ref_id=$2 AND status='scheduled'", [anna.id, anna.appt.id]), 2);
    const moved = await env.api('PATCH', `/me/care/appointments/${anna.appt.id}`, anna.token, { startsAt: (await env.instant(2, '11:30')).toISOString() });
    assert.equal(moved.body.appointment.time, '11:30');
    assert.equal(await count(env, "SELECT count(*)::int n FROM notifications WHERE member_id=$1 AND source_ref_id=$2 AND status='suppressed'", [anna.id, anna.appt.id]), 2);
    assert.equal(await count(env, "SELECT count(*)::int n FROM notifications WHERE member_id=$1 AND source_ref_id=$2 AND status='scheduled'", [anna.id, anna.appt.id]), 2);
    assert.equal((await env.api('PATCH', `/me/care/appointments/${anna.appt.id}`, anna.token, {})).status, 422);
  });

  it('booking a "not booked yet" item turns it into a normal appointment with default reminders', async () => {
    const r = await env.api('PATCH', `/me/care/appointments/${anna.unbooked.id}`, anna.token, { startsAt: (await env.instant(20, '09:00')).toISOString() });
    assert.equal(r.status, 200);
    assert.equal(r.body.appointment.booked, true);
    assert.equal(r.body.appointment.time, '09:00');
    assert.equal(r.body.appointment.reminderSummary, 'Reminders: day before, 2 hours before');
    assert.equal((await env.api('PATCH', `/me/care/appointments/${anna.unbooked.id}`, anna.token, { dueBy: '2031-01-01' })).body.error.code, 'already_booked');
  });

  it('cancelling closes it, suppresses reminders, is safe to repeat, and a cancelled visit cannot be edited', async () => {
    const r = await env.api('DELETE', `/me/care/appointments/${anna.unbooked.id}`, anna.token);
    assert.equal(r.body.status, 'cancelled');
    assert.equal(await count(env, "SELECT count(*)::int n FROM notifications WHERE member_id=$1 AND source_ref_id=$2 AND status='scheduled'", [anna.id, anna.unbooked.id]), 0);
    const again = await env.api('DELETE', `/me/care/appointments/${anna.unbooked.id}`, anna.token);
    assert.deepEqual([again.status, again.body.status], [200, 'cancelled']);
    assert.equal((await env.api('PATCH', `/me/care/appointments/${anna.unbooked.id}`, anna.token, { title: 'x' })).status, 409);
    assert.equal((await get('/me/care/appointments?scope=past')).body.items.some((i) => i.status === 'cancelled'), true);
    assert.equal((await get('/me/care/appointments?scope=sideways')).status, 422);
  });

  it('another member cannot touch Anna\'s doses, appointments, medications or contacts', async () => {
    const ben = await env.createUser({ name: 'Ben Carter' });
    const plan = (await get('/me/care/plan')).body;
    const any = plan.medication.items[0];
    assert.equal((await env.api('POST', `/me/care/doses/${any.id}/take`, ben.token, {})).status, 404);
    assert.equal((await env.api('DELETE', `/me/care/appointments/${anna.appt.id}`, ben.token)).status, 404);
    assert.equal((await env.api('PATCH', `/me/care/medications/${anna.amlodipine.id}`, ben.token, { purpose: 'x' })).status, 404);
    assert.equal((await env.api('DELETE', `/me/care/contacts/${anna.weber.id}`, ben.token)).status, 404);
    assert.equal((await env.api('GET', '/me/care/plan', ben.token)).body.medication.total, 0);
  });
});

describe('care settings', () => {
  let env; let user;
  before(async () => { env = await createTestEnv(); user = await env.createUser(); });
  after(async () => { await env.close(); });
  const put = (body) => env.api('PUT', '/me/care/settings', user.token, body);

  it('returns sensible defaults', async () => {
    const s = (await env.api('GET', '/me/care/settings', user.token)).body.settings;
    assert.deepEqual(s.goals, { steps: 6000, sleepHours: 7, activeMinutes: 20 });
    assert.equal(s.emergencyNumber, '112');
    assert.equal(s.missedDose.repeatEveryMinutes, 30);
    assert.equal(s.missedDose.notifyCaregiverAfterMinutes, 120);
    assert.deepEqual(s.dailyPlan.map((i) => i.key), ['walk']);
  });

  it('merges nested goals instead of replacing them', async () => {
    const s = (await put({ goals: { steps: 8000 } })).body.settings;
    assert.deepEqual(s.goals, { steps: 8000, sleepHours: 7, activeMinutes: 20 });
  });

  it('validates every setting', async () => {
    assert.equal((await put({})).status, 422);
    assert.equal((await put({ nonsense: 1 })).status, 422);
    assert.equal((await put({ goals: { steps: 5 } })).status, 422);
    assert.equal((await put({ emergencyNumber: 'call me' })).status, 422);
    assert.equal((await put({ missedDose: { repeatEveryMinutes: 30, repeatForMinutes: 10 } })).status, 422);
    assert.equal((await put({ dailyPlan: [{ key: 'Bad Key', kind: 'metric_log', metric: 'weight', title: 'x' }] })).status, 422);
    assert.equal((await put({ missedDose: { caregiverContactId: UNKNOWN } })).status, 404);
  });

  it('a custom daily plan replaces the default and drives Today', async () => {
    await put({ dailyPlan: [{ key: 'weigh_in', kind: 'activity', metric: 'weight', title: 'Weigh-in' }] });
    let essentials = (await env.api('GET', '/me/today', user.token)).body.essentials;
    assert.deepEqual(essentials.items.map((i) => [i.title, i.status]), [['Weigh-in', 'pending']]);
    await env.api('POST', '/me/vitals/readings', user.token, { metric: 'weight', value: 62.5 });
    essentials = (await env.api('GET', '/me/today', user.token)).body.essentials;
    assert.deepEqual([essentials.done, essentials.total], [1, 1]);
  });

  it('is private to the member', async () => {
    const other = await env.createUser();
    assert.deepEqual((await env.api('GET', '/me/care/settings', other.token)).body.settings.dailyPlan.map((i) => i.key), ['walk']);
  });
});

describe('missed-dose escalation worker', () => {
  let env; let anna;
  before(async () => { env = await createTestEnv(); anna = await seedAnna(env, { appointments: false }); });
  after(async () => { await env.close(); });
  const sweep = () => env.app.locals.doseEscalation.sweep();
  const reminders = () => count(env, "SELECT count(*)::int n FROM notifications WHERE member_id=$1 AND category='medication_reminder'", [anna.id]);
  const caregiverMails = () => env.sent.filter((m) => m.template === 'MISSED_DOSE_CAREGIVER');

  it('fires at due time (0m), repeats every 30m up to max 3 reminders, and never alerts guardian before 2 hours (120m)', async () => {
    await anna.get('/me/care/plan');
    const stats = await sweep();
    assert.equal(stats.reminders, 2, 'at 09:12 both Amlodipine (12m, due slot 0) and Metformin (72m, slot 2) are inside 120m window');
    assert.equal(stats.caregiverAlerts, 0, 'under 120 minutes: NEVER alert guardian before 2-hour threshold');
    assert.equal(await reminders(), 2);
    assert.equal(caregiverMails().length, 0);
  });

  it('is idempotent: sweeping again changes nothing', async () => {
    const stats = await sweep();
    assert.deepEqual([stats.reminders, stats.caregiverAlerts], [0, 0]);
    assert.equal(await reminders(), 2);
    assert.equal(caregiverMails().length, 0);
  });

  it('sends max 3 30-min reminders and triggers guardian SOS escalation only after 2 hours (120m)', async () => {
    env.setNow(await env.instant(0, '09:35'));
    let stats = await sweep();
    // Amlodipine 35m (Reminder 1/3), Metformin 95m (Reminder 3/3)
    assert.equal(stats.reminders, 2);
    assert.equal(stats.caregiverAlerts, 0, 'under 120 minutes: no guardian SOS email yet');

    // At 10:05: Metformin is 125m overdue (>= 2 hours -> Guardian SOS!), Amlodipine is 65m (Reminder 2/3)
    env.setNow(await env.instant(0, '10:05'));
    stats = await sweep();
    assert.equal(stats.caregiverAlerts, 1, 'Metformin hit 120m+ 2-hour SOS threshold');
    assert.equal(caregiverMails().length, 1);
    assert.equal(caregiverMails()[0].params.MEDICATION_NAME, 'Metformin 500 mg');
    assert.equal(caregiverMails()[0].params.SCHEDULED_TIME, '08:00');
    assert.equal(caregiverMails()[0].params.MINUTES_OVERDUE, 125);
    assert.ok(stats.reminders >= 1, 'Amlodipine reminder 2/3 emitted');

    // At 10:35: Amlodipine is 95m (Reminder 3/3 = max 3rd reminder). Metformin does NOT duplicate SOS.
    env.setNow(await env.instant(0, '10:35'));
    stats = await sweep();
    assert.equal(caregiverMails().length, 1, 'no duplicate SOS for Metformin');

    // At 10:55: Amlodipine is 115m overdue -> still slot 3 (already sent 3/3 max reminders!) -> 0 extra reminders
    env.setNow(await env.instant(0, '10:55'));
    stats = await sweep();
    assert.equal(stats.reminders, 0, 'max 3 follow-up reminders enforced per dose');
    assert.equal(stats.caregiverAlerts, 0, 'still under 120m for Amlodipine');
  });

  it('stops everything once the dose is taken, and silences reminders not yet delivered', async () => {
    const plan = (await anna.get('/me/care/plan')).body;
    const amlo = dose(plan, 'Amlodipine 5 mg', '09:00');
    await anna.post(`/me/care/doses/${amlo.id}/take`, {});
    assert.ok(await count(env, "SELECT count(*)::int n FROM notifications WHERE source_ref_id=$1 AND status='suppressed'", [amlo.id]) >= 3, 'all pending/undelivered reminders cancelled when taken');
    env.setNow(await env.instant(0, '11:15'));
    const stats = await sweep();
    assert.equal(stats.caregiverAlerts, 0, 'taken dose never triggers 2-hour SOS');
  });

  it('respects a snooze, and a disabled protocol', async () => {
    const plan = (await anna.get('/me/care/plan')).body;
    const met = dose(plan, 'Metformin 500 mg', '08:00');
    env.setNow(await env.instant(0, '10:00'));
    await anna.post(`/me/care/doses/${met.id}/snooze`, { minutes: 30 });
    assert.deepEqual([(await sweep()).reminders, (await sweep()).caregiverAlerts], [0, 0]);
    await env.api('PUT', '/me/care/settings', anna.token, { missedDose: { enabled: false } });
    env.setNow(await env.instant(0, '11:00'));
    const stats = await sweep();
    assert.equal(stats.scanned, 0, 'members who turned the protocol off are not even scanned');
  });

  it('retries a failed caregiver email on the next sweep instead of dropping it', async () => {
    await env.api('PUT', '/me/care/settings', anna.token, { missedDose: { enabled: true } });
    env.setNow(await env.instant(0, '22:05'));
    await anna.get('/me/care/plan');
    const before = caregiverMails().length;
    env.mail.fail = true;
    const failed = await sweep();
    assert.ok(failed.failures >= 1);
    assert.equal(caregiverMails().length, before);
    env.mail.fail = false;
    const retried = await sweep();
    assert.ok(retried.caregiverAlerts >= 1);
    assert.ok(caregiverMails().length > before);
  });

  it('syncs in-app guardian invite, low-stock refill notifications, /me/guardians/watching, and refill confirmation', async () => {
    env.setNow(new Date(Date.now() + 5000));
    const patient = await env.createUser({ name: 'Nithesh Patient' });
    const guardian = await env.createUser({ name: 'Marlapati Guardian' });
    const medRes = await env.api('POST', '/me/care/medications', patient.token, {
      name: 'Pantocid 40mg',
      dose: '40 mg',
      schedule: [{ time: '08:00', note: 'Before food' }],
      supply: { remaining: 4, perDose: 1, unit: 'tablet' },
    });
    assert.equal(medRes.status, 201);
    const enrol = await env.api('POST', '/me/guardians', patient.token, {
      name: 'Marlapati',
      email: guardian.email,
      relationship: 'friend',
      alertChannels: ['email'],
    });
    assert.equal(enrol.status, 201);
    assert.equal(enrol.body.invite.hasAccount, true);

    const gWatch = await env.api('GET', '/me/guardians/watching', guardian.token);
    assert.equal(gWatch.status, 200);
    assert.equal(gWatch.body.patients.length, 1);
    assert.equal(gWatch.body.patients[0].patientName, 'Nithesh Patient');
    assert.ok(gWatch.body.patients[0].lowMedicines.some((m) => m.name === 'Pantocid 40mg'));

    const gNotifs = (await env.api('GET', '/notifications', guardian.token)).body.notifications;
    assert.ok(gNotifs.some((n) => /Added as Guardian/i.test(n.title)), 'guardian gets invite notification');
    assert.ok(gNotifs.some((n) => /Refill Needed/i.test(n.title)), 'guardian gets refill notification');

    const startRefill = await env.api('POST', `/me/guardians/watching/${patient.id}/refill`, guardian.token, { urgency: 'critical' });
    assert.equal(startRefill.status, 201);
    assert.ok(startRefill.body.token);

    const confirm = await env.api('POST', `/shared/guardian/refill/${startRefill.body.token}/confirm`, null, {
      orderedByName: 'Marlapati Guardian',
      orderedChannel: 'jan_aushadhi',
      deliveryEta: 'Tomorrow',
    });
    assert.equal(confirm.status, 200);

    const pNotifs = (await env.api('GET', '/notifications', patient.token)).body.notifications;
    assert.ok(pNotifs.some((n) => /Refill Ordered/i.test(n.title)), 'patient gets confirmation notification');
  });
});
