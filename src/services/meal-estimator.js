const round1 = (value) => Math.round(value * 10) / 10;
const FIELDS = ['calories', 'proteinG', 'carbsG', 'fatG', 'fiberG', 'sugarG', 'sodiumMg'];

// A database entry whose energy density is far from what the model saw is probably the wrong food
// ("idli" matched to "rice cake"), so it is not trusted over the visual estimate.
const PLAUSIBLE_RATIO = { min: 0.5, max: 2 };

const FRACTIONS = { '\u00bc': 0.25, '\u00bd': 0.5, '\u00be': 0.75 };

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
  if (!estimate?.calories || !match.per100g.calories) return true; // nothing to compare against
  const ratio = match.per100g.calories / estimate.calories;
  return ratio >= PLAUSIBLE_RATIO.min && ratio <= PLAUSIBLE_RATIO.max;
}

/**
 * Turns what the vision model saw (foods and weights) into numbers.
 * Nutrition per 100 g comes from the food database whenever a close, plausible entry exists; the model's own
 * per-100 g guess is only a fallback and is labelled as one. Weight is the main remaining uncertainty,
 * so the totals also carry a low-high range from the model's weight ranges.
 */
export async function estimateMeal(items, database) {
  const resolved = await Promise.all(items.map(async (item) => {
    const match = database ? await database.lookup(item.databaseQuery).catch(() => null) : null;
    const useDatabase = trustworthy(match, item.per100g);
    const per100g = useDatabase ? match.per100g : item.per100g;
    return {
      name: item.name,
      foodType: item.foodType ?? 'other',
      household: item.household || null,
      ...servingFrom(item.household, item.grams),
      cooking: item.cooking || null,
      grams: Math.round(item.grams),
      gramsRange: [Math.round(item.gramsLow), Math.round(item.gramsHigh)],
      confidence: Math.round(item.confidence * 100) / 100,
      source: useDatabase
        ? { type: 'usda', fdcId: match.fdcId, description: match.description, dataType: match.dataType }
        : { type: 'ai_estimate', note: match ? 'The closest database entry did not look like the same food' : 'No close match in the food database' },
      per100g,
      nutrition: atWeight(per100g, item.grams),
      low: atWeight(per100g, item.gramsLow),
      high: atWeight(per100g, item.gramsHigh),
    };
  }));

  const nutrition = sumNutrition(resolved.map((i) => i.nutrition));
  const totalKcal = nutrition.calories || 1;
  const fromDatabase = resolved.filter((i) => i.source.type === 'usda');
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
    nutrition,
    range: { calories: [sumNutrition(resolved.map((i) => i.low)).calories, sumNutrition(resolved.map((i) => i.high)).calories] },
    reliability: {
      level,
      databaseCoveragePercent: coverage,
      foodsFromDatabase: fromDatabase.length,
      foodsTotal: resolved.length,
      note: `${fromDatabase.length} of ${resolved.length} foods matched to USDA data${fromDatabase.length < resolved.length ? '; the rest use the AI estimate' : ''}. Weights are estimated from the photo, so check them.`,
    },
  };
}
