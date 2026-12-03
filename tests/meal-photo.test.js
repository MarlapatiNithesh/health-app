import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createTestEnv } from './helpers/harness.js';
import { assessImageQuality } from '../src/domain/image-quality.js';
import { FoodVisionClient } from '../src/integrations/ai/food-vision.client.js';
import { ApplicationError } from '../src/errors/application-error.js';

// A textured "plate": gaussian noise (like food surface detail) with a few sharp-edged shapes on top.
async function goodPhoto(width = 1200, height = 900) {
  const texture = await sharp({ create: { width, height, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).png().toBuffer();
  const shapes = Buffer.from(`<svg width="${width}" height="${height}"><circle cx="${width / 2}" cy="${height / 2}" r="${height / 3}" fill="#e8d9b5"/><rect x="200" y="200" width="300" height="200" fill="#3a7d2c"/></svg>`);
  return sharp(texture).composite([{ input: shapes }]).jpeg({ quality: 90 }).toBuffer();
}
const solid = (color, width = 1200, height = 900) => sharp({ create: { width, height, channels: 3, background: color } }).jpeg().toBuffer();

const ITEMS = [
  { name: 'Roasted chicken breast', foodType: 'protein', databaseQuery: 'chicken breast, roasted', household: '1 medium breast', cooking: 'grilled', grams: 150, gramsLow: 130, gramsHigh: 180, confidence: 0.9, per100g: { calories: 170, proteinG: 30, carbsG: 0, fatG: 4, fiberG: 0, sugarG: 0, sodiumMg: 80 } },
  { name: 'Cooked quinoa', foodType: 'grain_starch', databaseQuery: 'quinoa, cooked', household: '3/4 cup', cooking: 'boiled', grams: 120, gramsLow: 100, gramsHigh: 150, confidence: 0.8, per100g: { calories: 125, proteinG: 4, carbsG: 22, fatG: 2, fiberG: 3, sugarG: 1, sodiumMg: 10 } },
  { name: 'Peanut sauce', foodType: 'fat_oil', databaseQuery: 'peanut sauce', household: '2 tbsp', cooking: '', grams: 30, gramsLow: 20, gramsHigh: 40, confidence: 0.7, per100g: { calories: 300, proteinG: 13, carbsG: 13, fatG: 23, fiberG: 3, sugarG: 6, sodiumMg: 500 } },
];
// What the food database knows. The sauce is not in it.
const DATABASE = {
  'chicken breast, roasted': { fdcId: 1, description: 'Chicken, broilers or fryers, breast, roasted', dataType: 'SR Legacy', per100g: { calories: 165, proteinG: 31, carbsG: 0, fatG: 3.6, fiberG: 0, sugarG: 0, sodiumMg: 74 } },
  'quinoa, cooked': { fdcId: 2, description: 'Quinoa, cooked', dataType: 'SR Legacy', per100g: { calories: 120, proteinG: 4.4, carbsG: 21.3, fatG: 1.9, fiberG: 2.8, sugarG: 0.9, sodiumMg: 7 } },
};
const fakeDatabase = { lookup: async (query) => DATABASE[query] ?? null, search: async () => [] };

describe('image quality check (no AI involved)', () => {
  it('accepts a sharp, well-lit photo', async () => {
    const q = await assessImageQuality(await goodPhoto());
    assert.equal(q.ok, true, JSON.stringify(q));
    assert.deepEqual(q.issues, []);
    assert.ok(q.metrics.sharpness > 40 && q.metrics.width === 1200);
  });

  it('rejects a blurry photo with a tip about holding steady', async () => {
    const blurry = await sharp(await goodPhoto()).blur(14).jpeg().toBuffer();
    const q = await assessImageQuality(blurry);
    assert.deepEqual(q.issues, ['blurry']);
    assert.match(q.tips[0], /steady/);
  });

  it('rejects dark, over-exposed, flat and tiny photos, each for its own reason', async () => {
    assert.deepEqual((await assessImageQuality(await solid('#050505'))).issues, ['too_dark']);
    assert.ok((await assessImageQuality(await solid('#fafafa'))).issues.includes('overexposed'));
    assert.deepEqual((await assessImageQuality(await solid('#808080'))).issues, ['low_contrast']);
    assert.ok((await assessImageQuality(await goodPhoto(300, 220))).issues.includes('too_small'));
  });

  it('does not take a rotated phone photo for a small one', async () => {
    const portrait = await sharp(await goodPhoto(1200, 900)).rotate(90).jpeg().toBuffer();
    assert.equal((await assessImageQuality(portrait)).metrics.height, 1200);
  });

  it('reports an unreadable file instead of throwing', async () => {
    const q = await assessImageQuality(Buffer.from('definitely not an image'));
    assert.equal(q.ok, false);
    assert.deepEqual(q.issues, ['unreadable']);
  });

  it('rejects an off-center / empty-center photo as poorly_framed before calling Vision AI', async () => {
    const base = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 45 } } }).png().toBuffer();
    // Solid neutral plate/table covering the middle 65% with no food object centered
    const blankCenter = Buffer.from('<svg width="1200" height="900"><rect x="180" y="135" width="840" height="630" fill="#d9d4cc"/></svg>');
    const offCenter = await sharp(base).composite([{ input: blankCenter }]).jpeg({ quality: 90 }).toBuffer();
    const q = await assessImageQuality(offCenter);
    assert.equal(q.ok, false, JSON.stringify(q));
    assert.deepEqual(q.issues, ['poorly_framed']);
    assert.match(q.tips[0], /center/i);
  });
});

