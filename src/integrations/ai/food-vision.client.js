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
- databaseQuery: a short generic English name that a food-composition database would use, including the form it is eaten in (for example "rice, white, cooked" or "egg, whole, fried"). Do not use brand or dish names here; split a mixed dish into its main components if you can.
- grams: your best estimate of the weight eaten, from visible evidence only. Use reference objects in the image: the plate (a dinner plate is about 26 cm across), cutlery, cups, bowls, hands. Think about depth and height of the food, not just the area it covers.
- gramsLow and gramsHigh: an honest range around that estimate. Make it wider when the portion is hard to judge (deep bowls, food piled up, hidden layers).
- household: the portion in everyday terms (for example "1 cup", "2 slices", "1 medium piece").
- cooking: the cooking method if it matters (boiled, grilled, deep fried, raw), and whether added oil, butter or sauce is visible.
- confidence: from 0 to 1, how sure you are of what the food is and of its weight. Use less than 0.5 for sauces, mixed or covered dishes and unclear portions.
- per100g: calories, protein, carbohydrate, fat, fibre, sugar (grams) and sodium (mg) per 100 g of that food as eaten. This is only a fallback if the database has no match.

Portion method (do this for every item before you answer):
1. Find a size reference in the picture (plate, bowl, spoon, cup, hand, packaging) and estimate its real size.
2. Estimate the food's footprint and its height or depth against that reference.
3. Convert to weight using the food's real density (seeds, nuts and dry foods are dense and light in volume; cooked rice and curry hold water; leafy vegetables are very light). A small bowl or a handful of nuts or seeds is usually 15 to 40 g, not 100 g.
4. Never default to a standard serving. Two different photos must give different weights if the amounts differ.
5. Give the same weight a dietitian would get from a kitchen scale, and use a wide gramsLow to gramsHigh range when you cannot tell.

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

/**
 * Estimates the contents of a meal from a photo (or a text description) with Google Gemini.
 * It never invents a result: with no key, or when the model fails, it throws so the caller can say so.
 */
export class FoodVisionClient {
  constructor({
    apiKey = process.env.GEMINI_API_KEY || '',
    model = process.env.GEMINI_VISION_MODEL || 'gemini-3.5-flash',
    thinkingLevel = process.env.GEMINI_VISION_THINKING || 'low',
    baseUrl = process.env.GEMINI_BASE_URL || DEFAULT_BASE_URL,
    timeoutMs = Number(process.env.GEMINI_VISION_TIMEOUT_MS || 60_000),
    fetchImpl = fetch,
  } = {}) {
    this.apiKey = apiKey;
    this.model = model;
    this.thinkingLevel = thinkingLevel;
    this.baseUrl = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
  }

  get configured() {
    return Boolean(this.apiKey);
  }

  async analyze({ buffer = null, mimeType = 'image/jpeg', description = '' }) {
    if (!this.configured) {
      throw new ApplicationError('Meal photo analysis is not set up on this server', 503, 'vision_unavailable');
    }
    const parts = buffer
      ? [{ inline_data: { mime_type: mimeType, data: buffer.toString('base64') } }, { text: description ? `${PROMPT}

The person says this photo shows (trust it for what the food is, but still judge the amount from the photo): "${String(description).slice(0, 300)}"` : PROMPT }]
      : [{ text: textPrompt(description) }];

    let response;
    try {
      response = await this.fetch(`${this.baseUrl.replace(/\/models$/, '')}/models/${this.model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.1, maxOutputTokens: 8192, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA,
            ...(this.thinkingLevel ? { thinkingConfig: { thinkingLevel: this.thinkingLevel } } : {}),
          },
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      logger.warn('[food-vision] request failed', { error: err.name });
      throw new ApplicationError('The analysis service did not answer in time. Try again', 504, 'vision_timeout');
    }
    if (response.status === 429) throw new ApplicationError('The analysis service is busy. Try again in a minute', 503, 'vision_busy');
    if (!response.ok) {
      logger.warn('[food-vision] upstream error', { status: response.status });
      throw new ApplicationError('The analysis service could not process that photo', 502, 'vision_failed');
    }

    const body = await response.json().catch(() => null);
    const candidate = body?.candidates?.[0];
    const text = candidate?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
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
