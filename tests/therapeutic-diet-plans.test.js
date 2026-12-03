import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTestEnv } from './helpers/harness.js';
import { seedAnna } from './helpers/seed.js';

const EXPECTED_KEYS = [
  'diabetic', 'hypertension', 'heart_transplant', 'muscle_gain',
  'lean_weight_loss', 'weight_gain', 'maintain_health', 'fever',
  'loose_motion', 'jaundice', 'cough_cold', 'kidney_uric',
];

describe('Therapeutic Diet Plans, Manual Target Preservation & Meal Timeline Roadmap', () => {
  let env;
  let anna;

  before(async () => {
    env = await createTestEnv({ clock: '09:15' });
    anna = await seedAnna(env, { appointments: false });
  });

  after(async () => {
    await env.close();
  });

  it('requires authentication on /me/nutrition/plans and /me/nutrition/plan', async () => {
    assert.equal((await env.api('GET', '/me/nutrition/plans')).status, 401);
    assert.equal((await env.api('PUT', '/me/nutrition/plan', null, { mode: 'preset', planKey: 'diabetic' })).status, 401);
  });

  it('lists all 12 therapeutic diet plans with local food photos in public/images/diets', async () => {
    const res = await env.api('GET', '/me/nutrition/plans', anna.token);
    assert.equal(res.status, 200);
    const { plans, categories } = res.body;
    assert.equal(plans.length, 12);
    assert.ok(categories.some((c) => c.key === 'clinical'));
    assert.ok(categories.some((c) => c.key === 'acute'));
    assert.ok(categories.some((c) => c.key === 'fitness'));

    for (const key of EXPECTED_KEYS) {
      const plan = plans.find((p) => p.key === key);
      assert.ok(plan, `Expected plan ${key} to exist`);
      assert.ok(plan.calorieTarget >= 1100, `Plan ${key} has realistic calorieTarget`);
      assert.ok(plan.macroTargets?.proteinG > 0);
      assert.ok(plan.heroImage?.startsWith('/images/diets/'));
      const diskPath = path.join(process.cwd(), 'fitsure-mobile-app', 'mobile-app', 'public', plan.heroImage.replace(/^\//, ''));
      assert.ok(fs.existsSync(diskPath), `Missing image asset ${diskPath}`);
    }
  });

  it('applies Heart Transplant protection plan with 7-slot timeline and grapefruit CYP3A4 safeguard', async () => {
    const put = await env.api('PUT', '/me/nutrition/plan', anna.token, {
      mode: 'preset',
      planKey: 'heart_transplant',
      dietaryPreference: 'veg',
    });
    assert.equal(put.status, 200);

    const dayRes = await env.api('GET', '/me/nutrition/day', anna.token);
    assert.equal(dayRes.status, 200);
    const { dietPlan, energy } = dayRes.body;

    assert.equal(dietPlan.targetMode, 'preset');
    assert.equal(dietPlan.activeDietPlanKey, 'heart_transplant');
    assert.equal(energy.targetKcal, dietPlan.calorieTarget);
    assert.equal(dietPlan.timelineRoadmap.length, 7);
    assert.ok(dietPlan.prescriptionNotes.some((n) => /grapefruit|tacrolimus|immunosuppress/i.test(n)));

    const totalRoadKcal = dietPlan.timelineRoadmap.reduce((s, slot) => s + slot.targetCalories, 0);
    assert.equal(totalRoadKcal, dietPlan.calorieTarget);

    const mealRes = await env.api('POST', '/me/nutrition/meals', anna.token, {
      mealType: 'snack',
      title: 'Fresh Grapefruit Juice',
      calories: 90,
      proteinG: 1,
      carbsG: 22,
      fatG: 0,
    });
    assert.equal(mealRes.status, 201);
    assert.ok(
      mealRes.body.warnings.some((w) => /grapefruit|cyp3a4|tacrolimus/i.test(w.message)),
      `Expected grapefruit CYP3A4 warning, got ${JSON.stringify(mealRes.body.warnings)}`,
    );
  });

  it('applies Jaundice liver-sparing plan with low fat target and greasy food warning', async () => {
    const put = await env.api('PUT', '/me/nutrition/plan', anna.token, {
      mode: 'preset',
      planKey: 'jaundice',
      dietaryPreference: 'veg',
    });
    assert.equal(put.status, 200);
    const { dietPlan } = put.body.day;

    assert.equal(dietPlan.activeDietPlanKey, 'jaundice');
    assert.ok(dietPlan.macroTargets.fatG <= 35, `Jaundice fat limit should stay ultra-low, got ${dietPlan.macroTargets.fatG}`);
    const friedRes = await env.api('POST', '/me/nutrition/meals', anna.token, {
      mealType: 'snack',
      title: 'Deep fried pakora with butter',
      calories: 320,
      proteinG: 6,
      carbsG: 28,
      fatG: 20,
    });
    assert.equal(friedRes.status, 201);
    assert.ok(friedRes.body.warnings.some((w) => /liver|biliary|fat|fried/i.test(w.message)));
  });

  it('applies Muscle Gain diet in non-veg mode with high protein & non-veg meal suggestions', async () => {
    const put = await env.api('PUT', '/me/nutrition/plan', anna.token, {
      mode: 'preset',
      planKey: 'muscle_gain',
      dietaryPreference: 'non_veg',
    });
    assert.equal(put.status, 200);
    const { dietPlan } = put.body.day;

    assert.equal(dietPlan.activeDietPlanKey, 'muscle_gain');
    assert.equal(dietPlan.dietaryPreference, 'non_veg');
    assert.ok(dietPlan.macroTargets.proteinG >= 100);
    const hasNonVegSuggestion = dietPlan.timelineRoadmap.some((s) => /chicken|egg|fish|whey|paneer/i.test(s.title));
    assert.ok(hasNonVegSuggestion);
  });

  it('preserves manual user calorie/macro/water targets untouched and matches 7 roadmap suggestions', async () => {
    const put = await env.api('PUT', '/me/nutrition/plan', anna.token, {
      mode: 'manual',
      dietaryPreference: 'egg',
      calorieTarget: 2450,
      waterTargetGlasses: 11,
      macroTargets: {
        proteinG: 145,
        carbsG: 280,
        fatG: 75,
        fiberG: 36,
      },
    });
    assert.equal(put.status, 200);

    const dayRes = await env.api('GET', '/me/nutrition/day', anna.token);
    assert.equal(dayRes.status, 200);
    const { energy, macros, water, dietPlan } = dayRes.body;

    assert.equal(dietPlan.targetMode, 'manual');
    assert.equal(dietPlan.activeDietPlanKey, null);
    assert.equal(energy.targetKcal, 2450);
    assert.equal(macros.protein.targetGrams, 145);
    assert.equal(macros.carbs.targetGrams, 280);
    assert.equal(macros.fat.targetGrams, 75);
    assert.equal(macros.fiber.targetGrams, 36);
    assert.equal(water.targetGlasses, 11);

    assert.equal(dietPlan.timelineRoadmap.length, 7);
    const roadKcal = dietPlan.timelineRoadmap.reduce((s, slot) => s + slot.targetCalories, 0);
    const roadPro = dietPlan.timelineRoadmap.reduce((s, slot) => s + slot.macroTargets.proteinG, 0);
    assert.equal(roadKcal, 2450);
    assert.equal(roadPro, 145);
  });

  it('can reset back to FitSure auto target calculation', async () => {
    const put = await env.api('PUT', '/me/nutrition/plan', anna.token, {
      mode: 'auto',
      dietaryPreference: 'veg',
    });
    assert.equal(put.status, 200);
    assert.equal(put.body.current.targetMode, 'auto');
    assert.equal(put.body.current.activeDietPlanKey, null);
  });
});