describe('FoodVisionClient', () => {
  const reply = (obj, status = 200) => async () => new Response(JSON.stringify(obj), { status });
  const wrap = (payload) => ({ candidates: [{ content: { parts: [{ text: typeof payload === 'string' ? payload : JSON.stringify(payload) }] } }] });
  const good = { isFood: true, dishName: 'Chicken bowl', confidence: 0.8, items: ITEMS, glycemicIndex: 40, allergens: ['peanut'] };

  it('sends the image in the body and the key in a header, never in the URL', async () => {
    let seen;
    const client = new FoodVisionClient({ apiKey: 'secret-key', model: 'm', baseUrl: 'https://g.test/v1beta', fetchImpl: async (url, init) => { seen = { url, init }; return new Response(JSON.stringify(wrap(good))); } });
    const out = await client.analyze({ buffer: Buffer.from('imgbytes'), mimeType: 'image/jpeg' });
    assert.equal(out.items.length, 3);
    assert.ok(!seen.url.includes('secret-key'));
    assert.equal(seen.url, 'https://g.test/v1beta/models/m:generateContent');
    assert.equal(seen.init.headers['x-goog-api-key'], 'secret-key');
    const body = JSON.parse(seen.init.body);
    assert.equal(body.contents[0].parts[0].inline_data.data, Buffer.from('imgbytes').toString('base64'));
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.ok(!/\d{3}\s*kcal|Grilled Chicken/i.test(body.contents[0].parts[1].text), 'the prompt contains no example numbers to copy');
  });

  it('is unavailable without a key', async () => {
    await assert.rejects(new FoodVisionClient({ apiKey: '' }).analyze({ buffer: Buffer.from('x') }), (e) => e.status === 503 && e.code === 'vision_unavailable');
  });

  it('maps upstream failures to clear errors', async () => {
    const make = (fetchImpl) => new FoodVisionClient({ apiKey: 'k', fetchImpl });
    await assert.rejects(make(reply({}, 429)).analyze({ description: 'x' }), (e) => e.code === 'vision_busy' && e.status === 503);
    await assert.rejects(make(reply({}, 500)).analyze({ description: 'x' }), (e) => e.code === 'vision_failed' && e.status === 502);
    await assert.rejects(make(async () => { throw new DOMException('t', 'TimeoutError'); }).analyze({ description: 'x' }), (e) => e.code === 'vision_timeout' && e.status === 504);
    await assert.rejects(make(reply({ candidates: [] })).analyze({ description: 'x' }), (e) => e.code === 'vision_failed');
  });

  it('an unknown food type from the model becomes "other" instead of failing the scan', async () => {
    const client = new FoodVisionClient({ apiKey: 'k', fetchImpl: reply(wrap({ ...good, items: [{ ...ITEMS[0], foodType: 'wizard food' }] })) });
    assert.equal((await client.analyze({ description: 'x' })).items[0].foodType, 'other');
  });

  it('rejects answers that are not valid JSON or that break the limits', async () => {
    const make = (payload) => new FoodVisionClient({ apiKey: 'k', fetchImpl: reply(wrap(payload)) });
    await assert.rejects(make('this is not json').analyze({ description: 'x' }), (e) => e.code === 'vision_invalid');
    await assert.rejects(make({ ...good, confidence: 7 }).analyze({ description: 'x' }), (e) => e.code === 'vision_invalid');
    await assert.rejects(make({ ...good, items: [{ ...ITEMS[0], per100g: { ...ITEMS[0].per100g, calories: -5 } }] }).analyze({ description: 'x' }), (e) => e.code === 'vision_invalid');
    await assert.rejects(make({ ...good, items: [{ ...ITEMS[0], grams: 90000 }] }).analyze({ description: 'x' }), (e) => e.code === 'vision_invalid');
    await assert.rejects(make({ ...good, items: [{ ...ITEMS[0], per100g: { ...ITEMS[0].per100g, calories: 5000 } }] }).analyze({ description: 'x' }), (e) => e.code === 'vision_invalid', 'more than pure fat per 100 g is impossible');
    const fenced = await make('```json\n' + JSON.stringify(good) + '\n```').analyze({ description: 'x' });
    assert.equal(fenced.dishName, 'Chicken bowl');
  });
});

