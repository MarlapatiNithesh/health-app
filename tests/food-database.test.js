import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';
import { UsdaFoodDatabase, matchScore, per100gFrom } from '../src/integrations/food/usda.client.js';
import { estimateMeal, atWeight, servingFrom } from '../src/modules/nutrition/meal-estimator.js';

const nutrient = (nutrientId, value) => ({ nutrientId, value });
const food = (description, dataType, nutrients) => ({ fdcId: Math.floor(Math.random() * 1e6), description, dataType, foodNutrients: nutrients });
const RICE = food('Rice, white, medium-grain, cooked, unenriched', 'SR Legacy', [nutrient(1008, 130), nutrient(1003, 2.38), nutrient(1004, 0.21), nutrient(1005, 28.6), nutrient(1079, 0.3), nutrient(1093, 1)]);
const RICE_FLOUR = food('Rice flour, white', 'SR Legacy', [nutrient(1008, 366), nutrient(1003, 5.9), nutrient(1004, 1.4), nutrient(1005, 80)]);
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status });

describe('USDA food database client', () => {
  it('reads per-100 g values and derives energy only when the record has none', () => {
    assert.deepEqual(per100gFrom(RICE), { calories: 130, proteinG: 2.4, carbsG: 28.6, fatG: 0.2, fiberG: 0.3, sugarG: 0, sodiumMg: 1 });
    const noEnergy = food('X', 'Foundation', [nutrient(1003, 10), nutrient(1004, 5), nutrient(1005, 20)]);
    assert.equal(per100gFrom(noEnergy).calories, 4 * 10 + 4 * 20 + 9 * 5);
    assert.equal(per100gFrom(food('Y', 'Foundation', [nutrient(1008, 100)])), null, 'incomplete records are unusable');
    assert.equal(per100gFrom(food('Z', 'Foundation', [nutrient(2047, 250), nutrient(1003, 1), nutrient(1004, 1), nutrient(1005, 1)])).calories, 250, 'Foundation energy id');
  });

  it('scores names by the share of asked-for words, so the right food ranks first', () => {
    assert.ok(matchScore('rice, white, cooked', RICE.description) > matchScore('rice, white, cooked', RICE_FLOUR.description));
    assert.ok(matchScore('rice, white, cooked', RICE.description) >= 0.9);
    assert.equal(matchScore('', 'anything'), 0);
  });

  it('returns the best close match and rejects a poor one', async () => {
    const db = new UsdaFoodDatabase({ retryDelayMs: 0, fetchImpl: async () => json({ foods: [RICE_FLOUR, RICE] }) });
    const hit = await db.lookup('rice, white, cooked');
    assert.equal(hit.description, RICE.description);
    assert.equal(hit.per100g.calories, 130);
    assert.equal(await new UsdaFoodDatabase({ retryDelayMs: 0, fetchImpl: async () => json({ foods: [RICE_FLOUR] }) }).lookup('chicken breast, roasted'), null);
  });

  it('caches lookups and sends the key with the request', async () => {
    let calls = 0; let seen;
    const db = new UsdaFoodDatabase({ apiKey: 'my-key', fetchImpl: async (url) => { calls += 1; seen = url; return json({ foods: [RICE] }); } });
    await db.lookup('rice, white, cooked'); await db.lookup('Rice, white, cooked');
    assert.equal(calls, 1);
    assert.match(seen, /api_key=my-key/);
  });

  it('treats a throttled, broken or HTML response as "database unavailable", never as a match', async () => {
    const make = (fetchImpl) => new UsdaFoodDatabase({ fetchImpl, retryDelayMs: 0 });
    assert.equal(await make(async () => json({}, 429)).lookup('rice'), null);
    assert.equal(await make(async () => json({}, 503)).lookup('rice'), null);
    assert.equal(await make(async () => new Response('<html>gateway</html>', { status: 200 })).lookup('rice'), null);
    assert.equal(await make(async () => { throw new DOMException('t', 'TimeoutError'); }).lookup('rice'), null);
    let n = 0;
    assert.equal((await make(async () => (++n === 1 ? json({}, 429) : json({ foods: [RICE] }))).lookup('rice, white, cooked')).per100g.calories, 130, 'one retry');
  });

  it('retries a gateway error page, and a bad key is not retried forever', async () => {
    let n = 0;
    const flaky = new UsdaFoodDatabase({ retryDelayMs: 0, fetchImpl: async () => (++n < 3 ? new Response('<html>400</html>', { status: 400 }) : json({ foods: [RICE] })) });
    assert.equal((await flaky.lookup('rice, white, cooked')).per100g.calories, 130);
    assert.equal(n, 3);
    let calls = 0;
    const badKey = new UsdaFoodDatabase({ retryDelayMs: 0, fetchImpl: async () => { calls += 1; return json({}, 403); } });
    assert.equal(await badKey.lookup('rice'), null);
    assert.equal(calls, 1);
  });

  it('matches "roasted" to "roast", and avoids glutinous rice or flour when plain rice was asked for', async () => {
    const roast = food('Chicken, broilers or fryers, breast, meat only, roast', 'SR Legacy', [nutrient(1008, 165), nutrient(1003, 31), nutrient(1004, 3.6), nutrient(1005, 0)]);
    assert.ok(matchScore('chicken breast, roasted', roast.description) >= 0.9);
    const glutinous = food('Rice, white, glutinous, unenriched, cooked', 'SR Legacy', [nutrient(1008, 97), nutrient(1003, 2), nutrient(1004, 0.2), nutrient(1005, 21)]);
    const db = new UsdaFoodDatabase({ retryDelayMs: 0, fetchImpl: async () => json({ foods: [glutinous, RICE] }) });
    assert.equal((await db.lookup('rice, white, cooked')).per100g.calories, 130);
  });

  it('search returns usable entries and null when the service is down', async () => {
    const db = new UsdaFoodDatabase({ fetchImpl: async () => json({ foods: [RICE, food('Broken', 'SR Legacy', [])] }) });
    const found = await db.search('rice');
    assert.equal(found.length, 1);
    assert.equal(found[0].per100g.calories, 130);
    assert.deepEqual(await db.search('r'), []);
    assert.equal(await new UsdaFoodDatabase({ retryDelayMs: 0, fetchImpl: async () => json({}, 500) }).search('rice'), null);
  });
});

