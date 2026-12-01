import { logger } from '../../logger.js';

const BASE_URL = 'https://api.nal.usda.gov/fdc/v1';
const DATA_TYPES = ['Foundation', 'SR Legacy', 'Survey (FNDDS)'];
const DAY_MS = 24 * 3_600_000;

// FoodData Central nutrient ids. Energy has several ids depending on the data type.
const N = { kcal: [1008, 2047, 2048], protein: [1003], fat: [1004], carbs: [1005], fiber: [1079, 1291], sugar: [2000], sodium: [1093] };
const STOP = new Set(['and', 'with', 'of', 'the', 'a', 'in', 'or', 'raw', 'fresh', 'plain']);

// Word forms that mean a different (usually much denser or less common) food unless the query asked for them.


const stem = (t) => {
  if (t.length > 5 && t.endsWith('ed')) return t.slice(0, -2);
  if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3);
  if (t.length > 3 && t.endsWith('s')) return t.slice(0, -1);
  return t;
};
const UNWANTED = new Set(['glutinous', 'flour', 'bran', 'infant', 'baby', 'dehydrated', 'powder', 'powdered', 'dry', 'uncooked', 'imitation', 'substitute', 'supplement', 'formula'].map(stem));
const tokens = (text) => String(text).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
  .filter((t) => t && !STOP.has(t)).map(stem);

const pick = (nutrients, ids) => {
  for (const id of ids) {
    const found = nutrients.find((x) => x.nutrientId === id && typeof x.value === 'number');
    if (found) return found.value;
  }
  return null;
};
const round1 = (value) => Math.round(value * 10) / 10;

/** Per-100 g values from a FoodData Central search hit. Energy is derived from the macros only when the record has none. */
export function per100gFrom(food) {
  const list = food.foodNutrients ?? [];
  const protein = pick(list, N.protein); const fat = pick(list, N.fat); const carbs = pick(list, N.carbs);
  let calories = pick(list, N.kcal);
  if (calories == null && protein != null && fat != null && carbs != null) calories = 4 * protein + 4 * carbs + 9 * fat;
  if (calories == null || protein == null || fat == null || carbs == null) return null;
  return {
    calories: Math.round(calories), proteinG: round1(protein), carbsG: round1(carbs), fatG: round1(fat),
    fiberG: round1(pick(list, N.fiber) ?? 0), sugarG: round1(pick(list, N.sugar) ?? 0), sodiumMg: Math.round(pick(list, N.sodium) ?? 0),
  };
}

/**
 * How well a database entry's name fits what was asked for: the share of the asked-for words it contains.
 * "rice, white, cooked" matches "Rice, white, medium-grain, cooked" fully but "Rice flour, white" only partly.
 */
export function matchScore(query, description) {
  const wanted = tokens(query);
  if (wanted.length === 0) return 0;
  const have = new Set(tokens(description));
  const hits = wanted.filter((t) => have.has(t)).length;
  const extras = [...have].filter((t) => !wanted.includes(t));
  const unwanted = extras.filter((t) => UNWANTED.has(t)).length;
  return hits / wanted.length - Math.min(0.2, extras.length * 0.02) - unwanted * 0.3;
}

/** USDA FoodData Central: a public, curated food-composition database. Results are cached; failures return null, never a guess. */
export class UsdaFoodDatabase {
  constructor({ apiKey = process.env.USDA_API_KEY || 'DEMO_KEY', fetchImpl = fetch, timeoutMs = 9000, retryDelayMs = 350, now = () => Date.now() } = {}) {
    this.apiKey = apiKey;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.retryDelayMs = retryDelayMs;
    this.now = now;
    this.cache = new Map();
    this.usingDemoKey = apiKey === 'DEMO_KEY';
  }

  async #search(query, pageSize) {
    const key = `${pageSize}:${query.toLowerCase()}`;
    const hit = this.cache.get(key);
    if (hit && hit.at > this.now() - DAY_MS) return hit.foods;

    const url = `${BASE_URL}/foods/search?${new URLSearchParams({ query, pageSize: String(pageSize), dataType: DATA_TYPES.join(','), api_key: this.apiKey })}`;
    // The service sometimes answers with a gateway error page for a valid request, so a failure is retried.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0 && this.retryDelayMs) await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * attempt));
      try {
        const response = await this.fetch(url, { signal: AbortSignal.timeout(this.timeoutMs), headers: { accept: 'application/json' } });
        if (response.status === 403 || response.status === 401) { logger.warn('[usda] the API key was rejected'); return null; }
        if (!response.ok) continue;
        const body = await response.json();
        const foods = Array.isArray(body?.foods) ? body.foods : [];
        this.cache.set(key, { foods, at: this.now() });
        return foods;
      } catch (err) {
        if (attempt === 2) logger.warn('[usda] lookup failed', { error: err.name });
      }
    }
    return null;
  }

  /**
   * Best database entry for a food name, or null if none is a close enough match (or the service is down).
   * @returns {Promise<{per100g, fdcId, description, dataType, score}|null>}
   */
  async lookup(query, { minScore = 0.6 } = {}) {
    const clean = String(query ?? '').trim().slice(0, 120);
    if (!clean) return null;
    // The database ranks plain words better than comma-separated phrases or "or" alternatives, so simplified forms are also tried.
    const noParens = clean.replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
    const firstOption = noParens.split(/\bor\b/i)[0]?.trim() || noParens;
    const variants = [...new Set([
      clean,
      clean.replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim(),
      firstOption.replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim(),
    ].filter(Boolean))];
    let unavailable = true;
    for (const variant of variants) {
      const foods = await this.#search(variant, 12);
      if (!foods) continue;
      unavailable = false;
      const ranked = foods
        .map((food) => ({ food, per100g: per100gFrom(food), score: matchScore(clean, food.description) }))
        .filter((c) => c.per100g && c.score >= minScore)
        // Curated entries first when two names fit equally well.
        .sort((a, b) => (b.score + (b.food.dataType === 'Survey (FNDDS)' ? 0 : 0.03)) - (a.score + (a.food.dataType === 'Survey (FNDDS)' ? 0 : 0.03)));
      const best = ranked[0];
      if (best) return { per100g: best.per100g, fdcId: best.food.fdcId, description: best.food.description, dataType: best.food.dataType, score: Math.round(best.score * 100) / 100 };
    }
    return unavailable ? null : null;
  }

  /** For the "add a food" search box. Returns null when the database is unavailable. */
  async search(query, limit = 8) {
    const clean = String(query ?? '').trim().slice(0, 80);
    if (clean.length < 2) return [];
    const foods = await this.#search(clean, Math.min(15, Math.max(limit, 10)));
    if (!foods) return null;
    return foods.map((food) => ({ food, per100g: per100gFrom(food) })).filter((c) => c.per100g).slice(0, limit)
      .map(({ food, per100g }) => ({ fdcId: food.fdcId, name: food.description, dataType: food.dataType, brand: food.brandOwner ?? null, per100g }));
  }
}