describe('POST /me/nutrition/scan/photo', () => {
  let env; let user; let calls; let behaviour;
  before(async () => {
    calls = [];
    behaviour = async () => ({ isFood: true, dishName: 'Chicken, quinoa and peanut sauce', confidence: 0.82, items: ITEMS, glycemicIndex: 38, allergens: ['peanut'], notes: '' });
    const foodVision = { configured: true, analyze: async (input) => { calls.push(input); return behaviour(input); } };
    env = await createTestEnv({ appOptions: { foodVision, foodDatabase: fakeDatabase } });
    user = await env.createUser();
    await env.api('PUT', '/me/setup/baseline', user.token, { bpTarget: 'normal', glucoseBenchmark: 'normal', allergies: ['peanut'] });
  });
  after(async () => { await env.close(); });

  let client = 0;
  const upload = async (buffer, { token = user.token, fields = {}, name = 'meal.jpg', type = 'image/jpeg' } = {}) => {
    const form = new FormData();
    if (buffer) form.append('image', new Blob([buffer], { type }), name);
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const res = await fetch(`${env.base}/me/nutrition/scan/photo`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Forwarded-For': `10.7.${(client >> 8) & 255}.${client++ & 255}` }, body: form });
    return { status: res.status, body: await res.json() };
  };

  it('requires authentication', async () => {
    const res = await fetch(`${env.base}/me/nutrition/scan/photo`, { method: 'POST', body: new FormData() });
    assert.equal(res.status, 401);
  });

  it('a good photo returns each food with its weight and source, database-based totals, a range and a reliability note', async () => {
    const { status, body } = await upload(await goodPhoto());
    assert.equal(status, 200);
    assert.equal(body.status, 'needs_review');
    assert.equal(body.estimate, true);
    assert.equal(body.quality.ok, true);
    assert.equal(body.items.length, 3);

    const [chicken, quinoa, sauce] = body.items;
    assert.equal(chicken.name, 'Roasted chicken breast');
    assert.equal(chicken.household, '1 medium breast');
    assert.equal(chicken.grams, 150);
    assert.deepEqual(chicken.gramsRange, [130, 180]);
    assert.equal(chicken.source.type, 'usda');
    assert.equal(chicken.source.description, 'Chicken, broilers or fryers, breast, roasted');
    assert.equal(chicken.nutrition.calories, 248, 'database 165 kcal/100 g, not the AI guess of 170');
    assert.equal(quinoa.source.type, 'usda');
    assert.equal(quinoa.nutrition.calories, 144);
    assert.equal(sauce.source.type, 'ai_estimate', 'no database entry: the AI estimate is used and labelled');
    assert.equal(sauce.nutrition.calories, 90);

    assert.equal(body.nutrition.calories, 482);
    assert.equal(body.nutrition.proteinG, 55.7);
    assert.equal(body.nutrition.carbsG, 29.5);
    assert.equal(body.nutrition.fatG, 14.6);
    assert.equal(body.nutrition.sodiumMg, 269);
    assert.equal(body.nutrition.glycemicIndex, 38);
    assert.deepEqual(body.range.calories, [395, 597]);
    assert.equal(body.reliability.level, 'high');
    assert.equal(body.reliability.databaseCoveragePercent, 81);
    assert.match(body.reliability.note, /2 of 3 foods matched to USDA/);
    assert.deepEqual(body.items.map((i) => i.foodType), ['protein', 'grain_starch', 'fat_oil']);
    assert.deepEqual(body.composition, [
      { type: 'protein', calories: 248, percent: 51 }, { type: 'grain_starch', calories: 144, percent: 30 }, { type: 'fat_oil', calories: 90, percent: 19 },
    ]);
    assert.equal(body.headline, 'Chicken, quinoa and peanut sauce · about 482 kcal');
    assert.equal(chicken.portionText, '1 medium breast · 150 g');
    assert.equal(body.reliability.text, 'We are fairly confident about this meal.');
    const notes = body.highlights.map((h) => h.text);
    assert.ok(notes.includes('Low glycaemic index (38): gentle on blood sugar'));
    assert.ok(notes.includes('Good source of protein (56 g)'));
    assert.ok(!notes.some((t) => /daily goal/.test(t)), 'no daily-goal note without a calorie target');
    assert.equal(body.warnings[0].allergen, 'peanut');
    assert.equal(calls.at(-1).mimeType, 'image/jpeg');
    assert.ok(body.depth3d?.estimatedFootprintCm2 > 0);
    assert.ok(body.depth3d?.peakHeightCm > 0);
    assert.ok(body.depth3d?.estimatedVolumeCm3 > 0);
    assert.ok(['overhead_view', 'angled_side_view'].includes(body.depth3d?.cameraAngleHint));
  });

  it('calibrates extreme gram outliers against 3D volume and cooked food density', async () => {
    const callsBefore = calls.length;
    const base = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 45 } } }).png().toBuffer();
    const blankCenter = Buffer.from('<svg width="1200" height="900"><rect x="180" y="135" width="840" height="630" fill="#d9d4cc"/></svg>');
    const offCenter = await sharp(base).composite([{ input: blankCenter }]).jpeg({ quality: 90 }).toBuffer();
    const poorRes = await upload(offCenter);
    assert.equal(poorRes.status, 200);
    assert.equal(poorRes.body.status, 'poor_quality');
    assert.equal(calls.length, callsBefore, 'poorly framed photo never invokes Gemini Vision');

    const prevBehaviour = behaviour;
    behaviour = async () => ({
      isFood: true,
      dishName: 'Quinoa bowl',
      confidence: 0.85,
      items: [{ ...ITEMS[1], grams: 900, volumeCm3: 200, estimatedDepthCm: 3.5, scaleReference: '13 cm bowl' }],
      glycemicIndex: 50,
      allergens: [],
      notes: '',
    });
    try {
      const { status, body } = await upload(await goodPhoto());
      assert.equal(status, 200);
      assert.equal(body.items[0].volumeCm3, 200);
      assert.equal(body.items[0].volumetricGrams, 156);
      assert.ok(body.items[0].grams < 900, '3D density guard pulls extreme gram hallucination toward physical volume');
      assert.ok(body.items[0].densityGPerCm3 > 0);
    } finally {
      behaviour = prevBehaviour;
    }
  });

  it('a database entry that does not look like the same food is not trusted over the visual estimate', async () => {
    const lookup = fakeDatabase.lookup;
    fakeDatabase.lookup = async (q) => (q === 'quinoa, cooked' ? { ...DATABASE[q], per100g: { ...DATABASE[q].per100g, calories: 30 } } : lookup(q));
    try {
      const { body } = await upload(await goodPhoto());
      const quinoa = body.items[1];
      assert.equal(quinoa.source.type, 'ai_estimate');
      assert.match(quinoa.source.note, /did not look like the same food/);
      assert.equal(quinoa.nutrition.calories, 150);
    } finally { fakeDatabase.lookup = lookup; }
  });

  it('with the database down every food falls back to the labelled AI estimate and reliability is low', async () => {
    const lookup = fakeDatabase.lookup;
    fakeDatabase.lookup = async () => null;
    try {
      const { body } = await upload(await goodPhoto());
      assert.ok(body.items.every((i) => i.source.type === 'ai_estimate'));
      assert.equal(body.reliability.level, 'low');
      assert.equal(body.lowConfidence, true);
      assert.equal(body.reliability.databaseCoveragePercent, 0);
    } finally { fakeDatabase.lookup = lookup; }
  });

  it('a bad photo is refused before any AI call, with advice', async () => {
    const before = calls.length;
    const blurry = await sharp(await goodPhoto()).blur(14).jpeg().toBuffer();
    const dark = await upload(await solid('#030303'));
    const soft = await upload(blurry);
    assert.equal(dark.body.status, 'poor_quality');
    assert.deepEqual(dark.body.quality.issues, ['too_dark']);
    assert.equal(soft.body.status, 'poor_quality');
    assert.match(soft.body.message, /retake/i);
    assert.equal(calls.length, before, 'the vision service was not called');
  });

  it('says so when there is no food in the picture', async () => {
    behaviour = async () => ({ isFood: false, dishName: '', confidence: 0.9, items: [], glycemicIndex: null, allergens: [], notes: '' });
    const { body } = await upload(await goodPhoto());
    assert.equal(body.status, 'not_food');
    assert.equal(body.nutrition, undefined);
  });

  it('flags a low-confidence guess so the app can ask the member to check it', async () => {
    behaviour = async () => ({ isFood: true, dishName: 'Stew', confidence: 0.3, items: [ITEMS[1]], glycemicIndex: null, allergens: [], notes: 'sauce hides ingredients' });
    const { body } = await upload(await goodPhoto());
    assert.equal(body.lowConfidence, true);
    assert.match(body.message, /rough guess/i);
    assert.equal(body.nutrition.glycemicIndex, null);
  });

  it('a description alone is estimated, capped at lower confidence, and labelled as such', async () => {
    behaviour = async () => ({ isFood: true, dishName: 'Oatmeal', confidence: 0.95, items: [ITEMS[1]], glycemicIndex: 55, allergens: [], notes: '' });
    const { status, body } = await upload(null, { fields: { dishHint: 'a bowl of oatmeal with milk' } });
    assert.equal(status, 200);
    assert.equal(body.basis, 'description');
    assert.ok(body.confidence <= 0.6);
    assert.equal(body.quality, null);
  });

  it('upstream failures reach the member as clear errors, never as invented numbers', async () => {
    behaviour = async () => { throw new ApplicationError('The analysis service did not answer in time. Try again', 504, 'vision_timeout'); };
    const res = await upload(await goodPhoto());
    assert.equal(res.status, 504);
    assert.equal(res.body.error.code, 'vision_timeout');
    assert.equal(res.body.nutrition, undefined);
  });

  it('rejects a missing file, a non-image and a corrupt image', async () => {
    assert.equal((await upload(null)).status, 400);
    assert.equal((await upload(Buffer.from('plain text, not a photo'))).status, 415);
    const corrupt = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('broken jpeg data')]);
    const res = await upload(corrupt);
    assert.equal(res.body.status, 'poor_quality');
    assert.deepEqual(res.body.quality.issues, ['unreadable']);
  });

  it('the reviewed meal can be logged with the photo source', async () => {
    behaviour = async () => ({ isFood: true, dishName: 'Chicken bowl', confidence: 0.8, items: ITEMS, glycemicIndex: 40, allergens: [], notes: '' });
    const { body } = await upload(await goodPhoto());
    const logged = await env.api('POST', '/me/nutrition/meals', user.token, {
      title: body.dish.name, calories: body.nutrition.calories, proteinG: body.nutrition.proteinG, carbsG: body.nutrition.carbsG,
      fatG: body.nutrition.fatG, items: body.items.map(({ name, grams, calories }) => ({ name, grams, calories })), source: 'food_photo',
    });
    assert.equal(logged.status, 201);
    assert.equal(logged.body.meal.source, 'food_photo');
  });
});

