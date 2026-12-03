import { z } from 'zod';
import { ApplicationError } from '../../errors/application-error.js';
import { logger } from '../../logger.js';

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const MEAL_RULES = ['with_food', 'before_meal', 'after_meal', 'empty_stomach', 'none'];
const FORMS = ['tablet', 'capsule', 'injection', 'drops', 'syrup', 'inhaler', 'cream', 'other'];

const medicineSchema = z.object({
  name: z.string().trim().min(1).max(120),
  strengthValue: z.number().finite().min(0).max(100000).nullable().default(null),
  strengthUnit: z.string().trim().max(12).default(''),
  form: z.enum(FORMS).catch('other').default('other'),
  quantity: z.number().finite().min(0).max(10000).nullable().default(null),
  typicalPackSize: z.number().finite().min(1).max(10000).nullable().default(null),
  timesPerDay: z.number().finite().min(0).max(6).nullable().default(null),
  durationDays: z.number().int().min(1).max(365).nullable().default(null),
  mealRule: z.enum(MEAL_RULES).catch('none').default('none'),
  purpose: z.string().trim().max(120).default(''),
  expiryMonth: z.number().int().min(1).max(12).nullable().default(null),
  expiryYear: z.number().int().min(2000).max(2100).nullable().default(null),
  confidence: z.number().finite().min(0).max(1).default(0.5),
});

const resultSchema = z.object({
  isMedicine: z.boolean(),
  medicines: z.array(medicineSchema).max(15).default([]),
  notes: z.string().trim().max(400).default(''),
});

const NUM = { type: 'NUMBER', nullable: true };
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['isMedicine', 'medicines'],
  properties: {
    isMedicine: { type: 'BOOLEAN' },
    notes: { type: 'STRING' },
    medicines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['name', 'form', 'mealRule', 'confidence'],
        properties: {
          name: { type: 'STRING' },
          strengthValue: NUM,
          strengthUnit: { type: 'STRING' },
          form: { type: 'STRING', enum: FORMS },
          quantity: NUM,
          typicalPackSize: NUM,
          timesPerDay: NUM,
          durationDays: { type: 'INTEGER', nullable: true },
          mealRule: { type: 'STRING', enum: MEAL_RULES },
          purpose: { type: 'STRING' },
          expiryMonth: { type: 'INTEGER', nullable: true },
          expiryYear: { type: 'INTEGER', nullable: true },
          confidence: { type: 'NUMBER' },
        },
      },
    },
  },
};

// Only what is printed may be reported: an unreadable field is null, never a guess.
const PROMPT = `You read photos and scans of medicine packaging, pharmacy labels and doctor prescriptions for an older person's medicine-tracking app.
List every separate medicine you can see, and for each give:
- name: the brand or generic name as printed (not the manufacturer, pharmacy or doctor).
- strengthValue and strengthUnit: the strength per tablet or dose as printed (the number, and mg, mcg, g, ml or IU). null and an empty string if not printed.
- form: tablet, capsule, injection, drops, syrup, inhaler, cream, or other.
- quantity: how many tablets, capsules or doses are in this pack or were prescribed (for example "10 tablets", "strip of 15", "30 tablets"). null if not printed. If the pack shows both a strip size and a number of strips, multiply them.
- typicalPackSize: the number of tablets or capsules a pharmacy normally sells in one strip or pack of exactly this medicine and strength (for example a standard strip). Fill it from your knowledge even when nothing is printed; null only for liquids, creams or when you truly do not know. This is an estimate, quantity is the printed fact.
- timesPerDay: how many times a day it is taken according to the printed directions (1-0-1 means 2, 1-1-1 means 3, "twice daily" means 2). null if not printed.
- mealRule: with_food, before_meal, after_meal, empty_stomach, or none when the directions do not say.
- purpose: what it is for, only if printed. Otherwise an empty string.
- expiryMonth and expiryYear: the expiry date if printed, else null.
- confidence: 0 to 1, how sure you are of the name and strength.
Rules: if the image shows no medicine, set isMedicine to false and medicines to an empty list. Never invent a medicine, strength, count or direction that is not visible. notes: one short sentence about anything unreadable.
Reply with JSON only.`;

