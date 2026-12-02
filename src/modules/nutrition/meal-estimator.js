import { round1 } from '../../util/text.js';
import { lookupIndianFood } from '../../integrations/food/indian-foods.js';

const FIELDS = ['calories', 'proteinG', 'carbsG', 'fatG', 'fiberG', 'sugarG', 'sodiumMg'];

// A database entry whose energy density is far from what the model saw is probably the wrong food
// ("idli" matched to "rice cake"), so it is not trusted over the visual estimate.
const PLAUSIBLE_RATIO = { min: 0.5, max: 2 };

const FRACTIONS = { '\u00bc': 0.25, '\u00bd': 0.5, '\u00be': 0.75 };

// Typical cooked bulk density (g / cm³) per foodType used to cross-check 3D volume estimates.
export const BULK_DENSITY_G_PER_CM3 = Object.freeze({
  protein: 1.02,
  grain_starch: 0.78,
  vegetable: 0.52,
  fruit: 0.75,
  dairy: 0.98,
  fat_oil: 0.88,
  sweet_dessert: 0.85,
  beverage: 1.0,
  mixed_dish: 0.92,
  other: 0.85,
});

function calibratePortionGrams(item) {
  const rawGrams = Math.round(item.grams);
  if (item.volumeCm3 == null || item.volumeCm3 <= 0) {
    return { grams: rawGrams, volumetricGrams: null, densityGPerCm3: null };
  }
  const foodType = item.foodType ?? 'other';
  const expectedDensity = BULK_DENSITY_G_PER_CM3[foodType] ?? BULK_DENSITY_G_PER_CM3.other;
  const volumetricGrams = Math.max(5, Math.round(item.volumeCm3 * expectedDensity));
  // Guard only extreme volume-to-mass contradictions while preserving valid lightweight items (leafy greens, puffs).
  const minBound = Math.max(5, Math.round(volumetricGrams * 0.35));
  const maxBound = Math.min(3000, Math.round(volumetricGrams * 2.4));
  const clampedGrams = rawGrams < minBound
    ? Math.round((rawGrams + volumetricGrams) / 2)
    : rawGrams > maxBound
      ? Math.round((rawGrams + volumetricGrams) / 2)
      : rawGrams;
  const densityGPerCm3 = Math.round((clampedGrams / item.volumeCm3) * 100) / 100;
  return { grams: clampedGrams, volumetricGrams, densityGPerCm3 };
}

/**
 * What one serving of a food weighs, from the household measure the model gave ("2 pieces", "1.5 cups", "3/4 cup")
 * and the estimated weight. "2 pieces" at 220 g is 110 g per piece. If no amount can be read, one serving is the whole portion.
 */
export function servingFrom(household, grams) {
  const text = String(household ?? '').trim().toLowerCase();
  // Tried in this order: "3/4", then "1.5" / "2-3" / "1 1/2", then a single fraction character.
  const match = text.match(/^(\d)\s*\/\s*(\d)|^(\d+(?:\.\d+)?)(?:\s*-\s*\d+(?:\.\d+)?)?(?:\s+(\d)\s*\/\s*(\d))?|^([\u00bc\u00bd\u00be])/);
  let quantity = null;
  if (match) {
    if (match[6]) quantity = FRACTIONS[match[6]];
    else if (match[1] && Number(match[2])) quantity = Number(match[1]) / Number(match[2]);
    else if (match[3]) quantity = Number(match[3]) + (match[4] && Number(match[5]) ? Number(match[4]) / Number(match[5]) : 0);
  }
  const unit = text.replace(match?.[0] ?? '', '').replace(/\(.*?\)/g, '').trim().replace(/s$/, '').replace(/\s+/g, ' ');
  if (!quantity || quantity <= 0 || !unit) return { servingGrams: Math.max(5, Math.round(grams)), servingLabel: 'serving', servings: 1 };
  return { servingGrams: Math.max(5, Math.round(grams / quantity)), servingLabel: unit.slice(0, 30), servings: Math.round(quantity * 100) / 100 };
}

export const atWeight = (per100g, grams) => Object.fromEntries(FIELDS.map((field) => [
  field, field === 'calories' || field === 'sodiumMg' ? Math.round((per100g[field] * grams) / 100) : round1((per100g[field] * grams) / 100),
]));

export function sumNutrition(parts) {
  const total = Object.fromEntries(FIELDS.map((f) => [f, 0]));
  for (const part of parts) for (const f of FIELDS) total[f] += part[f] ?? 0;
  return {
    calories: Math.round(total.calories), proteinG: round1(total.proteinG), carbsG: round1(total.carbsG), fatG: round1(total.fatG),
    fiberG: round1(total.fiberG), sugarG: round1(total.sugarG), sodiumMg: Math.round(total.sodiumMg),
  };
}

function trustworthy(match, estimate) {
  if (!match) return false;
  if (!estimate?.calories || estimate.calories < 15 || !match.per100g.calories) return true; // trust USDA when AI estimate is blank or near-zero
  const ratio = match.per100g.calories / estimate.calories;
  return ratio >= PLAUSIBLE_RATIO.min && ratio <= PLAUSIBLE_RATIO.max;
}

