import { z } from 'zod';
import { ApplicationError } from '../../errors/application-error.js';
import { logger } from '../../logger.js';

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const n = (max) => z.number().finite().min(0).max(max);

const per100gSchema = z.object({
  calories: n(900), proteinG: n(100), carbsG: n(100), fatG: n(100),
  fiberG: n(100).default(0), sugarG: n(100).default(0), sodiumMg: n(40000).default(0),
});

export const FOOD_TYPES = ['protein', 'grain_starch', 'vegetable', 'fruit', 'dairy', 'fat_oil', 'sweet_dessert', 'beverage', 'mixed_dish', 'other'];

const itemSchema = z.object({
  foodType: z.enum(FOOD_TYPES).catch('other'),
  name: z.string().trim().min(1).max(120),
  databaseQuery: z.string().trim().max(120).default(''),
  household: z.string().trim().max(80).default(''),
  cooking: z.string().trim().max(60).default(''),
  grams: z.number().finite().min(1).max(3000),
  gramsLow: z.number().finite().min(1).max(3000).optional(),
  gramsHigh: z.number().finite().min(1).max(3000).optional(),
  volumeCm3: z.number().finite().min(0).max(10000).nullable().optional(),
  estimatedDepthCm: z.number().finite().min(0).max(50).nullable().optional(),
  scaleReference: z.string().trim().max(120).nullable().optional(),
  confidence: z.number().finite().min(0).max(1).default(0.5),
  per100g: per100gSchema,
}).transform((item) => ({
  ...item,
  databaseQuery: item.databaseQuery || item.name,
  gramsLow: Math.min(item.gramsLow ?? item.grams, item.grams),
  gramsHigh: Math.max(item.gramsHigh ?? item.grams, item.grams),
}));

const resultSchema = z.object({
  isFood: z.boolean(),
  dishName: z.string().trim().max(160).default(''),
  confidence: z.number().finite().min(0).max(1),
  items: z.array(itemSchema).max(20).default([]),
  glycemicIndex: z.number().finite().min(0).max(110).nullable().default(null),
  allergens: z.array(z.string().trim().max(60)).max(20).default([]),
  notes: z.string().trim().max(400).default(''),
});

const NUM = { type: 'NUMBER' };
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['isFood', 'confidence', 'items'],
  properties: {
    isFood: { type: 'BOOLEAN' },
    dishName: { type: 'STRING' },
    confidence: NUM,
    glycemicIndex: { type: 'NUMBER', nullable: true },
    allergens: { type: 'ARRAY', items: { type: 'STRING' } },
    notes: { type: 'STRING' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['name', 'foodType', 'databaseQuery', 'grams', 'gramsLow', 'gramsHigh', 'household', 'confidence', 'per100g'],
        properties: {
          name: { type: 'STRING' }, foodType: { type: 'STRING', enum: FOOD_TYPES }, databaseQuery: { type: 'STRING' }, household: { type: 'STRING' }, cooking: { type: 'STRING' },
          grams: NUM, gramsLow: NUM, gramsHigh: NUM, confidence: NUM,
          volumeCm3: { type: 'NUMBER', nullable: true },
          estimatedDepthCm: { type: 'NUMBER', nullable: true },
          scaleReference: { type: 'STRING', nullable: true },
          per100g: {
            type: 'OBJECT',
            required: ['calories', 'proteinG', 'carbsG', 'fatG'],
            properties: { calories: NUM, proteinG: NUM, carbsG: NUM, fatG: NUM, fiberG: NUM, sugarG: NUM, sodiumMg: NUM },
          },
        },
      },
    },
  },
};