describe('without a vision service configured', () => {
  let env; let user;
  before(async () => {
    env = await createTestEnv({ appOptions: { foodVision: new FoodVisionClient({ apiKey: '' }) } });
    user = await env.createUser();
  });
  after(async () => {
    const { shutdownWorkers } = await import('../src/workers/worker.js');
    await shutdownWorkers();
    await env.close();
  });

  it('a good photo is refused honestly: no canned plate, no made-up numbers, and no server jargon', async () => {
    const form = new FormData();
    form.append('image', new Blob([await goodPhoto()], { type: 'image/jpeg' }), 'meal.jpg');
    const res = await fetch(`${env.base}/me/nutrition/scan/photo`, { method: 'POST', headers: { Authorization: `Bearer ${user.token}` }, body: form });
    const body = await res.json();
    assert.equal(res.status, 503);
    assert.equal(body.error.code, 'vision_unavailable');
    assert.ok(!/GEMINI_API_KEY|on this server|not set up/i.test(body.error.message));
    assert.equal(body.nutrition, undefined);
    assert.equal(body.items, undefined);
  });

  it('calculates real nutrition from dishHint even when vision key is blank', async () => {
    const form = new FormData();
    form.append('image', new Blob([await goodPhoto()], { type: 'image/jpeg' }), 'meal.jpg');
    form.append('dishHint', 'pumpkin seeds, 1 small bowl');
    const res = await fetch(`${env.base}/me/nutrition/scan/photo`, { method: 'POST', headers: { Authorization: `Bearer ${user.token}` }, body: form });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.status, 'needs_review');
    assert.ok(body.nutrition.calories > 100);
    assert.ok(body.items.some((i) => /pumpkin/i.test(i.name)));
  });
});

