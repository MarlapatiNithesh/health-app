export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'];
export const ML_PER_GLASS = 250;
const NUMBER = String.raw`(\d{1,5}(?:[.,]\d{1,2})?)`;

/** Breakfast until 11:00, lunch until 16:00, dinner until 21:30, otherwise a snack. */
export function mealTypeForTime(hour, minute = 0) {
  const t = hour * 60 + minute;
  if (t < 11 * 60) return 'breakfast';
  if (t < 16 * 60) return 'lunch';
  if (t < 21 * 60 + 30) return 'dinner';
  return 'snack';
}

/** Standard glycaemic-index bands: 55 or less is low, 56 to 69 medium, 70 or more high. */
export function glycemicLabel(gi) {
  if (gi == null) return null;
  if (gi <= 55) return 'Low';
  if (gi <= 69) return 'Medium';
  return 'High';
}

const num = (text, patterns) => {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return Number(match[1].replace(',', '.'));
  }
  return null;
};

/**
 * Reads a nutrition-facts label from OCR text. Only values that are actually printed are returned;
 * a field that cannot be found is null so the app can ask the member instead of guessing.
 */
export function parseNutritionLabel(rawText) {
  const text = String(rawText ?? '').replace(/[|]/g, ' ').replace(/\s+/g, ' ');
  const grams = (name) => [new RegExp(String.raw`${name}[^0-9]{0,20}${NUMBER}\s*g\b`, 'i')];
  const parsed = {
    calories: num(text, [
      new RegExp(String.raw`calories[^0-9]{0,12}${NUMBER}`, 'i'),
      new RegExp(String.raw`${NUMBER}\s*kcal`, 'i'),
      new RegExp(String.raw`energy[^0-9]{0,12}${NUMBER}\s*kcal`, 'i'),
    ]),
    proteinG: num(text, grams('protein')),
    carbsG: num(text, [...grams('total carbohydrates?'), ...grams('carbohydrates?'), ...grams('carbs')]),
    fatG: num(text, [...grams('total fat'), ...grams('fat')]),
    fiberG: num(text, [...grams('(?:dietary )?fib(?:re|er)')]),
    sugarG: num(text, [...grams('total sugars?'), ...grams('sugars?')]),
    sodiumMg: num(text, [new RegExp(String.raw`sodium[^0-9]{0,12}${NUMBER}\s*mg`, 'i')]),
  };
  const found = Object.values(parsed).filter((value) => value != null).length;
  return { ...parsed, fieldsFound: found, complete: parsed.calories != null };
}

export function sumMeals(meals) {
  const total = { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0, sugarG: 0, sodiumMg: 0 };
  for (const meal of meals) {
    total.calories += meal.calories; total.proteinG += meal.proteinG; total.carbsG += meal.carbsG;
    total.fatG += meal.fatG; total.fiberG += meal.fiberG; total.sugarG += meal.sugarG; total.sodiumMg += meal.sodiumMg;
  }
  for (const key of Object.keys(total)) total[key] = Math.round(total[key] * 10) / 10;
  return total;
}

/** Calorie-weighted glycaemic index of the meals that have one; null when none do. */
export function dayGlycemicIndex(meals) {
  const rated = meals.filter((meal) => meal.glycemicIndex != null && meal.calories > 0);
  if (rated.length === 0) return null;
  const weight = rated.reduce((sum, meal) => sum + meal.calories, 0);
  return Math.round(rated.reduce((sum, meal) => sum + meal.glycemicIndex * meal.calories, 0) / weight);
}

/** Percent of a target, whole number, null when there is no target. */
export const percentOf = (value, target) => (target > 0 ? Math.round((value / target) * 100) : null);


/**
 * Short, plain-language notes about a meal for the person eating it. The limits are common healthy-eating
 * guide values (not medical advice) and lean cautious for people managing blood sugar or blood pressure.
 */
export function mealHighlights(nutrition, { calorieTarget = null } = {}) {
  const notes = [];
  const add = (tone, text) => notes.push({ tone, text });
  const { calories, proteinG, carbsG, fatG, fiberG, sugarG, sodiumMg, glycemicIndex } = nutrition;

  if (glycemicIndex != null) {
    if (glycemicIndex <= 55) add('good', `Low glycaemic index (${glycemicIndex}): gentle on blood sugar`);
    else if (glycemicIndex <= 69) add('info', `Medium glycaemic index (${glycemicIndex})`);
    else add('watch', `High glycaemic index (${glycemicIndex}): can raise blood sugar quickly`);
  }
  if (carbsG >= 60) add('watch', `High in carbohydrates (${Math.round(carbsG)} g): count it in your carb budget`);
  if (sugarG >= 25) add('watch', `High in sugar (${Math.round(sugarG)} g)`);
  else if (sugarG <= 5 && calories >= 100) add('good', `Low in sugar (${Math.round(sugarG)} g)`);
  if (sodiumMg >= 800) add('watch', `High in salt (${Math.round(sodiumMg)} mg): worth watching if you have high blood pressure`);
  if (proteinG >= 20) add('good', `Good source of protein (${Math.round(proteinG)} g)`);
  if (fiberG >= 5) add('good', `Good source of fibre (${Math.round(fiberG)} g)`);
  if (fatG >= 35) add('watch', `High in fat (${Math.round(fatG)} g)`);
  const share = percentOf(calories, calorieTarget);
  if (share != null) add('info', `About ${share}% of your ${calorieTarget} kcal daily goal`);
  return notes;
}