describe('meal estimator', () => {
  const item = (over = {}) => ({ name: 'Rice', databaseQuery: 'rice, white, cooked', household: '1 cup', cooking: '', grams: 200, gramsLow: 160, gramsHigh: 240, confidence: 0.8, per100g: { calories: 135, proteinG: 2.5, carbsG: 29, fatG: 0.3, fiberG: 0.4, sugarG: 0, sodiumMg: 2 }, ...over });
  const database = { lookup: async () => ({ fdcId: 9, description: 'Rice, white, cooked', dataType: 'SR Legacy', per100g: { calories: 130, proteinG: 2.4, carbsG: 28.6, fatG: 0.2, fiberG: 0.3, sugarG: 0, sodiumMg: 1 } }) };

  it('scales per-100 g values to the weight', () => {
    assert.deepEqual(atWeight({ calories: 130, proteinG: 2.38, carbsG: 28.6, fatG: 0.21, fiberG: 0, sugarG: 0, sodiumMg: 10 }, 250), { calories: 325, proteinG: 6, carbsG: 71.5, fatG: 0.5, fiberG: 0, sugarG: 0, sodiumMg: 25 });
  });

  it('uses the database over the AI guess, and the weight range gives the calorie range', async () => {
    const meal = await estimateMeal([item()], database);
    assert.equal(meal.items[0].source.type, 'usda');
    assert.equal(meal.nutrition.calories, 260);
    assert.deepEqual(meal.range.calories, [208, 312]);
    assert.equal(meal.reliability.level, 'high');
  });

  it('works without any database, labelling everything as an AI estimate', async () => {
    const meal = await estimateMeal([item()], null);
    assert.equal(meal.items[0].source.type, 'ai_estimate');
    assert.equal(meal.nutrition.calories, 270);
    assert.equal(meal.reliability.level, 'low');
  });

  it('is only "high" when the weights are well pinned down and the foods are recognised', async () => {
    assert.equal((await estimateMeal([item({ confidence: 0.3 })], database)).reliability.level, 'low');
    assert.equal((await estimateMeal([item({ gramsLow: 60, gramsHigh: 400 })], database)).reliability.level, 'medium');
  });
});