describe('mealHighlights', () => {
  it('speaks plainly, warns about sugar, salt, carbs and glycaemic index, and relates calories to the daily goal', async () => {
    const { mealHighlights } = await import('../src/domain/nutrition.js');
    const rich = mealHighlights({ calories: 900, proteinG: 12, carbsG: 120, fatG: 40, fiberG: 2, sugarG: 60, sodiumMg: 1500, glycemicIndex: 80 }, { calorieTarget: 2000 });
    const by = (tone) => rich.filter((n) => n.tone === tone).map((n) => n.text);
    assert.equal(by('watch').length, 5);
    assert.ok(by('watch').some((t) => /High glycaemic index \(80\)/.test(t)));
    assert.ok(by('watch').some((t) => /High in salt \(1500 mg\)/.test(t)));
    assert.ok(by('info').includes('About 45% of your 2000 kcal daily goal'));
    const light = mealHighlights({ calories: 200, proteinG: 25, carbsG: 10, fatG: 5, fiberG: 6, sugarG: 2, sodiumMg: 100, glycemicIndex: 30 });
    assert.deepEqual(light.map((n) => n.tone), ['good', 'good', 'good', 'good']);
    assert.deepEqual(mealHighlights({ calories: 50, proteinG: 1, carbsG: 5, fatG: 1, fiberG: 1, sugarG: 1, sodiumMg: 10, glycemicIndex: null }), [], 'a tiny snack gets no noise');
  });

  it('estimates full 3D bowl volume on dark foods (oats/ragi) and prevents 1 kcal solid-food glitches', async () => {
    const { reconstructMeal3DDepth } = await import('../src/domain/image-depth-3d.js');
    const { estimateMeal } = await import('../src/modules/nutrition/meal-estimator.js');

    const bg = await sharp({
      create: { width: 800, height: 600, channels: 3, background: '#e8e2d8', noise: { type: 'gaussian', mean: 215, sigma: 18 } },
    }).png().toBuffer();
    const darkBowl = Buffer.from('<svg width="800" height="600"><circle cx="400" cy="300" r="190" fill="#2f241d"/><circle cx="380" cy="285" r="22" fill="#594333"/><circle cx="430" cy="320" r="18" fill="#6b5240"/></svg>');
    const img = await sharp(bg).composite([{ input: darkBowl }]).jpeg({ quality: 90 }).toBuffer();

    const depth = await reconstructMeal3DDepth(img);
    assert.ok(depth?.geometry3d, 'reconstructs dark bowl 3D geometry');
    assert.ok(depth.geometry3d.plateCoveragePercent >= 25, `expected >= 25% coverage on dark bowl, got ${depth.geometry3d.plateCoveragePercent}`);
    assert.ok(depth.geometry3d.estimatedVolumeCm3 >= 200, `expected >= 200 cm3 volume, got ${depth.geometry3d.estimatedVolumeCm3}`);

    const est = await estimateMeal([{
      name: 'Chocolate oats',
      foodType: 'grain_starch',
      databaseQuery: 'oats, rolled, cooked',
      household: '1 bowl',
      grams: 180,
      gramsLow: 150,
      gramsHigh: 210,
      confidence: 0.85,
      per100g: { calories: 1, proteinG: 12, carbsG: 62, fatG: 7, fiberG: 9, sugarG: 2, sodiumMg: 20 },
    }], null);
    assert.ok(est.nutrition.calories >= 500, `expected macro-normalized calories instead of 1 kcal, got ${est.nutrition.calories}`);
  });
});

