import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';
import { parseNutritionLabel } from '../src/domain/nutrition.js';

const LABEL = 'Nutrition Facts Serving size 1 cup Calories 210 Total Fat 7 g Sodium 480 mg Total Carbohydrate 31 g Dietary Fiber 4 g Total Sugars 9 g Protein 8 g';
const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
let product = { product_name: 'Peanut Bar', brands: 'Acme', ingredients_text: 'peanuts, sugar', allergens_tags: ['en:peanuts'], nutriments: { 'energy-kcal_100g': 480, proteins_100g: 20, carbohydrates_100g: 40, fat_100g: 25, sugars_100g: 18, sodium_100g: 0.4 } };

describe('Nutrition, water, setup, alarms and guardians', () => {
  let env; let anna;
  before(async () => {
    env = await createTestEnv({
      clock: '15:00',
      appOptions: {
        recognizeText: async (buffer) => { if (buffer.length < 10) throw new Error('bad'); return LABEL; },
        lookupProduct: async (code) => (code === '5000000000017' ? product : null),
      },
    });
    anna = await seedAnna(env, { appointments: false });
  });
  after(async () => { await env.close(); });
  const put = (p, b) => env.api('PUT', p, anna.token, b);
  const patch = (p, b) => env.api('PATCH', p, anna.token, b);
  const del = (p) => env.api('DELETE', p, anna.token);
  const at = async (hhmm) => (await env.instant(0, hhmm)).toISOString();

  it('requires authentication on every new route', async () => {
    for (const path of ['/v1/me/nutrition', '/v1/me/nutrition/stats', '/v1/me/setup/baseline', '/v1/me/setup/onboarding', '/v1/me/alarms', '/v1/me/guardians']) {
      assert.equal((await env.api('GET', path)).status, 401, path);
    }
  });

  describe('label parsing', () => {
    it('reads the values that are printed and leaves the rest null', () => {
      const parsed = parseNutritionLabel(LABEL);
      assert.deepEqual([parsed.calories, parsed.proteinG, parsed.carbsG, parsed.fatG, parsed.fiberG, parsed.sugarG, parsed.sodiumMg], [210, 8, 31, 7, 4, 9, 480]);
      const partial = parseNutritionLabel('Protein 12 g');
      assert.equal(partial.calories, null);
      assert.equal(partial.complete, false);
    });
  });

  describe('nutrition day', () => {
    it('an empty day is valid and has no invented numbers', async () => {
      const { body } = await anna.get('/v1/me/nutrition');
      assert.equal(body.energy.consumedKcal, 0);
      assert.equal(body.energy.targetKcal, null);
      assert.equal(body.energy.remainingKcal, null);
      assert.equal(body.glycemic, null);
      assert.equal(body.mealCount, 0);
      assert.equal(body.sections.length, 4);
    });

    it('logs meals, totals macros and calories, and picks the meal type from the time', async () => {
      await put('/v1/me/setup/baseline', { bpTarget: 'normal', glucoseBenchmark: 'pre_diabetic', calorieTarget: 2100, macroTargets: { carbsG: 145, proteinG: 92, fatG: 44, fiberG: 28 }, allergies: ['peanut'], dietaryFrameworks: ['Low Glycemic (GI)'] });
      const a = await anna.post('/v1/me/nutrition/meals', { title: 'Breakfast Bowl', loggedAt: await at('08:10'), calories: 480, proteinG: 20, carbsG: 60, fatG: 14, fiberG: 9, sugarG: 6, glycemicIndex: 24, items: [{ name: 'Oats', grams: 60 }] });
      assert.equal(a.status, 201);
      assert.equal(a.body.meal.mealType, 'breakfast');
      const b = await anna.post('/v1/me/nutrition/meals', { title: 'Salmon & Quinoa', loggedAt: await at('13:00'), calories: 590, proteinG: 40, carbsG: 45, fatG: 22, glycemicIndex: 32 });
      assert.equal(b.body.meal.mealType, 'lunch');
      const { body } = await anna.get('/v1/me/nutrition');
      assert.equal(body.energy.consumedKcal, 1070);
      assert.equal(body.energy.remainingKcal, 1030);
      assert.equal(body.energy.percent, 51);
      assert.equal(body.macros.protein.grams, 60);
      assert.equal(body.macros.protein.targetGrams, 92);
      assert.equal(body.glycemic.label, 'Low');
      assert.equal(body.sections.find((s) => s.mealType === 'breakfast').meals.length, 1);
    });

    it('warns when a logged meal mentions an excluded ingredient', async () => {
      const { body } = await anna.post('/v1/me/nutrition/meals', { title: 'Peanut butter toast', loggedAt: await at('14:00'), calories: 300 });
      assert.equal(body.warnings[0].allergen, 'peanut');
    });

    it('edits and deletes only the owner’s meal', async () => {
      const meal = (await anna.post('/v1/me/nutrition/meals', { title: 'Snack', loggedAt: await at('11:30'), calories: 100 })).body.meal;
      assert.equal((await patch(`/v1/me/nutrition/meals/${meal.id}`, { calories: 150 })).body.meal.calories, 150);
      const other = await env.createUser();
      assert.equal((await env.api('PATCH', `/v1/me/nutrition/meals/${meal.id}`, other.token, { calories: 1 })).status, 404);
      assert.equal((await env.api('DELETE', `/v1/me/nutrition/meals/${meal.id}`, other.token)).status, 404);
      assert.equal((await del(`/v1/me/nutrition/meals/${meal.id}`)).status, 200);
      assert.equal((await del(`/v1/me/nutrition/meals/${meal.id}`)).status, 404);
      assert.equal((await patch(`/v1/me/nutrition/meals/${UNKNOWN}`, { calories: 1 })).status, 404);
    });

    it('rejects bad input', async () => {
      for (const body of [{}, { title: 'x', calories: -1 }, { title: 'x', calories: 20000 }, { title: '', calories: 1 }, { title: 'x', calories: 1, mealType: 'brunch' }, { title: 'x', calories: 1, extra: true }]) {
        assert.equal((await anna.post('/v1/me/nutrition/meals', body)).status, 422, JSON.stringify(body));
      }
      assert.equal((await anna.post('/v1/me/nutrition/meals', { title: 'future', calories: 1, loggedAt: new Date(env.now.getTime() + 3_600_000).toISOString() })).status, 422);
      assert.equal((await anna.get('/v1/me/nutrition?date=2026-02-30')).status, 422);
      assert.equal((await patch(`/v1/me/nutrition/meals/not-a-uuid`, { calories: 1 })).status, 422);
      assert.equal((await patch(`/v1/me/nutrition/meals/${UNKNOWN}`, {})).status, 422);
    });

    it('isolates members', async () => {
      const other = await env.createUser();
      const { body } = await env.api('GET', '/v1/me/nutrition', other.token);
      assert.equal(body.mealCount, 0);
    });
  });

  describe('water', () => {
    it('adds glasses and ml, and Today reads the same total', async () => {
      assert.equal((await anna.post('/v1/me/nutrition/water', { glasses: 2, recordedAt: await at('09:00') })).status, 201);
      const r = await anna.post('/v1/me/nutrition/water', { ml: 500, recordedAt: await at('10:00') });
      assert.equal(r.body.water.glasses, 4);
      assert.equal(r.body.water.ml, 1000);
      assert.equal((await anna.get('/v1/me/today')).body.recentActivity.water, 4);
    });

    it('rejects ambiguous or silly amounts', async () => {
      for (const body of [{}, { glasses: 1, ml: 250 }, { ml: 10 }, { glasses: 100 }, { ml: 250.5 }]) {
        assert.equal((await anna.post('/v1/me/nutrition/water', body)).status, 422, JSON.stringify(body));
      }
    });
  });

  describe('scanning', () => {
    const upload = async (token, buffer, name = 'label.png') => {
      const form = new FormData();
      form.append('image', new Blob([buffer], { type: 'image/png' }), name);
      const res = await fetch(`${env.base}/v1/me/nutrition/scan/label`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
      return { status: res.status, body: await res.json() };
    };

    it('a label photo returns values to review and flags excluded ingredients', async () => {
      const { status, body } = await upload(anna.token, PNG);
      assert.equal(status, 200);
      assert.equal(body.status, 'needs_review');
      assert.equal(body.nutrition.calories, 210);
    });

    it('rejects a missing file, a non-image and an unreadable photo', async () => {
      const none = await fetch(`${env.base}/v1/me/nutrition/scan/label`, { method: 'POST', headers: { Authorization: `Bearer ${anna.token}` }, body: new FormData() });
      assert.equal(none.status, 400);
      assert.equal((await upload(anna.token, Buffer.from('not an image at all'))).status, 415);
      assert.equal((await upload(anna.token, Buffer.concat([PNG.subarray(0, 8), Buffer.alloc(0)]).subarray(0, 8))).status, 422);
    });

    it('a barcode returns the product and flags the peanut exclusion', async () => {
      const { status, body } = await anna.post('/v1/me/nutrition/scan/barcode', { code: '5000000000017' });
      assert.equal(status, 200);
      assert.equal(body.product.name, 'Peanut Bar');
      assert.equal(body.per100g.sodiumMg, 400);
      assert.equal(body.perServing, null);
      assert.equal(body.warnings[0].allergen, 'peanut');
    });

    it('unknown and malformed barcodes', async () => {
      assert.equal((await anna.post('/v1/me/nutrition/scan/barcode', { code: '1234567890123' })).status, 404);
      assert.equal((await anna.post('/v1/me/nutrition/scan/barcode', { code: 'abc' })).status, 422);
    });
  });

  describe('stats', () => {
    it('gives one entry per day with the share of the target', async () => {
      const { body } = await anna.get('/v1/me/nutrition/stats?days=7');
      assert.equal(body.series.length, 7);
      assert.equal(body.today.calories, body.series.at(-1).calories);
      assert.ok(body.today.percentOfTarget > 0);
      assert.equal(body.targetKcal, 2100);
      assert.equal((await anna.get('/v1/me/nutrition/stats?days=3')).status, 422);
    });

    it('weight change over 30 days comes from logged weights', async () => {
      await anna.post('/v1/me/vitals/readings', { metric: 'weight', value: 80, recordedAt: new Date(env.now.getTime() - 20 * 86_400_000).toISOString() });
      await anna.post('/v1/me/vitals/readings', { metric: 'weight', value: 78, recordedAt: new Date(env.now.getTime() - 3_600_000).toISOString() });
      const { body } = await anna.get('/v1/me/nutrition/stats');
      assert.equal(body.weight.currentKg, 78);
      assert.equal(body.weight.changeKg, -2);
      assert.equal(body.weight.changePercent, -2.5);
    });
  });

  describe('setup: baseline, onboarding and handoff', () => {
    it('a new member starts at step 2 with options and nothing saved', async () => {
      const fresh = await env.createUser();
      const baseline = (await env.api('GET', '/v1/me/setup/baseline', fresh.token)).body;
      assert.equal(baseline.baseline, null);
      assert.equal(baseline.options.bpTargets.length, 3);
      const onboarding = (await env.api('GET', '/v1/me/setup/onboarding', fresh.token)).body.onboarding;
      assert.equal(onboarding.currentStep, 2);
      assert.equal(onboarding.completed, false);
    });

    it('saving the baseline moves setup to the sensors step; empty lists are fine', async () => {
      const fresh = await env.createUser();
      const saved = await env.api('PUT', '/v1/me/setup/baseline', fresh.token, { bpTarget: 'elevated', glucoseBenchmark: 'normal', allergies: ['Gluten', 'Gluten'] });
      assert.equal(saved.status, 200);
      assert.deepEqual(saved.body.baseline.allergies, ['Gluten']);
      assert.equal((await env.api('GET', '/v1/me/setup/onboarding', fresh.token)).body.onboarding.currentStep, 3);
    });

    it('rejects an invalid baseline', async () => {
      for (const body of [{}, { bpTarget: 'bad', glucoseBenchmark: 'normal' }, { bpTarget: 'normal', glucoseBenchmark: 'normal', calorieTarget: 100 }, { bpTarget: 'normal', glucoseBenchmark: 'normal', nope: 1 }]) {
        assert.equal((await put('/v1/me/setup/baseline', body)).status, 422, JSON.stringify(body));
      }
    });

    it('can be skipped; completing returns the handoff from real data', async () => {
      const fresh = await env.createUser({ name: 'Sam Lee' });
      const done = await env.api('POST', '/v1/me/setup/onboarding/complete', fresh.token, {});
      assert.equal(done.status, 200);
      assert.equal(done.body.onboarding.completed, true);
      assert.equal(done.body.handoff.member.firstName, 'Sam');
      assert.equal(done.body.handoff.calibrated, false);
      assert.equal(done.body.handoff.guardian, null);
      assert.equal(done.body.handoff.sensors.heartRate, null);
      assert.equal((await env.api('POST', '/v1/me/setup/onboarding/complete', fresh.token, {})).status, 200);
    });

    it('works without clinical consent, because it is part of signing up', async () => {
      const noConsent = await env.createUser({ consent: false });
      assert.equal((await env.api('GET', '/v1/me/setup/baseline', noConsent.token)).status, 200);
    });
  });

  describe('alarms', () => {
    it('shows medication alarms from the real schedule and marked defaults', async () => {
      const { alarms } = (await anna.get('/v1/me/alarms')).body;
      assert.deepEqual(alarms.medicationAlarms.map((a) => a.time), ['08:00', '09:00', '20:00', '22:00']);
      assert.equal(alarms.mealWindows.breakfast.isDefault, true);
      assert.equal(alarms.nextUp.title, 'Dinner window');
      assert.equal(alarms.fasting.startsAt, '21:30');
      assert.equal(alarms.hydration.glassesToday, 4);
    });

    it('saves each section without touching the others', async () => {
      const res = await put('/v1/me/alarms', { mealWindows: { lunch: { start: '12:00', end: '13:30' } }, hydration: { everyMinutes: 60 }, glucoseAlarm: { highAbove: 180 }, fastingStartsAt: '22:00', smartChimes: false });
      assert.equal(res.status, 200);
      const { alarms } = res.body;
      assert.equal(alarms.mealWindows.lunch.start, '12:00');
      assert.equal(alarms.mealWindows.lunch.isDefault, false);
      assert.equal(alarms.mealWindows.breakfast.start, '08:00');
      assert.equal(alarms.hydration.everyMinutes, 60);
      assert.equal(alarms.hydration.from, '09:00');
      assert.equal(alarms.glucoseAlarm.highAbove, 180);
      assert.equal(alarms.glucoseAlarm.lowBelow, 55);
      assert.equal(alarms.fasting.startsAt, '22:00');
      assert.equal(alarms.smartChimes, false);
    });

    it('sets a tone per medication and refuses someone else’s medication', async () => {
      const ok = await put('/v1/me/alarms', { medicationTones: { [anna.metformin.id]: { tone: 'high_priority', haptic: false } } });
      const alarm = ok.body.alarms.medicationAlarms.find((a) => a.medicationId === anna.metformin.id);
      assert.equal(alarm.tone, 'high_priority');
      assert.equal(alarm.haptic, false);
      const other = await env.createUser();
      assert.equal((await env.api('PUT', '/v1/me/alarms', other.token, { medicationTones: { [anna.metformin.id]: { tone: 'gentle' } } })).status, 404);
    });

    it('caregiver escalation is stored in the care settings the missed-dose worker reads', async () => {
      const res = await put('/v1/me/alarms', { escalation: { afterMinutes: 45, caregiverContactId: anna.daniel.id } });
      assert.equal(res.body.alarms.escalation.afterMinutes, 45);
      assert.equal(res.body.alarms.escalation.caregiver.name, 'Daniel');
      assert.equal((await anna.get('/v1/me/care/settings')).body.settings.missedDose.notifyCaregiverAfterMinutes, 45);
      assert.equal((await put('/v1/me/alarms', { escalation: { caregiverContactId: UNKNOWN } })).status, 404);
    });

    it('rejects impossible settings', async () => {
      for (const body of [{}, { mealWindows: { lunch: { start: '14:00', end: '13:00' } } }, { hydration: { from: '20:00', to: '08:00' } }, { glucoseAlarm: { lowBelow: 90, highAbove: 85 } }, { fastingStartsAt: '25:00' }, { hydration: { everyMinutes: 5 } }, { unknown: 1 }]) {
        assert.equal((await put('/v1/me/alarms', body)).status, 422, JSON.stringify(body));
      }
    });
  });

  describe('guardians', () => {
    let sarah;
    it('starts empty with five slots and five triggers', async () => {
      const { body } = await anna.get('/v1/me/guardians');
      assert.deepEqual(body.slots, { used: 0, max: 5 });
      assert.equal(body.armed, false);
      assert.equal(body.triggers.length, 5);
    });

    it('enrols an existing contact and a new person', async () => {
      const a = await anna.post('/v1/me/guardians', { contactId: anna.daniel.id, relationship: 'Spouse', accessLevel: 'primary', alertChannels: ['sms', 'call'] });
      assert.equal(a.status, 201);
      const b = await anna.post('/v1/me/guardians', { name: 'Sarah Rahman', phone: '+15552348901', relationship: 'Sister', alertChannels: ['sms'] });
      sarah = b.body.guardian;
      assert.equal(b.status, 201);
      const { body } = await anna.get('/v1/me/guardians');
      assert.equal(body.slots.used, 2);
      assert.equal(body.guardians[0].name, 'Daniel');
      assert.equal(body.armed, true);
    });

    it('refuses a contact with no way to reach them, an unknown contact and a bad body', async () => {
      assert.equal((await anna.post('/v1/me/guardians', { contactId: anna.noEmail.id })).status, 422);
      assert.equal((await anna.post('/v1/me/guardians', { contactId: UNKNOWN })).status, 404);
      assert.equal((await anna.post('/v1/me/guardians', { name: 'No contact info' })).status, 422);
      assert.equal((await anna.post('/v1/me/guardians', { name: 'x', phone: '1', alertChannels: ['pigeon'] })).status, 422);
    });

    it('never allows more than five, even when requests race', async () => {
      const results = await Promise.all(Array.from({ length: 8 }, (_, i) => anna.post('/v1/me/guardians', { name: `G${i}`, phone: `+1555000${i}` })));
      assert.equal(results.filter((r) => r.status === 201).length, 3);
      assert.ok(results.filter((r) => r.status !== 201).every((r) => r.status === 409));
      assert.equal((await anna.get('/v1/me/guardians')).body.slots.used, 5);
    });

    it('edits and removes a guardian; removing keeps the care-team contact', async () => {
      assert.equal((await patch(`/v1/me/guardians/${sarah.id}`, { accessLevel: 'clinical' })).body.guardian.accessLevel, 'clinical');
      assert.equal((await del(`/v1/me/guardians/${sarah.id}`)).status, 200);
      assert.equal((await del(`/v1/me/guardians/${sarah.id}`)).status, 404);
      assert.ok((await anna.get('/v1/me/care/contacts')).body.items.some((c) => c.id === sarah.id));
      const other = await env.createUser();
      assert.equal((await env.api('DELETE', `/v1/me/guardians/${anna.daniel.id}`, other.token)).status, 404);
    });

    it('triggers can be switched off and re-tuned', async () => {
      const { body } = await put('/v1/me/guardians/triggers', { dehydration: { enabled: false }, missed_medication: { threshold: 20 } });
      const find = (key) => body.triggers.find((t) => t.key === key);
      assert.equal(find('dehydration').enabled, false);
      assert.equal(find('missed_medication').threshold, 20);
      assert.match(find('missed_medication').description, /20 minutes/);
      assert.equal(find('inactivity').enabled, true);
      assert.equal((await put('/v1/me/guardians/triggers', { nonsense: { enabled: true } })).status, 422);
    });

    it('status reports breached triggers from real data only', async () => {
      assert.equal((await anna.get('/v1/me/guardians/status')).body.breached.some((b) => b.key === 'dehydration'), false);
      await anna.post('/v1/me/nutrition/meals', { title: 'Cake', loggedAt: await at('14:30'), calories: 400, sugarG: 60 });
      const { body } = await anna.get('/v1/me/guardians/status');
      assert.ok(body.breached.some((b) => b.key === 'excess_sugar'));
      assert.equal(body.ok, false);
    });

    it('preview is built from the member’s own dose and vitals', async () => {
      const { body } = await anna.post('/v1/me/guardians/preview', {});
      assert.equal(body.preview.simulation, true);
      assert.match(body.preview.message, /Anna's .* (is overdue by \d+m|is scheduled)\./);
      const fresh = await env.createUser({ name: 'Zed Quinn' });
      assert.match((await env.api('POST', '/v1/me/guardians/preview', fresh.token, {})).body.preview.message, /no medication scheduled/);
    });
  });
});