describe('POST /v1/me/nutrition/calculate and GET /search', () => {
  let env; let user; let searchResult;
  before(async () => {
    const foodDatabase = {
      lookup: async (name) => (/rice/i.test(name) ? { fdcId: 9, description: 'Rice, white, cooked', dataType: 'SR Legacy', per100g: { calories: 130, proteinG: 2.4, carbsG: 28.6, fatG: 0.2, fiberG: 0.3, sugarG: 0, sodiumMg: 1 } } : null),
      search: async () => searchResult,
    };
    env = await createTestEnv({ appOptions: { foodDatabase } });
    user = await env.createUser();
    await env.api('PUT', '/v1/me/setup/baseline', user.token, { bpTarget: 'normal', glucoseBenchmark: 'normal', allergies: ['rice'] });
  });
  after(async () => { await env.close(); });

  it('recomputes corrected foods exactly from the database and reports unknown ones', async () => {
    const { status, body } = await env.api('POST', '/v1/me/nutrition/calculate', user.token, { foods: [{ name: 'white rice, cooked', grams: 300 }, { name: 'mystery stew', grams: 100 }] });
    assert.equal(status, 200);
    assert.equal(body.items[0].matched, true);
    assert.equal(body.items[0].nutrition.calories, 390);
    assert.equal(body.items[1].matched, false);
    assert.deepEqual(body.unmatched, ['mystery stew']);
    assert.equal(body.nutrition.calories, 390);
    assert.equal(body.warnings[0].allergen, 'rice');
  });

  it('validates the request and needs a login', async () => {
    for (const foods of [[], [{ name: '', grams: 5 }], [{ name: 'rice', grams: 0 }], [{ name: 'rice', grams: 99999 }], [{ name: 'rice', grams: 5, extra: 1 }]]) {
      assert.equal((await env.api('POST', '/v1/me/nutrition/calculate', user.token, { foods })).status, 422, JSON.stringify(foods));
    }
    assert.equal((await env.api('POST', '/v1/me/nutrition/calculate', null, { foods: [{ name: 'rice', grams: 5 }] })).status, 401);
  });

  it('search returns database entries per 100 g, and a clear error when the database is down', async () => {
    searchResult = [{ fdcId: 9, name: 'Rice, white, cooked', dataType: 'SR Legacy', brand: null, per100g: { calories: 130, proteinG: 2.4, carbsG: 28.6, fatG: 0.2, fiberG: 0.3, sugarG: 0, sodiumMg: 1 } }];
    const ok = await env.api('GET', '/v1/me/nutrition/search?q=rice', user.token);
    assert.equal(ok.body.items[0].source, 'usda');
    assert.equal(ok.body.items[0].calories, 130);
    assert.equal(ok.body.items[0].servingGrams, 100);
    searchResult = null;
    const down = await env.api('GET', '/v1/me/nutrition/search?q=rice', user.token);
    assert.equal(down.status, 503);
    assert.equal(down.body.error.code, 'database_unavailable');
  });
});

describe('servingFrom: what one serving weighs', () => {
  it('divides the weight by the number of units in the household measure', () => {
    assert.deepEqual(servingFrom('2 pieces', 220), { servingGrams: 110, servingLabel: 'piece', servings: 2 });
    assert.deepEqual(servingFrom('1.5 cups', 225), { servingGrams: 150, servingLabel: 'cup', servings: 1.5 });
    assert.deepEqual(servingFrom('3/4 cup', 120), { servingGrams: 160, servingLabel: 'cup', servings: 0.75 });
    assert.deepEqual(servingFrom('1 1/2 cups', 300), { servingGrams: 200, servingLabel: 'cup', servings: 1.5 });
    assert.deepEqual(servingFrom('2-3 slices', 90), { servingGrams: 45, servingLabel: 'slice', servings: 2 });
    assert.deepEqual(servingFrom('1 whole 12-inch pizza (8 slices)', 560), { servingGrams: 560, servingLabel: 'whole 12-inch pizza', servings: 1 });
    assert.deepEqual(servingFrom('\u00bd cup', 60), { servingGrams: 120, servingLabel: 'cup', servings: 0.5 });
  });

  it('falls back to the whole portion when no amount can be read', () => {
    assert.deepEqual(servingFrom('a handful', 40), { servingGrams: 40, servingLabel: 'serving', servings: 1 });
    assert.deepEqual(servingFrom('', 150), { servingGrams: 150, servingLabel: 'serving', servings: 1 });
    assert.deepEqual(servingFrom(null, 3), { servingGrams: 5, servingLabel: 'serving', servings: 1 }, 'never below 5 g');
  });

  it('every food in a photo result carries its serving', async () => {
    const meal = await estimateMeal([{ name: 'Rice', foodType: 'grain_starch', databaseQuery: 'rice', household: '2 cups', grams: 300, gramsLow: 250, gramsHigh: 350, confidence: 0.8, per100g: { calories: 130, proteinG: 2.4, carbsG: 28.6, fatG: 0.2, fiberG: 0.3, sugarG: 0, sodiumMg: 1 } }], null);
    assert.equal(meal.items[0].servingGrams, 150);
    assert.equal(meal.items[0].servingLabel, 'cup');
  });
});