describe('personalized diet plan, fast vision fallback, and bright plate tolerance', () => {
  let env; let user;
  before(async () => {
    env = await createTestEnv({ clock: '16:30' });
    user = await env.createUser({ name: 'Nithesh' });
    await env.pool.query(
      `UPDATE members
          SET dob = '2005-04-25',
              gender = 'male',
              height_cm = 183,
              weight_kg = 87,
              identity = jsonb_set(COALESCE(identity, '{}'::jsonb), '{goal}', '"weight"'::jsonb)
        WHERE id = $1`,
      [user.id],
    );
    await env.pool.query(
      `INSERT INTO clinical_records (patient_id, record_type, name, status, start_at, source)
       VALUES ($1, 'medication', 'Pantocid 40mg', 'active', now(), 'manual'),
              ($1, 'medication', 'Zerodol-SP', 'active', now(), 'manual')`,
      [user.id],
    );
  });
  after(async () => {
    const { shutdownWorkers } = await import('../src/workers/worker.js');
    await shutdownWorkers();
    await env.close();
  });

  it('accepts a bright white/ceramic plate surround with textured food centered', async () => {
    const width = 640; const height = 640;
    const raw = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 3;
        const dx = x - width / 2;
        const dy = y - height / 2;
        const inBowl = (dx * dx + dy * dy) < 170 * 170;
        if (inBowl) {
          const tex = ((x * 13 + y * 29) % 45) + ((x ^ y) & 15);
          raw[i] = 95 + tex;
          raw[i + 1] = 80 + tex;
          raw[i + 2] = 60 + tex;
        } else {
          // Bright ceramic rim / white table background (242..250)
          raw[i] = 246;
          raw[i + 1] = 246;
          raw[i + 2] = 244;
        }
      }
    }
    const { default: sharp } = await import('sharp');
    const buf = await sharp(raw, { raw: { width, height, channels: 3 } }).jpeg().toBuffer();
    const q = await assessImageQuality(buf);
    assert.equal(q.ok, true, `expected bright ceramic plate to pass quality gate, got ${JSON.stringify(q.issues)}`);
  });

  it('retries fallbackModel when primary Gemini model times out', async () => {
    const { FoodVisionClient: VisionClient } = await import('../src/integrations/ai/food-vision.client.js');
    const seenModels = [];
    const client = new VisionClient({
      apiKey: 'k',
      model: 'gemini-3-flash-preview',
      fallbackModel: 'gemini-flash-lite-latest',
      timeoutMs: 1000,
      fetchImpl: async (url) => {
        const m = /models\/([^:]+):generateContent/.exec(url)?.[1];
        seenModels.push(m);
        if (m === 'gemini-3-flash-preview') throw new DOMException('timeout', 'TimeoutError');
        return new Response(JSON.stringify({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  isFood: true,
                  dishName: 'Oats porridge',
                  confidence: 0.9,
                  items: [{
                    name: 'Rolled oats',
                    foodType: 'grain',
                    grams: 60,
                    unitLabel: '1 bowl',
                    per100g: { calories: 380, proteinG: 13, carbsG: 67, fatG: 7, fiberG: 10, sugarG: 1, sodiumMg: 5 },
                  }],
                  glycemicIndex: 55,
                  allergens: [],
                  notes: '',
                }),
              }],
            },
          }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });
    const out = await client.analyze({ description: 'rolled oats' });
    assert.equal(out.dishName, 'Oats porridge');
    assert.deepEqual(seenModels, ['gemini-3-flash-preview', 'gemini-flash-lite-latest']);
  });

  it('computes personalized targets from age, weight, height, goal, and prescriptions, warns on unsafe foods, and sends shortfall notifications', async () => {
    const dayRes = await env.api('GET', '/me/nutrition/day', user.token);
    assert.equal(dayRes.status, 200);
    const { energy, macros, dietPlan } = dayRes.body;
    assert.ok(energy.targetKcal >= 1500 && energy.targetKcal <= 2600, `expected personalized kcal target, got ${energy.targetKcal}`);
    assert.ok(macros.protein.targetGrams >= 90, `expected protein target >= 90g, got ${macros.protein.targetGrams}`);
    assert.equal(dietPlan.goalKey, 'weight');
    assert.ok(dietPlan.prescriptionNotes.length >= 1, 'expected gastric + NSAID prescription rules');
    assert.match(dietPlan.prescriptionNotes.join(' '), /Acidity\/NSAID care/i);

    // Logging spicy/fried food should emit warnings + diet_guard notification
    const spicy = await env.api('POST', '/me/nutrition/meals', user.token, {
      title: 'Spicy Fried Chicken Biryani with Cola',
      calories: 520,
      proteinG: 22,
      carbsG: 58,
      fatG: 22,
      sugarG: 32,
      sodiumMg: 1200,
      mealType: 'lunch',
    });
    assert.equal(spicy.status, 201);
    assert.ok(Array.isArray(spicy.body.warnings) && spicy.body.warnings.length >= 1, 'expected prescription/nutrition warnings');

    // Afternoon telemetry check (clock is 16:30) should emit a shortfall notification because 520 kcal < 75% of target
    const syncRes = await env.api('POST', '/notifications/sync-live', user.token, {});
    assert.equal(syncRes.status, 200);
    const notifsRes = await env.api('GET', '/notifications', user.token);
    assert.equal(notifsRes.status, 200);
    const summary = notifsRes.body.notifications.map((n) => `${n.category}:${n.sourceType || ''}:${n.title}`).join(' | ');
    assert.match(summary, /Diet Check/i);
    assert.match(summary, /diet_shortfall/i);
    assert.match(summary, /Daily Nutrition Limit Watch/i);
    assert.match(summary, /diet_disease_guide/i);

    // Adding a new condition later (e.g., Cholesterol) immediately triggers a food alert for that disease
    const condRes = await env.api('POST', '/medibot/patients/me/conditions', user.token, {
      name: 'High Cholesterol / Dyslipidemia',
      status: 'active',
    });
    assert.equal(condRes.status, 201);
    await new Promise((r) => setTimeout(r, 120));

    // Also advance past Dinner window (19:30 -> 20:05) and run DailyChronoService to emit patient not-taken meal notification
    env.setNow(await env.instant(0, '20:05'));
    await env.app.locals.dailyChrono.sweep();
    const afterRes = await env.api('GET', '/notifications', user.token);
    const afterSummary = afterRes.body.notifications.map((n) => `${n.sourceType || ''}:${n.metadata?.phase || ''}:${n.title}:${n.body}`).join(' || ');
    assert.match(afterSummary, /Cholesterol/i);
    assert.match(afterSummary, /Breakfast not logged yet|Lunch not logged yet|Dinner not logged yet/i);
  });

  it('calculates personalised macros, water & 4-meal schedule by goal + activityLevel, handles Indian foods with totalWeightG, and stops 30-min reminders on log', async () => {
    const member = await env.createUser({ name: 'Asha Patel' });
    await env.api('POST', '/me/consents', member.token, { type: 'data_access', granted: true });

    // Weight Loss + Sedentary vs Weight Gain + Very Active
    await env.api('PATCH', '/me/profile', member.token, {
      dob: '1995-04-10', gender: 'female', heightCm: 162, weightKg: 58, activityLevel: 'sedentary', goal: 'weight_loss',
    });
    const lossDay = (await env.api('GET', '/me/nutrition/day', member.token)).body;
    assert.equal(lossDay.dietPlan.activityLevel, 'sedentary');
    assert.equal(lossDay.dietPlan.goalKey, 'weight_loss');
    assert.equal(lossDay.dietPlan.mealSchedule.length, 4);
    assert.deepEqual(lossDay.dietPlan.mealSchedule.map((s) => s.mealType), ['breakfast', 'lunch', 'snack', 'dinner']);

    await env.api('PATCH', '/me/profile', member.token, { activityLevel: 'very_active', goal: 'weight_gain' });
    const gainDay = (await env.api('GET', '/me/nutrition/day', member.token)).body;
    assert.equal(gainDay.dietPlan.activityLevel, 'very_active');
    assert.equal(gainDay.dietPlan.goalKey, 'weight_gain');
    assert.ok(gainDay.energy.targetKcal > lossDay.energy.targetKcal + 600, `weight_gain very_active (${gainDay.energy.targetKcal}) should exceed weight_loss sedentary (${lossDay.energy.targetKcal})`);
    assert.ok(gainDay.water.targetMl >= 2000 && gainDay.macros.fiber.targetGrams >= 25);

    // Multi-item Indian thali recalculation returns totalWeightG & IFCT/NIN Indian nutrition values
    const calc = await env.api('POST', '/me/nutrition/calculate', member.token, {
      foods: [
        { name: 'Whole Wheat Roti', grams: 70 },
        { name: 'Yellow Dal Tadka', grams: 160 },
        { name: 'Palak Paneer', grams: 150 },
      ],
    });
    assert.equal(calc.status, 200);
    assert.equal(calc.body.totalWeightG, 380);
    assert.equal(calc.body.items.filter((i) => i.matched).length, 3);
    assert.ok(calc.body.nutrition.calories > 450 && calc.body.nutrition.proteinG >= 24);

    // Missed Evening Snack (16:30) repeats every 30 minutes at 17:02 & 17:32, then stops immediately once logged
    await env.api('PUT', '/me/alarms', member.token, {
      mealWindows: {
        breakfast: { start: '08:00', end: '09:30', reminderMinutesBefore: 15 },
        lunch: { start: '12:30', end: '14:00', reminderMinutesBefore: 15 },
        snack: { start: '16:30', end: '17:30', reminderMinutesBefore: 15 },
        dinner: { start: '19:30', end: '21:00', reminderMinutesBefore: 15 },
      },
    });
    env.setNow(await env.instant(0, '17:02'));
    await env.app.locals.dailyChrono.sweep();
    env.setNow(await env.instant(0, '17:32'));
    await env.app.locals.dailyChrono.sweep();

    let notifs = (await env.api('GET', '/notifications', member.token)).body.notifications;
    const snackReminders = notifs.filter((n) => n.metadata?.phase === 'patient_missed_meal' && n.metadata?.mealType === 'snack');
    assert.equal(snackReminders.length, 2, '30m and 60m snack reminders both fired');

    // User logs Evening Snack -> updates remaining calories & cancels future 30m snack reminders
    const logged = await env.api('POST', '/me/nutrition/meals', member.token, {
      title: 'Roasted Makhana & Fruit',
      calories: 180,
      proteinG: 5,
      carbsG: 32,
      fatG: 3,
      loggedAt: (await env.instant(0, '17:35')).toISOString(),
    });
    assert.equal(logged.status, 201);
    assert.equal(logged.body.meal.mealType, 'snack');
    assert.equal(logged.body.day.energy.remainingKcal, gainDay.energy.targetKcal - 180);

    // Advance +30m to 18:05: NO new snack reminder emitted
    env.setNow(await env.instant(0, '18:05'));
    await env.app.locals.dailyChrono.sweep();
    notifs = (await env.api('GET', '/notifications', member.token)).body.notifications;
    const afterSnackReminders = notifs.filter((n) => n.metadata?.phase === 'patient_missed_meal' && n.metadata?.mealType === 'snack');
    assert.equal(afterSnackReminders.length, 0, 'logged snack reminders stopped and cleared immediately');

    // Edit & Delete keep remaining targets automatically updated
    const edited = await env.api('PATCH', `/me/nutrition/meals/${logged.body.meal.id}`, member.token, { calories: 250 });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.day.energy.remainingKcal, gainDay.energy.targetKcal - 250);
    const deleted = await env.api('DELETE', `/me/nutrition/meals/${logged.body.meal.id}`, member.token);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.day.energy.consumedKcal, 0);
  });
});