const LOOKUP_SCHEMA = {
  type: 'OBJECT',
  required: ['known', 'packSize'],
  properties: { known: { type: 'BOOLEAN' }, packSize: { type: 'NUMBER', nullable: true }, note: { type: 'STRING' } },
};
const lookupSchema = z.object({
  known: z.boolean(),
  packSize: z.number().finite().min(1).max(10000).nullable().default(null),
  note: z.string().trim().max(200).default(''),
});

/** Reads a medicine photo or prescription PDF with Google Gemini. It throws rather than guessing. */
export class MedicineVisionClient {
  constructor({
    apiKey = process.env.GEMINI_API_KEY || '',
    model = process.env.GEMINI_VISION_MODEL || 'gemini-flash-lite-latest',
    baseUrl = process.env.GEMINI_BASE_URL || DEFAULT_BASE_URL,
    timeoutMs = Number(process.env.GEMINI_VISION_TIMEOUT_MS || 60_000),
    fetchImpl = fetch,
  } = {}) {
    this.apiKey = apiKey;
    this.model = model;
    this.baseUrl = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
  }

  get configured() {
    return Boolean(this.apiKey);
  }

  /** Without a photo: how many tablets one normal pack of this medicine holds (an estimate, labelled as one). */
  async packSize({ name, dose = '', form = 'tablet' }) {
    if (!this.configured) throw new ApplicationError('Automatic pack lookup is unavailable right now. Please enter the pack count manually.', 503, 'vision_unavailable');
    const prompt = `A pharmacy sells "${String(name).slice(0, 80)} ${String(dose).slice(0, 40)}" (${form}). How many ${form}s does one normal retail strip or pack of exactly this medicine and strength hold? Answer with the most common pack size in Indian pharmacies (e.g. 10 or 15). If it is a liquid bottle or cream tube, give total ml/g pack size or set known to false if truly unknown. note: one short sentence. Reply with JSON only.`;
    const packModel = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let response;
      try {
        response = await this.fetch(`${this.baseUrl.replace(/\/models$/, '')}/models/${packModel}:generateContent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0, maxOutputTokens: 512, responseMimeType: 'application/json', responseSchema: LOOKUP_SCHEMA },
          }),
          signal: AbortSignal.timeout(Math.min(this.timeoutMs, 15_000)),
        });
      } catch (e) {
        lastErr = e;
        if (attempt === 0) { await new Promise((r) => setTimeout(r, 800)); continue; }
        throw new ApplicationError('The lookup service did not answer in time', 504, 'vision_timeout');
      }
      if (!response.ok) {
        if ((response.status === 429 || response.status === 503) && attempt === 0) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        throw new ApplicationError('The lookup service could not answer', 502, 'vision_failed');
      }
      const body = await response.json().catch(() => null);
      const text = body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      try {
        return lookupSchema.parse(JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim()));
      } catch {
        lastErr = new Error('unreadable');
      }
    }
    throw new ApplicationError('The lookup service returned an unreadable answer', 502, 'vision_invalid');
  }

  async analyze({ buffer, mimeType = 'image/jpeg' }) {
    if (!this.configured) throw new ApplicationError('Automatic medicine strip reading is unavailable right now. Please type the medicine name in Care.', 503, 'vision_unavailable');
    const send = () => this.fetch(`${this.baseUrl.replace(/\/models$/, '')}/models/${this.model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ inline_data: { mime_type: mimeType, data: buffer.toString('base64') } }, { text: PROMPT }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 4096, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA },
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    let response;
    try {
      response = await send();
      // Google sometimes answers "busy" for a moment: try once more before giving up
      if (response.status === 503) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        response = await send();
      }
    } catch (err) {
      logger.warn('[medicine-vision] request failed', { error: err.name });
      throw new ApplicationError('The reading service did not answer in time. Try again', 504, 'vision_timeout');
    }
    if (response.status === 429) throw new ApplicationError('The reading service is busy. Try again in a minute', 503, 'vision_busy');
    if (!response.ok) {
      logger.warn('[medicine-vision] upstream error', { status: response.status });
      throw new ApplicationError('The reading service could not process that file', 502, 'vision_failed');
    }
    const body = await response.json().catch(() => null);
    const text = body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    if (!text) throw new ApplicationError('The reading service returned no answer', 502, 'vision_failed');
    try {
      return resultSchema.parse(JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim()));
    } catch {
      throw new ApplicationError('The reading service returned an unreadable answer', 502, 'vision_invalid');
    }
  }
}