// No example values appear here on purpose: a model that is unsure must not copy one.
const PROMPT = `You are a careful dietitian's assistant for a diabetes and blood-pressure care app.
Identify every food and drink visible in the image and estimate how much of each is there.

For each separate food or drink give:
- name: what it is, as specifically as you can see (for example the cut of meat, the type of rice or bread, the cooking method).
- foodType: one of protein (meat, fish, egg, legumes, tofu, paneer), grain_starch (rice, bread, roti, pasta, potato, oats), vegetable, fruit, dairy, fat_oil (oil, butter, nuts, fatty sauces), sweet_dessert, beverage, mixed_dish (a prepared dish you could not split, such as curry, biryani or soup), other.
- databaseQuery: a short generic English name that a food-composition database would use, including the form it is eaten in (for example "rice, white, cooked" or "oats, rolled, cooked"). Do not put "or" alternatives, brand names or dish names here; split a mixed dish into its main components if you can.
- grams: your best estimate of the weight eaten, from visible evidence only. Use reference objects in the image: the plate (a dinner plate is about 26 cm across), a bowl/katori (~12 to 15 cm across), cutlery, cups, hands. Think about depth and height of the food, not just the area it covers.
- gramsLow and gramsHigh: an honest range around that estimate. Make it wider when the portion is hard to judge (deep bowls, food piled up, hidden layers).
- household: the portion in everyday terms (for example "1 cup", "2 slices", "1 medium bowl").
- cooking: the cooking method if it matters (boiled, grilled, deep fried, raw, roasted, soaked), and whether added oil, butter, cocoa or sauce is visible.
- confidence: from 0 to 1, how sure you are of what the food is and of its weight. Use less than 0.5 for sauces, mixed or covered dishes and unclear portions.
- per100g: calories, protein, carbohydrate, fat, fibre, sugar (grams) and sodium (mg) per 100 g of that food as eaten. Never output brewed-drink calories (< 25 kcal per 100 g) for solid foods, cereals, oats, grains, powders or thick porridge.

Portion method (do this for every item before you answer):
1. Look closely at grain/flake/chunk texture and cooking container: never mistake cooked/soaked oats, chocolate oats, granola, muesli, ragi malt, poha, upma, or dark curry in a bowl for ground coffee powder or non-food.
2. Find a size reference in the picture (plate, bowl, spoon, cup, hand, packaging) and estimate its real size.
3. Estimate the food's footprint and its height or depth against that reference.
4. Convert to weight using the food's real density (seeds, nuts and dry foods are dense and light in volume; cooked rice, oats, porridge and curry hold water; leafy vegetables are very light). A small bowl or a handful of nuts or seeds is usually 15 to 40 g, not 100 g.
5. Never default to a standard serving. Two different photos must give different weights if the amounts differ.
6. Give the same weight a dietitian would get from a kitchen scale, and use a wide gramsLow to gramsHigh range when you cannot tell.

Rules:
- If the image does not clearly show food or drink, set isFood to false and items to an empty list.
- Do not invent items you cannot see, and do not add items to make a typical meal. Do not merge different foods into one entry.
- Count visible added fat such as oil sheen, butter, cheese or creamy sauce; do not ignore it.
- glycemicIndex is an estimate for the whole meal, or null if you cannot tell.
- allergens lists common allergens you believe are present (milk, egg, peanut, tree nut, soy, wheat or gluten, fish, shellfish, sesame).
- dishName is a short friendly name for the whole meal, at most 5 words and under 40 characters (for example the main food), with no list in brackets. Item names are also short and plain.
- notes: one sentence on what limits your certainty.
Reply with JSON only.`;

const textPrompt = (description) => `${PROMPT}

There is no image. Work from this description written by the user (use any amounts they give; otherwise assume one ordinary adult serving), and lower the confidence because no photo was seen:
"${description}"`;

const build3dPromptSuffix = (geometry3d) => {
  if (!geometry3d) return '';
  const vesselLine = geometry3d.estimatedFootprintCm2 != null
    ? `, cameraPerspective=${geometry3d.cameraAngleHint} (foreshortening ${geometry3d.foreshorteningRatio}), priorFootprint=${geometry3d.estimatedFootprintCm2} cm², meanHeight=${geometry3d.meanHeightCm} cm, peakHeight=${geometry3d.peakHeightCm} cm, priorVolume=${geometry3d.estimatedVolumeCm3} cm³`
    : '';
  return `\n\nMeasured 3D Depth-Relief Geometry:\n- Elevated food coverage ${geometry3d.plateCoveragePercent}%, center-to-rim elevation ratio ${geometry3d.centerPeakRatio}, profile=${geometry3d.estimatedProfile}${vesselLine}.\n- Volumetric calibration workflow: identify the plate/bowl/cup/spoon diameter in real cm first, compute each food item's occupied surface area (cm²) corrected for perspective foreshortening, multiply by estimated food height/depth in cm (estimatedDepthCm) and mound fill factor (~0.65–0.85) to compute volumeCm3, and multiply by cooked bulk density (g/cm³, e.g. steamed rice ~0.78, curry/soup ~0.95, grilled meat ~1.02, leafy veg ~0.35) to compute grams and scaleReference.`;
};

const LIVE_FALLBACK_CHAIN = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.1-flash-lite', 'gemini-3-flash-preview'];

/**
 * Estimates the contents and 3D volumetric weight of a meal from a photo + 3D geometry cues with Google Gemini.
 * It never invents a result: with no key, or when all models fail, it throws so the caller can say so.
 */