function normalizeFallbackPer100g(per100g, foodType) {
  if (!per100g) return per100g;
  const macroKcal = Math.round(4 * (per100g.proteinG ?? 0) + 4 * (per100g.carbsG ?? 0) + 9 * (per100g.fatG ?? 0));
  if (foodType !== 'beverage' && per100g.calories < 15 && macroKcal >= 20) {
    return { ...per100g, calories: macroKcal };
  }
  return per100g;
}

/**
 * Turns what the vision model saw (foods and weights) into numbers.
 * Nutrition per 100 g comes from the food database whenever a close, plausible entry exists; the model's own
 * per-100 g guess is only a fallback and is labelled as one. Weight is the main remaining uncertainty,
 * so the totals also carry a low-high range from the model's weight ranges.
 */
export async function estimateMeal(items, database) {
  const resolved = await Promise.all(items.map(async (item) => {
    const indianCandidate = database
      ? (lookupIndianFood(item.name) || lookupIndianFood(item.databaseQuery))
      : null;
    const usdaMatch = (!database || (indianCandidate && indianCandidate.score >= 0.9))
      ? null
      : await database.lookup(item.databaseQuery).catch(() => null);
    const useUsda = trustworthy(usdaMatch, item.per100g);
    const preferIndian = Boolean(indianCandidate) && (!useUsda || (indianCandidate.score >= 0.85 && indianCandidate.score > (usdaMatch?.score ?? 0.6)));
    const indianMatch = preferIndian ? indianCandidate : null;
    const useDatabase = Boolean(indianMatch) || useUsda;
    const activeMatch = indianMatch || usdaMatch;
    const per100g = useDatabase ? activeMatch.per100g : normalizeFallbackPer100g(item.per100g, item.foodType);
    const portion = calibratePortionGrams(item);
    return {
      name: item.name,
      foodType: item.foodType ?? 'other',
      household: item.household || null,
      ...servingFrom(item.household, portion.grams),
      cooking: item.cooking || null,
      grams: portion.grams,
      gramsRange: [Math.round(item.gramsLow), Math.round(item.gramsHigh)],
      ...(item.volumeCm3 != null ? { volumeCm3: Math.round(item.volumeCm3) } : {}),
      ...(portion.volumetricGrams != null ? { volumetricGrams: portion.volumetricGrams } : {}),
      ...(portion.densityGPerCm3 != null ? { densityGPerCm3: portion.densityGPerCm3 } : {}),
      ...(item.estimatedDepthCm != null ? { estimatedDepthCm: Math.round(item.estimatedDepthCm * 10) / 10 } : {}),
      ...(item.scaleReference ? { scaleReference: item.scaleReference } : {}),
      confidence: Math.round(item.confidence * 100) / 100,
      source: indianMatch
        ? { type: 'indian_food_db', description: indianMatch.description, dataType: indianMatch.dataType }
        : useUsda
          ? { type: 'usda', fdcId: usdaMatch.fdcId, description: usdaMatch.description, dataType: usdaMatch.dataType }
          : { type: 'ai_estimate', note: usdaMatch ? 'The closest database entry did not look like the same food' : 'No close match in the food database' },
      per100g,
      nutrition: atWeight(per100g, portion.grams),
      low: atWeight(per100g, item.gramsLow),
      high: atWeight(per100g, item.gramsHigh),
    };
  }));

  const nutrition = sumNutrition(resolved.map((i) => i.nutrition));
  const totalWeightG = Math.round(resolved.reduce((sum, i) => sum + (i.grams || 0), 0));
  const totalKcal = nutrition.calories || 1;
  const fromDatabase = resolved.filter((i) => i.source.type === 'usda' || i.source.type === 'indian_food_db');
  const coverage = Math.round((fromDatabase.reduce((sum, i) => sum + i.nutrition.calories, 0) / totalKcal) * 100);
  const lowestConfidence = Math.min(...resolved.map((i) => i.confidence), 1);
  const weightSpread = nutrition.calories > 0
    ? (sumNutrition(resolved.map((i) => i.high)).calories - sumNutrition(resolved.map((i) => i.low)).calories) / nutrition.calories
    : 0;

  const level = coverage >= 80 && lowestConfidence >= 0.6 && weightSpread <= 0.5 ? 'high'
    : coverage >= 50 && lowestConfidence >= 0.4 ? 'medium' : 'low';

  // Share of the meal's calories by type of food, largest first.
  const byType = new Map();
  for (const item of resolved) byType.set(item.foodType, (byType.get(item.foodType) ?? 0) + item.nutrition.calories);
  const composition = [...byType.entries()]
    .map(([type, calories]) => ({ type, calories, percent: Math.round((calories / totalKcal) * 100) }))
    .sort((a, b) => b.calories - a.calories);

  return {
    items: resolved.map(({ low, high, ...item }) => item),
    composition,
    totalWeightG,
    nutrition,
    range: { calories: [sumNutrition(resolved.map((i) => i.low)).calories, sumNutrition(resolved.map((i) => i.high)).calories] },
    reliability: {
      level,
      databaseCoveragePercent: coverage,
      foodsFromDatabase: fromDatabase.length,
      foodsTotal: resolved.length,
      note: `${fromDatabase.length} of ${resolved.length} foods matched to USDA data${fromDatabase.some((i) => i.source.type === 'indian_food_db') ? ' / Indian DB' : ''}${fromDatabase.length < resolved.length ? '; the rest use the AI estimate' : ''}. Weights are estimated from the photo, so check them.`,
    },
  };
}
