import { ApplicationError } from '../../errors/application-error.js';
import { ML_PER_GLASS } from '../../constants/vitals.js';
import {
  dayGlycemicIndex, glycemicLabel, mealTypeForTime, parseNutritionLabel, mealHighlights, percentOf, sumMeals,
} from '../../domain/nutrition.js';
import { assessImageQuality } from '../../domain/image-quality.js';
import { reconstructMeal3DDepth } from '../../domain/image-depth-3d.js';
import { buildPersonalizedDietPlan, evaluateFoodForMember, normalizeActivityLevel } from '../../domain/diet-plan.js';
import {
  DIET_CATEGORIES, DIETARY_PREFERENCES, THERAPEUTIC_DIET_MAP, listTherapeuticDietSummaries,
} from '../../domain/therapeutic-diets.js';
import { DEFAULT_MEAL_WINDOWS } from '../alarm/alarm.service.js';
import { lookupIndianFood, searchIndianFoods } from '../../integrations/food/indian-foods.js';
import { analyzeMealPhotoInWorker } from '../../workers/worker.js';
import { logger } from '../../logger.js';
import { atWeight, estimateMeal, sumNutrition } from './meal-estimator.js';
import { addDays, friendlyDayLabel, localDate, localTime, weekdayShort } from '../../util/time.js';
import { round1 } from '../../util/text.js';

const MEAL_WORDS = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack', other: 'Other' };
const notFound = () => new ApplicationError('Meal not found', 404, 'not_found');

/** Looks a product up on Open Food Facts (public, free). Returns null when the code is unknown. */
export async function lookupOpenFoodFacts(code, fetchImpl = fetch) {
  const url = `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,brands,serving_size,ingredients_text,allergens_tags,nutriments`;
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'FitSure/1.0' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new ApplicationError('Product database is unavailable', 503, 'upstream_unavailable');
  const body = await response.json();
  return body?.status === 1 ? body.product : null;
}

export class NutritionService {
  constructor({
    nutritionRepo, vitalsRepo, taskRepo = null, settingsService, recognizeText, lookupProduct = lookupOpenFoodFacts,
    foodVision = null, foodDatabase = null, notificationRepo = null, notificationService = null, now = () => new Date(),
  }) {
    this.repo = nutritionRepo;
    this.vitalsRepo = vitalsRepo;
    this.taskRepo = taskRepo;
    this.settings = settingsService;
    this.recognizeText = recognizeText;
    this.lookupProduct = lookupProduct;
    this.foodVision = foodVision;
    this.foodDatabase = foodDatabase;
    this.notificationRepo = notificationRepo;
    this.notificationService = notificationService;
    this.now = now;
  }