export class FoodVisionClient {
  constructor({
    apiKey = process.env.GEMINI_API_KEY || '',
    model = process.env.GEMINI_VISION_MODEL || 'gemini-3.5-flash-lite',
    fallbackModel = undefined,
    thinkingLevel = process.env.GEMINI_VISION_THINKING || '',
    baseUrl = process.env.GEMINI_BASE_URL || DEFAULT_BASE_URL,
    timeoutMs = Number(process.env.GEMINI_VISION_TIMEOUT_MS || process.env.GEMINI_TIMEOUT_MS || 12_000),
    fetchImpl = fetch,
  } = {}) {
    this.apiKey = apiKey;
    this.model = model;
    this.baseUrl = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.fallbackModel = fallbackModel !== undefined
      ? fallbackModel
      : (this.baseUrl === DEFAULT_BASE_URL && fetchImpl === fetch
        ? (model === 'gemini-3.5-flash-lite' ? 'gemini-flash-lite-latest' : 'gemini-3.5-flash-lite')
        : '');
    this.useLiveChain = fallbackModel === undefined && this.baseUrl === DEFAULT_BASE_URL && fetchImpl === fetch;
    this.thinkingLevel = thinkingLevel;
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
  }

  #candidateModels() {
    const base = [this.model, ...(this.fallbackModel ? [this.fallbackModel] : [])];
    if (this.useLiveChain) {
      for (const m of LIVE_FALLBACK_CHAIN) base.push(m);
    }
    return [...new Set(base.filter(Boolean))];
  }

  get configured() {
    return Boolean(this.apiKey);
  }

  async #callModel(modelName, parts, includeThinking) {
    return this.fetch(`${this.baseUrl.replace(/\/models$/, '')}/models/${modelName}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 8192,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
          ...(includeThinking && this.thinkingLevel ? { thinkingConfig: { thinkingLevel: this.thinkingLevel } } : {}),
        },
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  async analyze({ buffer = null, mimeType = 'image/jpeg', description = '', depthMap = null }) {
    if (!this.configured) {
      throw new ApplicationError('Meal photo analysis is not set up on this server', 503, 'vision_unavailable');
    }
    const promptText = (description
      ? `${PROMPT}\n\nThe person says this photo shows (trust it for what the food is, but still judge the amount from the photo): "${String(description).slice(0, 300)}"`
      : PROMPT) + build3dPromptSuffix(depthMap?.geometry3d);

    const parts = buffer
      ? [
          { inline_data: { mime_type: mimeType, data: buffer.toString('base64') } },
          { text: promptText },
        ]
      : [{ text: textPrompt(description) }];

    const models = this.#candidateModels();
    let response = null;
    let usedModel = this.model;
    let lastErr = null;

    for (let i = 0; i < models.length; i += 1) {
      const m = models[i];
      usedModel = m;
      try {
        response = await this.#callModel(m, parts, i === 0);
        if (!response.ok && i === 0 && this.thinkingLevel && response.status === 400) {
          response = await this.#callModel(m, parts, false);
        }
        if (response.ok) break;
        const retryable = [400, 404, 429, 500, 502, 503].includes(response.status);
        if (!retryable || i === models.length - 1) break;
        logger.warn('[food-vision] retrying next model', { failed: m, status: response.status, next: models[i + 1] });
        if (response.status === 503) await new Promise((r) => setTimeout(r, 300));
      } catch (err) {
        lastErr = err;
        response = null;
        if (i === models.length - 1) break;
        logger.warn('[food-vision] model timed out/failed, trying next', { failed: m, error: err.name, next: models[i + 1] });
      }
    }

    if (!response) {
      logger.warn('[food-vision] request failed across models', { error: lastErr?.name, models });
      throw new ApplicationError('The analysis service did not answer in time. Try again', 504, 'vision_timeout');
    }
    if (response.status === 429) throw new ApplicationError('The analysis service is busy. Try again in a minute', 503, 'vision_busy');
    if (!response.ok) {
      logger.warn('[food-vision] upstream error', { status: response.status, model: usedModel });
      throw new ApplicationError('The analysis service could not process that photo', 502, 'vision_failed');
    }

    let body = await response.json().catch(() => null);
    let candidate = body?.candidates?.[0];
    let text = candidate?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    if (!text && models.length > 1) {
      const retryModel = models.find((m) => m !== usedModel) || models[1];
      try {
        const retryRes = await this.#callModel(retryModel, parts, false);
        if (retryRes.ok) {
          body = await retryRes.json().catch(() => null);
          candidate = body?.candidates?.[0];
          text = candidate?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
        }
      } catch { /* fall through */ }
    }
    if (!text) throw new ApplicationError('The analysis service returned no answer', 502, 'vision_failed');
    let parsed;
    try {
      parsed = resultSchema.parse(JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim()));
    } catch {
      throw new ApplicationError('The analysis service returned an unreadable answer', 502, 'vision_invalid');
    }
    return parsed;
  }
}