  async #context(memberId, date) {
    const { timeZone } = await this.settings.load(memberId);
    return { timeZone, date: date ?? localDate(timeZone, this.now()) };
  }

  async getDay(memberId, requestedDate) {
    const { timeZone, date } = await this.#context(memberId, requestedDate);
    const [meals, profile, totals, glucose, manualGlucose, dietInputs] = await Promise.all([
      this.repo.listMealsForDate(memberId, date),
      this.repo.getProfile(memberId),
      this.vitalsRepo.getDayTotalsForMetrics(memberId, date, ['hydration']),
      this.vitalsRepo.getLatest(memberId, ['blood_glucose'], { source: 'device' }),
      this.vitalsRepo.getLatest(memberId, ['blood_glucose'], { source: 'manual' }),
      this.repo.getMemberDietInputs?.(memberId).catch(() => null),
    ]);
    const latestGlucose = (glucose.get('blood_glucose') ?? manualGlucose?.get('blood_glucose')) ?? null;

    const dietPlan = buildPersonalizedDietPlan({
      member: dietInputs?.member ?? {},
      profile,
      conditions: dietInputs?.conditions ?? [],
      medications: dietInputs?.medications ?? [],
      allergies: dietInputs?.allergies ?? [],
      mealWindows: { ...DEFAULT_MEAL_WINDOWS, ...(dietInputs?.member?.mealWindows ?? {}) },
      now: this.now(),
    });

    const total = sumMeals(meals);
    const hasStoredMacros = profile?.macroTargets && Object.keys(profile.macroTargets).length > 0;
    const target = (profile?.targetMode === 'preset' ? dietPlan.calorieTarget : (profile?.calorieTarget ?? dietPlan.calorieTarget)) ?? null;
    const resolvedMacros = (profile?.targetMode === 'preset' ? dietPlan.macroTargets : (hasStoredMacros ? profile.macroTargets : dietPlan.macroTargets)) ?? {};
    const gi = dayGlycemicIndex(meals);
    const waterGlasses = round1((totals.hydration ?? 0) / ML_PER_GLASS);
    const macro = (grams, key) => {
      const tg = resolvedMacros?.[key] ?? null;
      return {
        grams,
        targetGrams: tg,
        remainingGrams: tg == null ? null : Math.max(0, Math.round(tg - grams)),
      };
    };

    const proteinLeftG = resolvedMacros?.proteinG != null ? Math.max(0, Math.round(resolvedMacros.proteinG - total.proteinG)) : null;
    const carbsLeftG = resolvedMacros?.carbsG != null ? Math.max(0, Math.round(resolvedMacros.carbsG - total.carbsG)) : null;
    const fatLeftG = resolvedMacros?.fatG != null ? Math.max(0, Math.round(resolvedMacros.fatG - total.fatG)) : null;
    const fiberLeftG = resolvedMacros?.fiberG != null ? Math.max(0, Math.round(resolvedMacros.fiberG - total.fiberG)) : null;
    const caloriesLeft = target == null ? null : Math.max(0, Math.round(target - total.calories));
    const waterMl = Math.round(totals.hydration ?? 0);
    const waterTargetMl = dietPlan.waterTargetMl ?? ((dietPlan.waterTargetGlasses ?? 8) * ML_PER_GLASS);
    const waterLeftMl = Math.max(0, waterTargetMl - waterMl);

    return {
      date,
      timeZone,
      energy: {
        consumedKcal: total.calories,
        targetKcal: target,
        remainingKcal: caloriesLeft,
        percent: percentOf(total.calories, target),
      },
      macros: {
        carbs: macro(total.carbsG, 'carbsG'), protein: macro(total.proteinG, 'proteinG'),
        fat: macro(total.fatG, 'fatG'), fiber: macro(total.fiberG, 'fiberG'),
      },
      sugarG: total.sugarG,
      sugarMaxG: dietPlan.sugarMaxG,
      sodium: { consumedMg: total.sodiumMg, maxMg: dietPlan.sodiumMaxMg },
      water: {
        glasses: waterGlasses, targetGlasses: dietPlan.waterTargetGlasses ?? 8, ml: waterMl,
        targetMl: waterTargetMl, remainingMl: waterLeftMl,
        glassSizeMl: ML_PER_GLASS,
      },
      dietPlan: {
        ...dietPlan,
        shortfall: {
          caloriesLeft,
          proteinLeftG,
          carbsLeftG,
          fatLeftG,
          fiberLeftG,
          waterLeftMl,
          sugarOverG: Math.max(0, Math.round((total.sugarG ?? 0) - dietPlan.sugarMaxG)),
          sodiumOverMg: Math.max(0, Math.round((total.sodiumMg ?? 0) - dietPlan.sodiumMaxMg)),
        },
      },
      glycemic: gi == null ? null : { index: gi, label: glycemicLabel(gi), note: `${glycemicLabel(gi)} glycaemic load across logged meals` },
      glucose: latestGlucose && { value: latestGlucose.value, unit: latestGlucose.unit, recordedAt: latestGlucose.recordedAt },
      sections: ['breakfast', 'lunch', 'snack', 'dinner'].map((mealType) => {
        const list = meals.filter((meal) => meal.mealType === mealType);
        const sum = sumMeals(list);
        return {
          mealType, calories: sum.calories, proteinG: sum.proteinG, carbsG: sum.carbsG, fatG: sum.fatG,
          shareOfDayPercent: percentOf(sum.calories, total.calories), meals: list,
        };
      }),
      mealCount: meals.length,
      allergies: profile?.allergies ?? [],
    };
  }

  async logMeal(memberId, body) {
    const { timeZone } = await this.#context(memberId);
    const loggedAt = body.loggedAt ?? this.now();
    if (loggedAt.getTime() > this.now().getTime() + 5 * 60_000) {
      throw new ApplicationError('A meal cannot be logged in the future', 422, 'invalid_input');
    }
    const forDate = localDate(timeZone, loggedAt);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(loggedAt));
    const minute = Number(new Intl.DateTimeFormat('en-GB', { timeZone, minute: '2-digit' }).format(loggedAt));
    const meal = await this.repo.createMeal(memberId, {
      ...body, loggedAt, forDate, mealType: body.mealType ?? mealTypeForTime(hour, minute),
    });
    const [, day] = await Promise.all([
      this.taskRepo
        ? this.taskRepo.markMealCompletedForDate(memberId, forDate, meal.mealType, loggedAt).catch(() => {})
        : Promise.resolve(),
      this.getDay(memberId, forDate),
    ]);
    const allergyWarnings = await this.#allergyWarnings(memberId, body, '', { allergies: day.allergies });
    const dietWarnings = evaluateFoodForMember(body, day.dietPlan);
    const warnings = [...allergyWarnings, ...dietWarnings];

    if (this.notificationRepo && (allergyWarnings.length > 0 || dietWarnings.length > 0)) {
      try {
        const created = await this.notificationRepo.createNotification({
          memberId,
          category: 'nutrition_reminder',
          priority: allergyWarnings.length > 0 ? 'high' : 'normal',
          title: allergyWarnings.length > 0 ? `⚠️ Allergy Alert: ${meal.title}` : `🥗 Diet Check: ${meal.title}`,
          body: warnings[0].message,
          actionLabel: 'View Meals',
          sourceType: 'diet_guard',
          sourceRefId: meal.id,
          idempotencyKey: `diet_meal_warn_${meal.id}`,
          metadata: { type: 'diet_warning', mealId: meal.id, warnings },
        });
        if (created) await this.notificationService?.enqueue?.(created.id).catch(() => {});
      } catch {}
    }

    if (this.notificationRepo && day.energy?.targetKcal) {
      this.#notifyDailyGoalStatus(memberId, day).catch(() => {});
    }

    return {
      meal,
      day: { energy: day.energy, mealCount: day.mealCount, dietPlan: day.dietPlan },
      warnings,
    };
  }

  async #notifyDailyGoalStatus(memberId, day) {
    const target = day.energy?.targetKcal;
    const consumed = day.energy?.consumedKcal ?? 0;
    const sf = day.dietPlan?.shortfall ?? {};
    if (target && consumed >= target * 0.85 && consumed <= target * 1.15) {
      const created = await this.notificationRepo.createNotification({
        memberId,
        category: 'goal_achievement',
        priority: 'normal',
        title: '🎯 Daily Diet Target Reached!',
        body: `Great job! You logged ${Math.round(consumed)} of ${target} kcal (${Math.round(day.macros?.protein?.grams ?? 0)}g protein).`,
        actionLabel: 'View Meals',
        sourceType: 'diet_goal',
        idempotencyKey: `diet_goal_hit_${memberId}_${day.date}`,
        metadata: { currentCalories: consumed, targetCalories: target },
      });
      if (created) await this.notificationService?.enqueue?.(created.id).catch(() => {});
    } else if (sf.sugarOverG > 0 || sf.sodiumOverMg > 0) {
      const msg = sf.sugarOverG > 0
        ? `Sugar is ${sf.sugarOverG}g over your ${day.sugarMaxG}g daily limit. Choose high-fibre whole foods for your next meal.`
        : `Sodium is ${sf.sodiumOverMg}mg over your ${day.dietPlan.sodiumMaxMg}mg daily limit.`;
      const created = await this.notificationRepo.createNotification({
        memberId,
        category: 'nutrition_reminder',
        priority: 'high',
        title: '⚠️ Daily Nutrition Limit Watch',
        body: msg,
        actionLabel: 'View Meals',
        sourceType: 'diet_goal',
        idempotencyKey: `diet_excess_${memberId}_${day.date}_${sf.sugarOverG > 0 ? 'sugar' : 'sodium'}`,
        metadata: { shortfall: sf },
      });
      if (created) await this.notificationService?.enqueue?.(created.id).catch(() => {});
    }
  }

  async #allergyWarnings(memberId, body, extraText = '', profile = null) {
    const loaded = profile ?? await this.repo.getProfile(memberId);
    const haystack = `${body.title ?? ''} ${(body.items ?? []).map((i) => i.name).join(' ')} ${extraText}`.toLowerCase();
    return (loaded?.allergies ?? []).filter((allergen) => haystack.includes(allergen.toLowerCase()))
      .map((allergen) => ({ kind: 'allergy', allergen, message: `Contains or mentions ${allergen}, which you excluded` }));
  }

  async updateMeal(memberId, id, patch) {
    const meal = await this.repo.updateMeal(memberId, id, patch);
    if (!meal) throw notFound();
    const day = await this.getDay(memberId, meal.forDate).catch(() => null);
    if (this.notificationRepo && day?.energy?.targetKcal) {
      this.#notifyDailyGoalStatus(memberId, day).catch(() => {});
    }
    return {
      meal,
      ...(day ? { day: { energy: day.energy, mealCount: day.mealCount, dietPlan: day.dietPlan } } : {}),
    };
  }

  async deleteMeal(memberId, id) {
    const existing = await this.repo.getMeal(memberId, id);
    if (!existing || !(await this.repo.removeMeal(memberId, id))) throw notFound();
    const day = await this.getDay(memberId, existing.forDate).catch(() => null);
    return {
      id,
      deleted: true,
      ...(day ? { day: { energy: day.energy, mealCount: day.mealCount, dietPlan: day.dietPlan } } : {}),
    };
  }

  async logWater(memberId, { glasses, ml, recordedAt }) {
    const { timeZone } = await this.#context(memberId);
    const amount = ml ?? Math.round(glasses * ML_PER_GLASS);
    const at = recordedAt ?? this.now();
    if (at.getTime() > this.now().getTime() + 5 * 60_000) {
      throw new ApplicationError('Water cannot be logged in the future', 422, 'invalid_input');
    }
    await this.vitalsRepo.insertReadings(memberId, [{
      metric: 'hydration', value: amount, unit: 'ml', recordedAt: at, localDate: localDate(timeZone, at),
    }]);
    const day = await this.getDay(memberId, localDate(timeZone, at));
    return { water: day.water };
  }

  /** Reads a printed nutrition-facts label from a photo. It reports what is printed and never guesses the rest. */
  async scanLabel(memberId, buffer) {
    if (!this.recognizeText) throw new ApplicationError('Label scanning is not configured', 503, 'ocr_unavailable');
    let text;
    try {
      text = await this.recognizeText(buffer);
    } catch {
      throw new ApplicationError('The photo could not be read', 422, 'unreadable_image');
    }
    const nutrition = parseNutritionLabel(text);
    const warnings = await this.#allergyWarnings(memberId, {}, text);
    return {
      status: nutrition.complete ? 'needs_review' : 'unreadable',
      message: nutrition.complete
        ? 'Check the values against the label, then log the meal.'
        : 'No calories were found. Retake the photo of the nutrition facts, or enter the values by hand.',
      nutrition, warnings, source: 'label_scan',
    };
  }

  /**
   * Meal photo: first judges the picture itself (light, focus, size) and refuses a bad one with advice;
   * then builds a 2.5D/3D topographic depth-relief map and sends both RGB + 3D relief to Gemini Vision.
   */
  async scanPhoto(memberId, buffer, mimeType = 'image/jpeg', hint = '') {
    let quality;
    let depthResult;
    try {
      const processed = await analyzeMealPhotoInWorker(buffer);
      quality = processed.quality;
      depthResult = processed.depthResult;
    } catch (err) {
      logger.warn('[nutrition] worker photo analysis fallback to inline', { err: err?.message });
      quality = await assessImageQuality(buffer);
      depthResult = quality?.ok ? await reconstructMeal3DDepth(buffer) : null;
    }

    if (!quality.ok) {
      return {
        status: 'poor_quality', quality,
        message: `Please retake the photo. ${quality.tips[0]}`,
        source: 'food_photo',
      };
    }

    const cleanHint = String(hint || '').trim();
    if (!this.foodVision?.configured && cleanHint) {
      return this.#estimateFromTextLocally(memberId, cleanHint, quality, 'food_photo');
    }

    let result;
    try {
      result = await this.#vision({
        buffer: depthResult?.normalizedBuffer || buffer,
        mimeType: depthResult?.normalizedBuffer ? 'image/jpeg' : mimeType,
        description: hint,
        depthMap: depthResult
          ? { buffer: depthResult.depthBuffer, mimeType: depthResult.depthMimeType, geometry3d: depthResult.geometry3d }
          : null,
      });
    } catch (err) {
      if (cleanHint) {
        logger.warn('[nutrition] Vision failed with dishHint; falling back to local nutrition lookup', { err: err?.message });
        return this.#estimateFromTextLocally(memberId, cleanHint, quality, 'food_photo');
      }
      throw err;
    }
    return this.#photoResponse(
      memberId,
      result,
      quality,
      'photo',
      depthResult?.geometry3d ? { ...depthResult.geometry3d, method: 'monocular_topographic_relief' } : null,
    );
  }

  /** No photo: estimate from the user's own description. Always labelled lower confidence. */
  async analyzeDishText(memberId, hint = '') {
    const clean = String(hint || '').trim().slice(0, 300);
    if (!clean) throw new ApplicationError('Describe the meal or attach a photo', 400, 'invalid_input');
    if (this.foodVision?.configured) {
      try {
        const result = await this.#vision({ description: clean });
        return this.#photoResponse(memberId, { ...result, confidence: Math.min(result.confidence, 0.6) }, null, 'description');
      } catch (err) {
        logger.warn('[nutrition] Vision dish text fallback to database', { err: err?.message });
      }
    }
    return this.#estimateFromTextLocally(memberId, clean, null, 'description');
  }

  async #estimateFromTextLocally(memberId, text, quality = null, basis = 'description') {
    const COMMON_FOODS = [
      { re: /\bpumpkin\s*seeds?\b/i, name: 'Pumpkin seeds', query: 'pumpkin seeds', foodType: 'protein', servingGrams: 30, per100g: { calories: 559, proteinG: 30.2, carbsG: 10.7, fatG: 49.0, fiberG: 6.0, sugarG: 1.4, sodiumMg: 7 } },
      { re: /\bsunflower\s*seeds?\b/i, name: 'Sunflower seeds', query: 'sunflower seeds', foodType: 'protein', servingGrams: 30, per100g: { calories: 584, proteinG: 20.8, carbsG: 20.0, fatG: 51.5, fiberG: 8.6, sugarG: 2.6, sodiumMg: 9 } },
      { re: /\bchia\s*seeds?\b/i, name: 'Chia seeds', query: 'chia seeds', foodType: 'protein', servingGrams: 20, per100g: { calories: 486, proteinG: 16.5, carbsG: 42.1, fatG: 30.7, fiberG: 34.4, sugarG: 0, sodiumMg: 16 } },
      { re: /\bflax\s*seeds?\b/i, name: 'Flax seeds', query: 'flaxseed', foodType: 'protein', servingGrams: 15, per100g: { calories: 534, proteinG: 18.3, carbsG: 28.9, fatG: 42.2, fiberG: 27.3, sugarG: 1.6, sodiumMg: 30 } },
      { re: /\balmonds?\b/i, name: 'Almonds', query: 'almonds', foodType: 'protein', servingGrams: 28, per100g: { calories: 579, proteinG: 21.2, carbsG: 21.6, fatG: 49.9, fiberG: 12.5, sugarG: 4.4, sodiumMg: 1 } },
      { re: /\bwalnuts?\b/i, name: 'Walnuts', query: 'walnuts', foodType: 'protein', servingGrams: 28, per100g: { calories: 654, proteinG: 15.2, carbsG: 13.7, fatG: 65.2, fiberG: 6.7, sugarG: 2.6, sodiumMg: 2 } },
      { re: /\bboiled\s+eggs?\b|\beggs?\b/i, name: 'Boiled eggs', query: 'boiled egg', foodType: 'protein', servingGrams: 50, per100g: { calories: 155, proteinG: 12.6, carbsG: 1.1, fatG: 10.6, fiberG: 0, sugarG: 1.1, sodiumMg: 124 } },
      { re: /\boats\b|\boatmeal\b/i, name: 'Oats bowl', query: 'oatmeal cooked', foodType: 'grain_starch', servingGrams: 200, per100g: { calories: 71, proteinG: 2.5, carbsG: 12.0, fatG: 1.5, fiberG: 1.7, sugarG: 0.3, sodiumMg: 49 } },
      { re: /\bbanana\b/i, name: 'Banana', query: 'banana', foodType: 'fruit', servingGrams: 118, per100g: { calories: 89, proteinG: 1.1, carbsG: 22.8, fatG: 0.3, fiberG: 2.6, sugarG: 12.2, sodiumMg: 1 } },
      { re: /\bapple\b/i, name: 'Apple', query: 'apple', foodType: 'fruit', servingGrams: 180, per100g: { calories: 52, proteinG: 0.3, carbsG: 13.8, fatG: 0.2, fiberG: 2.4, sugarG: 10.4, sodiumMg: 1 } },
    ];
    const UNIT_GRAMS = { g: 1, gm: 1, gram: 1, grams: 1, ml: 1, bowl: 120, bowls: 120, cup: 140, cups: 140, glass: 240, tbsp: 15, tablespoon: 15, tsp: 5, teaspoon: 5, handful: 30 };

    const clauses = String(text || '')
      .split(/[,;+&]|\band\b/i)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
      .slice(0, 6);

    const parsedItems = [];
    for (const rawClause of clauses.length ? clauses : [String(text || '').trim()]) {
      let cleanName = rawClause;
      let explicitGrams = null;
      let count = 1;
      let household = '1 serving';

      const gMatch = rawClause.match(/\b(\d+(?:\.\d+)?)\s*(g|gm|grams?|ml)\b/i);
      if (gMatch) {
        explicitGrams = Math.max(5, Math.min(2000, Math.round(Number(gMatch[1]))));
        household = `${explicitGrams} ${gMatch[2]}`;
        cleanName = rawClause.replace(gMatch[0], ' ');
      } else {
        const uMatch = rawClause.match(/\b(\d+(?:\.\d+)?)\s*(small|medium|large)?\s*(bowl|bowls|cup|cups|glass|tbsp|tablespoon|tsp|teaspoon|handful|piece|pieces|slice|slices)\b/i);
        if (uMatch) {
          count = Math.max(0.25, Math.min(20, Number(uMatch[1])));
          const sizeFactor = uMatch[2]?.toLowerCase() === 'small' ? 0.65 : uMatch[2]?.toLowerCase() === 'large' ? 1.4 : 1;
          const unitKey = uMatch[3].toLowerCase();
          if (UNIT_GRAMS[unitKey]) {
            explicitGrams = Math.max(5, Math.round(count * UNIT_GRAMS[unitKey] * sizeFactor));
          }
          household = uMatch[0].trim();
          cleanName = rawClause.replace(uMatch[0], ' ');
        } else {
          const leadNum = rawClause.match(/^(\d+(?:\.\d+)?)\s+(.+)$/);
          if (leadNum) {
            count = Math.max(0.25, Math.min(20, Number(leadNum[1])));
            household = `${leadNum[1]} serving${count > 1 ? 's' : ''}`;
            cleanName = leadNum[2];
          }
        }
      }

      cleanName = cleanName.replace(/^(?:of|with|a|an|some|small|medium|large)\s+/i, '').replace(/\s+/g, ' ').trim();
      if (!cleanName) cleanName = rawClause.trim();

      const indianCandidate = lookupIndianFood(cleanName);
      const commonHit = COMMON_FOODS.find((c) => c.re.test(cleanName) || c.re.test(rawClause));
      const usdaMatch = (!indianCandidate && this.foodDatabase)
        ? await this.foodDatabase.lookup(cleanName, { minScore: 0.45 }).catch(() => null)
        : null;

      const hit = indianCandidate || commonHit || usdaMatch;
      const servingG = indianCandidate?.servingGrams || commonHit?.servingGrams || 100;
      const grams = explicitGrams || Math.max(10, Math.round(count * servingG));
      const foodType = commonHit?.foodType
        || (/rice|roti|chapati|bread|oat|idli|dosa|poha|upma/i.test(cleanName) ? 'grain_starch'
          : /dal|egg|chicken|fish|paneer|seed|nut|almond|soy|sprout/i.test(cleanName) ? 'protein'
            : /salad|veg|sabzi|palak|spinach|gourd|bhindi/i.test(cleanName) ? 'vegetable'
              : /fruit|apple|banana|mango|papaya/i.test(cleanName) ? 'fruit'
                : /milk|curd|yogurt|lassi|buttermilk/i.test(cleanName) ? 'dairy'
                  : 'mixed_dish');

      parsedItems.push({
        name: commonHit?.name || indianCandidate?.description || usdaMatch?.description || cleanName,
        databaseQuery: commonHit?.query || cleanName,
        grams,
        household,
        foodType,
        per100g: hit?.per100g || { calories: 145, proteinG: 4.5, carbsG: 18, fatG: 5, fiberG: 2.5, sugarG: 2, sodiumMg: 120 },
      });
    }

    const dishName = parsedItems.map((i) => i.name).join(', ').slice(0, 80) || String(text).trim().slice(0, 80);
    return this.#photoResponse(
      memberId,
      { isFood: true, dishName, confidence: 0.65, items: parsedItems, allergens: [], glycemicIndex: null },
      quality,
      basis,
      null,
    );
  }

  async #vision(input) {
    if (!this.foodVision?.configured) {
      throw new ApplicationError('Type what you ate below or scan the nutrition label to calculate calories.', 503, 'vision_unavailable');
    }
    return this.foodVision.analyze(input);
  }

  async #photoResponse(memberId, result, quality, basis, depth3d = null) {
    if (!result.isFood || result.items.length === 0) {
      return {
        status: 'not_food', quality, source: 'food_photo',
        message: 'No food was found in the picture. Point the camera at the plate and try again.',
      };
    }
    const meal = await estimateMeal(result.items, this.foodDatabase);
    const nutrition = { ...meal.nutrition, glycemicIndex: result.glycemicIndex == null ? null : Math.round(result.glycemicIndex) };
    const [profile, dietInputs] = await Promise.all([
      this.repo.getProfile(memberId),
      this.repo.getMemberDietInputs?.(memberId).catch(() => null),
    ]);
    const dietPlan = buildPersonalizedDietPlan({
      member: dietInputs?.member ?? {},
      profile,
      conditions: dietInputs?.conditions ?? [],
      medications: dietInputs?.medications ?? [],
      allergies: dietInputs?.allergies ?? [],
      mealWindows: { ...DEFAULT_MEAL_WINDOWS, ...(dietInputs?.member?.mealWindows ?? {}) },
      now: this.now(),
    });
    const allergyWarnings = await this.#allergyWarnings(
      memberId, { title: result.dishName, items: result.items }, result.allergens.join(' '), profile,
    );
    const dietWarnings = evaluateFoodForMember({ title: result.dishName, items: result.items, ...nutrition }, dietPlan);
    const warnings = [...allergyWarnings, ...dietWarnings];
    const lowConfidence = result.confidence < 0.5 || meal.reliability.level === 'low';
    const dishName = result.dishName || meal.items.map((i) => i.name).join(', ').slice(0, 60);
    const reliabilityText = { high: 'We are fairly confident about this meal.', medium: 'Please check the portions below.', low: 'This is a rough guess. Please check everything.' };
    return {
      status: 'needs_review',
      estimate: true,
      isEstimatedWeight: true,
      measurementBasis: 'visual_2d_estimate',
      basis,
      confidence: Math.round(result.confidence * 100) / 100,
      confidencePercent: Math.round(result.confidence * 100),
      lowConfidence,
      reliability: { ...meal.reliability, text: reliabilityText[meal.reliability.level] },
      headline: `${dishName} · about ${nutrition.calories} kcal`,
      highlights: mealHighlights(nutrition, { calorieTarget: profile?.calorieTarget ?? null }),
      message: lowConfidence
        ? 'This is a rough guess (2D photo estimate). Check each food and adjust weight in grams before logging.'
        : 'Estimated from 2D photo visual cues (not scale-measured). Check the foods and weights below before saving.',
      quality,
      depth3d: depth3d ? { ...depth3d, is2DEstimate: true, measurementBasis: '2d_visual_estimate' } : null,
      dish: { name: dishName, notes: result.notes },
      totalWeightG: meal.totalWeightG,
      items: meal.items.map((i) => ({ ...i, portionText: i.household ? `${i.household} · ${i.grams} g` : `${i.grams} g` })),
      composition: meal.composition,
      nutrition,
      range: meal.range,
      allergens: result.allergens,
      warnings,
      source: 'food_photo',
    };
  }

  /**
   * Nutrition for foods the member named or corrected: looked up by name in USDA or Indian food tables and scaled to weight.
   * A food with no close database match is returned as unmatched so the app can ask for a different name.
   */
  async calculate(memberId, foods) {
    if (!this.foodDatabase) throw new ApplicationError('The food database is not available', 503, 'database_unavailable');
    const results = await Promise.all(foods.map(async (food) => {
      const indianCandidate = lookupIndianFood(food.name);
      const usdaMatch = (indianCandidate && indianCandidate.score >= 0.9)
        ? null
        : await this.foodDatabase.lookup(food.name, { minScore: 0.5 }).catch(() => null);
      const preferIndian = Boolean(indianCandidate) && (!usdaMatch || (indianCandidate.score >= 0.85 && indianCandidate.score > (usdaMatch.score ?? 0.6)));
      const indianMatch = preferIndian ? indianCandidate : null;
      const match = indianMatch || usdaMatch;
      if (!match) return { name: food.name, grams: food.grams, matched: false };
      return {
        name: food.name, grams: food.grams, matched: true,
        source: indianMatch
          ? { type: 'indian_food_db', description: indianMatch.description, dataType: indianMatch.dataType }
          : { type: 'usda', fdcId: usdaMatch.fdcId, description: usdaMatch.description, dataType: usdaMatch.dataType },
        per100g: match.per100g, nutrition: atWeight(match.per100g, food.grams),
      };
    }));
    const warnings = await this.#allergyWarnings(memberId, { items: foods }, '');
    return {
      items: results,
      totalWeightG: Math.round(foods.reduce((s, f) => s + (Number(f.grams) || 0), 0)),
      nutrition: sumNutrition(results.filter((r) => r.matched).map((r) => r.nutrition)),
      unmatched: results.filter((r) => !r.matched).map((r) => r.name),
      warnings,
    };
  }

  async searchFoods(memberId, query = '') {
    const clean = String(query || '').trim();
    if (/^\d{8,14}$/.test(clean)) {
      try {
        const barcode = await this.scanBarcode(memberId, clean);
        const p100 = barcode.perServing || barcode.per100g || {};
        return {
          items: [{
            name: barcode.product?.name || `Barcode ${clean}`,
            brand: barcode.product?.brand || null,
            calories: Math.round(p100.calories || 0),
            proteinG: Math.round(p100.proteinG || 0),
            carbsG: Math.round(p100.carbsG || 0),
            fatG: Math.round(p100.fatG || 0),
            fiberG: Math.round(p100.fiberG || 0),
            sugarG: Math.round(p100.sugarG || 0),
            sodiumMg: Math.round(p100.sodiumMg || 0),
            glycemicIndex: 40,
            source: 'barcode',
          }],
        };
      } catch {
        return { items: [] };
      }
    }
    if (!this.foodDatabase) throw new ApplicationError('The food database is not available', 503, 'database_unavailable');
    const found = await this.foodDatabase.search(clean, 10);
    if (found === null) throw new ApplicationError('The food database did not answer. Try again in a moment', 503, 'database_unavailable');
    const usdaItems = found.map((f) => ({
      name: f.name, brand: f.brand, servingGrams: 100, ...f.per100g, per100g: f.per100g,
      source: 'usda', fdcId: f.fdcId,
    }));
    const indianItems = searchIndianFoods(clean, 6).map((f) => ({
      name: f.name, brand: f.brand, servingGrams: f.servingGrams, servingLabel: f.servingLabel,
      ...f.per100g, per100g: f.per100g, source: f.source,
    }));
    return { items: [...usdaItems, ...indianItems].slice(0, 12) };
  }

  async scanBarcode(memberId, code) {
    const product = await this.lookupProduct(code);
    if (!product) throw new ApplicationError('That barcode is not in the product database', 404, 'product_not_found');
    const n = product.nutriments ?? {};
    const per = (suffix) => ({
      calories: n[`energy-kcal_${suffix}`] ?? null, proteinG: n[`proteins_${suffix}`] ?? null, carbsG: n[`carbohydrates_${suffix}`] ?? null,
      fatG: n[`fat_${suffix}`] ?? null, fiberG: n[`fiber_${suffix}`] ?? null, sugarG: n[`sugars_${suffix}`] ?? null,
      sodiumMg: n[`sodium_${suffix}`] == null ? null : Math.round(n[`sodium_${suffix}`] * 1000),
    });
    const hasServing = n['energy-kcal_serving'] != null;
    return {
      product: { name: product.product_name ?? null, brand: product.brands ?? null, servingSize: product.serving_size ?? null },
      per100g: per('100g'),
      perServing: hasServing ? per('serving') : null,
      warnings: await this.#allergyWarnings(memberId, {}, `${product.ingredients_text ?? ''} ${(product.allergens_tags ?? []).join(' ')}`),
      source: 'barcode',
    };
  }

  /** Last `days` days ending today: calories as a share of the target, water, weight change, active minutes. */
  /** What the member ate over the last `days` days, newest day first, with water, in plain words. */
  async getHistory(memberId, days) {
    const { timeZone, date: today } = await this.#context(memberId);
    const from = addDays(today, -(days - 1));
    const [profile, meals, water] = await Promise.all([
      this.repo.getProfile(memberId),
      this.repo.listMealsInRange(memberId, from, today),
      this.vitalsRepo.getDailyTotals(memberId, from, today, 'hydration'),
    ]);

    const byDay = new Map();
    for (const meal of meals) {
      if (!byDay.has(meal.forDate)) byDay.set(meal.forDate, []);
      byDay.get(meal.forDate).push(meal);
    }
    const dayList = [...byDay.entries()].map(([date, list]) => ({
      date,
      label: friendlyDayLabel(date, today),
      calories: Math.round(list.reduce((sum, m) => sum + (m.calories ?? 0), 0)),
      waterGlasses: round1((water.get(date) ?? 0) / ML_PER_GLASS),
      meals: list.map((m) => ({
        id: m.id,
        mealType: m.mealType,
        mealLabel: MEAL_WORDS[m.mealType] ?? 'Meal',
        title: m.title,
        calories: Math.round(m.calories ?? 0),
        time: localTime(m.loggedAt, timeZone),
        notes: m.notes ?? null,
      })),
    }));
    const target = profile?.calorieTarget ?? null;
    return {
      windowDays: days,
      targetKcal: target,
      summary: {
        daysLogged: dayList.length,
        averageKcal: dayList.length ? Math.round(dayList.reduce((s, d) => s + d.calories, 0) / dayList.length) : null,
        mealCount: meals.length,
      },
      days: dayList,
    };
  }

  async getStats(memberId, days) {
    const { timeZone, date: today } = await this.#context(memberId);
    const from = addDays(today, -(days - 1));
    const [profile, calories, water, active, weight] = await Promise.all([
      this.repo.getProfile(memberId),
      this.repo.getDailyCalories(memberId, from, today),
      this.vitalsRepo.getDailyTotals(memberId, from, today, 'hydration'),
      this.vitalsRepo.getDayTotalsForMetrics(memberId, today, ['active_minutes']),
      this.#weightChange(memberId, today),
    ]);
    const target = profile?.calorieTarget ?? null;
    const series = Array.from({ length: days }, (_, i) => {
      const date = addDays(from, i);
      const kcal = calories.get(date) ?? 0;
      return {
        date,
        weekday: weekdayShort(new Date(`${date}T12:00:00Z`), 'UTC'),
        calories: Math.round(kcal),
        percentOfTarget: percentOf(kcal, target),
        waterGlasses: round1((water.get(date) ?? 0) / ML_PER_GLASS),
      };
    });
    const logged = series.filter((d) => d.calories > 0);
    return {
      days, timeZone, targetKcal: target, targetWaterGlasses: profile?.waterTargetGlasses ?? 8, series,
      averageKcal: logged.length ? Math.round(logged.reduce((s, d) => s + d.calories, 0) / logged.length) : null,
      today: series.at(-1),
      activeMinutesToday: Math.round(active.active_minutes ?? 0),
      weight,
    };
  }

  async listDietPlans(memberId) {
    const [dietInputs, profile, day] = await Promise.all([
      this.repo.getMemberDietInputs?.(memberId).catch(() => null),
      this.repo.getProfile(memberId),
      this.getDay(memberId),
    ]);
    const member = dietInputs?.member ?? {};
    const activity = normalizeActivityLevel(member.activityLevel || member.healthBaseline?.activityLevel);
    const plans = listTherapeuticDietSummaries({ member, activityFactor: activity.factor });
    return {
      categories: DIET_CATEGORIES,
      dietaryPreferences: DIETARY_PREFERENCES,
      plans,
      current: {
        targetMode: day.dietPlan?.targetMode || 'auto',
        activeDietPlanKey: day.dietPlan?.activeDietPlanKey ?? profile?.activeDietPlanKey ?? null,
        dietaryPreference: day.dietPlan?.dietaryPreference ?? profile?.dietaryPreference ?? 'veg',
        calorieTarget: day.dietPlan?.calorieTarget ?? null,
        macroTargets: day.dietPlan?.macroTargets ?? null,
        waterTargetGlasses: day.dietPlan?.waterTargetGlasses ?? 8,
        manualCalorieTarget: profile?.calorieTarget ?? null,
        manualMacroTargets: (profile?.macroTargets && Object.keys(profile.macroTargets).length > 0) ? profile.macroTargets : null,
      },
      day,
    };
  }

  async saveDietPlan(memberId, body) {
    const current = await this.repo.getProfile(memberId);
    const pref = body.dietaryPreference ?? current?.dietaryPreference ?? 'veg';

    if (body.mode === 'preset') {
      const preset = body.planKey ? THERAPEUTIC_DIET_MAP.get(body.planKey) : null;
      if (!preset) {
        throw new ApplicationError('Unknown diet plan selected', 400, 'invalid_diet_plan');
      }
      const dietInputs = await this.repo.getMemberDietInputs?.(memberId).catch(() => null);
      const member = dietInputs?.member ?? {};
      const activity = normalizeActivityLevel(member.activityLevel || member.healthBaseline?.activityLevel);
      const weightKg = member.weightKg != null ? Number(member.weightKg) : null;
      const heightCm = member.heightCm != null ? Number(member.heightCm) : null;
      const gender = String(member.gender || '').toLowerCase();
      let tdee = null;
      if (weightKg) {
        const h = heightCm || (gender === 'female' ? 160 : 172);
        const bmr = gender === 'female' ? 10 * weightKg + 6.25 * h - 150 - 161 : 10 * weightKg + 6.25 * h - 150 + 5;
        tdee = Math.round(bmr * activity.factor);
      }
      const { calorieTarget, macroTargets } = preset.computeTargets({ tdee, weightKg, gender });
      await this.repo.upsertProfile(memberId, {
        targetMode: 'preset',
        activeDietPlanKey: preset.key,
        dietaryPreference: pref,
        calorieTarget,
        macroTargets,
        waterTargetGlasses: preset.waterTargetGlasses ?? current?.waterTargetGlasses ?? 8,
      });
    } else if (body.mode === 'manual') {
      const nextMacros = body.macroTargets !== undefined
        ? (body.macroTargets ? {
          proteinG: Math.round(body.macroTargets.proteinG),
          carbsG: Math.round(body.macroTargets.carbsG),
          fatG: Math.round(body.macroTargets.fatG),
          fiberG: Math.round(body.macroTargets.fiberG ?? current?.macroTargets?.fiberG ?? 28),
        } : null)
        : (current?.macroTargets ?? null);
      const derivedKcal = nextMacros
        ? Math.round(nextMacros.proteinG * 4 + nextMacros.carbsG * 4 + nextMacros.fatG * 9)
        : null;
      const nextKcal = body.calorieTarget !== undefined
        ? body.calorieTarget
        : (current?.calorieTarget ?? derivedKcal);
      await this.repo.upsertProfile(memberId, {
        targetMode: 'manual',
        activeDietPlanKey: null,
        dietaryPreference: pref,
        calorieTarget: nextKcal,
        macroTargets: nextMacros,
        ...(body.waterTargetGlasses !== undefined ? { waterTargetGlasses: body.waterTargetGlasses } : {}),
      });
    } else {
      await this.repo.upsertProfile(memberId, {
        targetMode: 'auto',
        activeDietPlanKey: null,
        dietaryPreference: pref,
        calorieTarget: null,
        macroTargets: {},
      });
    }
    return this.listDietPlans(memberId);
  }

  async #weightChange(memberId, today) {
    const from = addDays(today, -30);
    const { first, last } = await this.vitalsRepo.getWeightChange(memberId, from, today);
    if (first == null) return null;
    return {
      currentKg: round1(last), changeKg: round1(last - first),
      changePercent: first ? round1(((last - first) / first) * 100) : null, windowDays: 30,
    };
  }
}
