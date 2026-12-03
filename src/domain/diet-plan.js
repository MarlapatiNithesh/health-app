// Personalized clinical diet plan calculation from age, weight, height, gender, goal,
// active conditions, and prescribed medicines (from clinical records / uploaded prescriptions).
import { THERAPEUTIC_DIET_MAP, buildDietTimelineRoadmap, recommendBestDietPlan } from './therapeutic-diets.js';

const GOAL_LABELS = {
  weight: 'Weight Loss',
  weight_loss: 'Weight Loss',
  weight_gain: 'Weight Gain',
  maintenance: 'Maintenance',
  metabolic: 'Blood Sugar & Metabolic Control',
  cardio: 'Heart & Blood Pressure Care',
  longevity: 'Balanced Wellness',
  balanced: 'Maintenance',
};

export const ACTIVITY_LEVELS = {
  sedentary: { key: 'sedentary', factor: 1.2, label: 'Sedentary (little or no exercise)' },
  light: { key: 'light', factor: 1.375, label: 'Lightly Active (1–3 days/week)' },
  moderate: { key: 'moderate', factor: 1.55, label: 'Moderately Active (3–5 days/week)' },
  active: { key: 'active', factor: 1.725, label: 'Active (6–7 days/week)' },
  very_active: { key: 'very_active', factor: 1.9, label: 'Very Active (intense daily activity)' },
};

const ACTIVITY_ALIASES = new Map([
  ['sedentary', 'sedentary'],
  ['light', 'light'],
  ['lightly active', 'light'],
  ['lightly_active', 'light'],
  ['moderate', 'moderate'],
  ['moderately active', 'moderate'],
  ['moderately_active', 'moderate'],
  ['active', 'active'],
  ['very_active', 'very_active'],
  ['very active', 'very_active'],
  ['athlete', 'very_active'],
]);

/** Maps raw enum or UI labels (e.g. 'Moderately Active') onto a canonical activity multiplier. */
export function normalizeActivityLevel(raw) {
  if (!raw) return ACTIVITY_LEVELS.light;
  const cleaned = String(raw).trim().toLowerCase().replace(/\s+/g, ' ');
  const key = ACTIVITY_ALIASES.get(cleaned) || ACTIVITY_ALIASES.get(cleaned.replace(/\s+/g, '_'));
  return ACTIVITY_LEVELS[key] || ACTIVITY_LEVELS.light;
}

const MEAL_SPLIT = [
  { mealType: 'breakfast', label: 'Breakfast', defaultStart: '08:00', defaultEnd: '09:30', share: 0.25 },
  { mealType: 'lunch', label: 'Lunch', defaultStart: '12:30', defaultEnd: '14:00', share: 0.35 },
  { mealType: 'snack', label: 'Evening Snack', defaultStart: '16:30', defaultEnd: '17:30', share: 0.15 },
  { mealType: 'dinner', label: 'Dinner', defaultStart: '19:30', defaultEnd: '21:00', share: 0.25 },
];

/** Splits daily calorie and macro targets across Breakfast, Lunch, Evening Snack, and Dinner. */
export function buildMealSchedule({ calorieTarget, macroTargets, mealWindows = {}, recommendedFoods = [] } = {}) {
  if (!calorieTarget) return [];
  let remKcal = Math.round(calorieTarget);
  let remPro = Math.round(macroTargets?.proteinG ?? 0);
  let remCarb = Math.round(macroTargets?.carbsG ?? 0);
  let remFat = Math.round(macroTargets?.fatG ?? 0);
  let remFib = Math.round(macroTargets?.fiberG ?? 0);

  return MEAL_SPLIT.map((slot, idx) => {
    const last = idx === MEAL_SPLIT.length - 1;
    const win = mealWindows?.[slot.mealType] || {};
    const kcal = last ? remKcal : Math.round(calorieTarget * slot.share);
    const proteinG = last ? remPro : Math.round((macroTargets?.proteinG ?? 0) * slot.share);
    const carbsG = last ? remCarb : Math.round((macroTargets?.carbsG ?? 0) * slot.share);
    const fatG = last ? remFat : Math.round((macroTargets?.fatG ?? 0) * slot.share);
    const fiberG = last ? remFib : Math.round((macroTargets?.fiberG ?? 0) * slot.share);
    remKcal -= kcal; remPro -= proteinG; remCarb -= carbsG; remFat -= fatG; remFib -= fiberG;
    return {
      mealType: slot.mealType,
      label: slot.label,
      start: win.start || slot.defaultStart,
      end: win.end || slot.defaultEnd,
      reminderMinutesBefore: win.reminderMinutesBefore ?? 15,
      targetCalories: kcal,
      macroTargets: { proteinG, carbsG, fatG, fiberG },
      suggestion: recommendedFoods[idx] || recommendedFoods[0] || null,
    };
  });
}

const ageYears = (dob, now = new Date()) => {
  if (!dob) return null;
  const parsed = new Date(dob);
  if (Number.isNaN(parsed.getTime())) return null;
  let age = now.getUTCFullYear() - parsed.getUTCFullYear();
  const m = now.getUTCMonth() - parsed.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < parsed.getUTCDate())) age -= 1;
  return age >= 0 && age <= 120 ? age : null;
};

function detectClinicalFlags(conditions = [], medications = [], goal = null) {
  const condText = conditions.map((c) => `${c.name || ''} ${c.detail || ''}`).join(' ').toLowerCase();
  const medText = medications.map((m) => `${m.name || ''} ${m.dose || ''} ${m.purpose || ''}`).join(' ').toLowerCase();
  const all = `${condText} ${medText}`;

  return {
    diabetes: goal === 'metabolic' || /\b(diabet|hyperglyc|prediab|hba1c|sugar high|metformin|glimepiride|insulin|sitagliptin|gliclazide|dapagliflozin)\b/.test(all),
    hypertension: goal === 'cardio' || /\b(hypertens|high bp|blood pressure|amlodipine|telmisartan|losartan|atenolol|ramipril|metoprolol|cardiac|heart)\b/.test(all),
    cholesterol: goal === 'cardio' || /\b(cholesterol|triglyceride|lipid|ldl|dyslipidemia|atorvastatin|rosuvastatin|fenofibrate|ezetimibe)\b/.test(all),
    thyroid: /\b(thyroid|hypothyroid|hyperthyroid|tsh|thyroxine|levothyroxine|eltroxin|thyronorm)\b/.test(all),
    kidneyUric: /\b(kidney|renal|ckd|creatinine|uric|gout|allopurinol|febuxostat)\b/.test(all),
    pcos: /\b(pcos|pcod|ovarian|polycystic)\b/.test(all),
    healingEnt: /\b(ear|bleeding|trauma|sinus|infection|throat|tonsill|cough|fever|wound)\b/.test(all),
    gastric: /\b(gerd|gastrit|acid|ulcer|reflux|pantocid|sompraz|pantoprazole|omeprazole|rabeprazole|esomeprazole|domperidone|pan-d|pan )\b/.test(all),
    nsaid: /\b(zerodol|aceclofenac|diclofenac|ibuprofen|naproxen|combiflam|paracetamol)\b/.test(all),
    antibiotic: /\b(zodcef|cefuroxime|amoxiclav|amoxicillin|azithromycin|ciprofloxacin|cefixime|levofloxacin|doxycycline)\b/.test(all),
  };
}

/**
 * Computes personalized daily nutrition targets + condition/prescription food guidance.
 * Returns calorieTarget: null only when neither a saved target nor basic weight/height exists yet.
 */
export function buildPersonalizedDietPlan(params = {}) {
  const plan = buildCoreDietPlan(params);
  const { member = {}, profile = null, mealWindows = {}, now = new Date() } = params;
  const weightKg = member.weightKg != null ? Number(member.weightKg) : null;
  const heightCm = member.heightCm != null ? Number(member.heightCm) : null;
  const age = ageYears(member.dob, now);
  const gender = String(member.gender || '').toLowerCase();
  const goal = member.goal || null;
  const activity = normalizeActivityLevel(member.activityLevel || member.healthBaseline?.activityLevel);

  const bmr = weightKg
    ? Math.round(gender === 'female' ? 10 * weightKg + 6.25 * (heightCm || 160) - 5 * (age ?? 30) - 161 : 10 * weightKg + 6.25 * (heightCm || 172) - 5 * (age ?? 30) + 5)
    : null;
  const tdee = bmr ? Math.round(bmr * activity.factor) : null;

  const hasManualInputs = profile?.calorieTarget != null || (profile?.macroTargets && Object.keys(profile.macroTargets).length > 0);
  const targetMode = profile?.targetMode || (hasManualInputs ? 'manual' : 'auto');
  const dietaryPreference = profile?.dietaryPreference || 'veg';
  const preset = targetMode === 'preset' && profile?.activeDietPlanKey
    ? (THERAPEUTIC_DIET_MAP.get(profile.activeDietPlanKey) || null)
    : null;

  let calorieTarget = plan.calorieTarget;
  let macroTargets = plan.macroTargets ? { ...plan.macroTargets } : null;
  if (targetMode === 'manual' && !calorieTarget && profile?.macroTargets) {
    const pm = profile.macroTargets;
    const derived = Math.round((Number(pm.proteinG || 0) * 4) + (Number(pm.carbsG || 0) * 4) + (Number(pm.fatG || 0) * 9));
    if (derived > 0) calorieTarget = derived;
  }

  if (macroTargets && calorieTarget && targetMode === 'auto' && !profile?.macroTargets) {
    if (goal === 'weight_gain') {
      const proteinG = Math.max(Math.round((weightKg || 65) * 1.6), Math.round((calorieTarget * 0.25) / 4));
      const fatG = Math.round((calorieTarget * 0.27) / 9);
      const carbsG = Math.max(120, Math.round((calorieTarget - proteinG * 4 - fatG * 9) / 4));
      macroTargets = { ...macroTargets, proteinG, fatG, carbsG };
    } else if (goal === 'maintenance' || goal === 'balanced') {
      const proteinG = Math.max(Math.round((weightKg || 65) * 1.2), Math.round((calorieTarget * 0.22) / 4));
      const fatG = Math.round((calorieTarget * 0.28) / 9);
      const carbsG = Math.max(90, Math.round((calorieTarget - proteinG * 4 - fatG * 9) / 4));
      macroTargets = { ...macroTargets, proteinG, fatG, carbsG };
    }
    macroTargets.fiberG = Math.max(macroTargets.fiberG || 25, Math.min(45, Math.round((calorieTarget / 1000) * 14)));
  }

  let waterTargetGlasses = plan.waterTargetGlasses;
  if (targetMode !== 'manual' && !profile?.waterTargetGlasses && weightKg) {
    const activityBonusMl = activity.key === 'very_active' ? 400 : activity.key === 'active' ? 300 : activity.key === 'moderate' ? 200 : 0;
    const targetMl = Math.min(4000, Math.max(2000, Math.round(weightKg * 35 + activityBonusMl)));
    waterTargetGlasses = Math.max(8, Math.min(16, Math.round(targetMl / 250)));
  }

  let sugarMaxG = plan.sugarMaxG;
  let sodiumMaxMg = plan.sodiumMaxMg;
  let recommendedFoods = [...(plan.recommendedFoods || [])];
  let foodsToLimit = [...(plan.foodsToLimit || [])];
  let prescriptionNotes = [...(plan.prescriptionNotes || [])];
  let diseaseRules = [...(plan.diseaseRules || [])];
  let avoidPatterns = [...(plan.avoidPatterns || [])];

  if (preset) {
    const presetTargets = preset.computeTargets({ tdee, weightKg, gender });
    calorieTarget = presetTargets.calorieTarget;
    macroTargets = { ...presetTargets.macroTargets };
    waterTargetGlasses = preset.waterTargetGlasses ?? waterTargetGlasses;
    sugarMaxG = Math.min(sugarMaxG ?? 35, preset.sugarMaxG ?? 35);
    sodiumMaxMg = Math.min(sodiumMaxMg ?? 2300, preset.sodiumMaxMg ?? 2300);
    recommendedFoods = [...new Set([...(preset.recommendedFoods || []), ...recommendedFoods])].slice(0, 5);
    foodsToLimit = [...new Set([...(preset.foodsToLimit || []), ...foodsToLimit])].slice(0, 5);
    prescriptionNotes = [...new Set([...(preset.clinicalSafetyNotes || []), ...prescriptionNotes])];
    avoidPatterns = [...(preset.avoidPatterns || []), ...avoidPatterns];
    if (preset.diseaseRule && !diseaseRules.some((r) => r.key === preset.diseaseRule.key)) {
      diseaseRules = [preset.diseaseRule, ...diseaseRules];
    }
  }

  const waterTargetMl = waterTargetGlasses ? waterTargetGlasses * 250 : 2000;
  const recommendedPlan = recommendBestDietPlan({
    goal,
    clinicalFlags: plan.clinicalFlags,
    calorieTarget,
    macroTargets,
    targetMode,
  });
  const timelineRoadmap = buildDietTimelineRoadmap({
    planKey: preset?.key ?? null,
    recommendedPlanKey: recommendedPlan.key,
    targetMode,
    calorieTarget,
    macroTargets,
    dietaryPreference,
    allergies: plan.allergies || [],
    mealWindows,
  });

  return {
    ...plan,
    configured: Boolean(plan.configured || calorieTarget),
    targetMode,
    activeDietPlanKey: preset?.key ?? null,
    activeDietPlanTitle: preset?.title ?? (targetMode === 'manual' ? 'Custom Manual Targets' : null),
    activeDietPlanBadge: preset?.badge ?? (targetMode === 'manual' ? 'Manual · Dynamic Food Match' : null),
    recommendedPlan,
    heroImage: preset?.heroImage ?? recommendedPlan.heroImage ?? null,
    evidenceSource: preset?.evidenceSource ?? null,
    dietaryPreference,
    calorieTarget,
    sugarMaxG,
    sodiumMaxMg,
    recommendedFoods,
    foodsToLimit,
    prescriptionNotes,
    diseaseRules,
    avoidPatterns,
    activityLevel: activity.key,
    activityLabel: activity.label,
    activityMultiplier: activity.factor,
    bmr,
    tdee,
    macroTargets,
    waterTargetGlasses,
    waterTargetMl,
    mealSchedule: buildMealSchedule({
      calorieTarget,
      macroTargets,
      mealWindows,
      recommendedFoods,
    }),
    timelineRoadmap,
  };
}

function buildCoreDietPlan({
  member = {},
  profile = null,
  conditions = [],
  medications = [],
  allergies = [],
  now = new Date(),
} = {}) {
  const age = ageYears(member.dob, now);
  const weightKg = member.weightKg != null ? Number(member.weightKg) : null;
  const heightCm = member.heightCm != null ? Number(member.heightCm) : null;
  const gender = String(member.gender || '').toLowerCase();
  const goal = member.goal || null;
  const activity = normalizeActivityLevel(member.activityLevel || member.healthBaseline?.activityLevel);
  const flags = detectClinicalFlags(conditions, medications, goal);

  const bmi = weightKg && heightCm ? Math.round((weightKg / ((heightCm / 100) ** 2)) * 10) / 10 : null;
  const canComputeTargets = Boolean(profile?.calorieTarget) || (weightKg && weightKg > 20);

  let calorieTarget = profile?.calorieTarget ?? null;
  if (calorieTarget == null && weightKg) {
    const h = heightCm || (gender === 'female' ? 160 : 172);
    const a = age ?? 30;
    const baseBmr = gender === 'female'
      ? 10 * weightKg + 6.25 * h - 5 * a - 161
      : 10 * weightKg + 6.25 * h - 5 * a + 5;
    const tdee = baseBmr * activity.factor;
    const factor = goal === 'weight' || goal === 'weight_loss'
      ? 0.80
      : goal === 'weight_gain'
        ? 1.15
        : goal === 'maintenance' || goal === 'balanced'
          ? 1.0
          : (bmi != null && bmi >= 26)
            ? 0.80
            : goal === 'metabolic'
              ? 0.90
              : goal === 'cardio'
                ? 0.95
                : 1.0;
    const minFloor = gender === 'female' ? 1300 : 1500;
    calorieTarget = Math.max(minFloor, Math.round((tdee * factor) / 10) * 10);
  }

  let macroTargets = (profile?.macroTargets && Object.keys(profile.macroTargets).length > 0)
    ? profile.macroTargets
    : null;
  if (!macroTargets && calorieTarget) {
    const proteinPerKg = goal === 'weight' ? 1.5 : age != null && age >= 60 ? 1.2 : 1.15;
    const rawProtein = weightKg ? Math.round(weightKg * proteinPerKg) : Math.round((calorieTarget * 0.24) / 4);
    const proteinG = Math.max(55, Math.min(Math.round((calorieTarget * 0.35) / 4), rawProtein));
    const carbShare = flags.diabetes ? 0.38 : goal === 'weight' ? 0.40 : 0.46;
    const carbsG = Math.round((calorieTarget * carbShare) / 4);
    const fatG = Math.max(35, Math.round((calorieTarget - proteinG * 4 - carbsG * 4) / 9));
    const fiberG = flags.diabetes || flags.hypertension ? 32 : 28;
    macroTargets = { proteinG, carbsG, fatG, fiberG };
  }

  const sugarMaxG = flags.diabetes ? 20 : goal === 'weight' ? 25 : 32;
  const sodiumMaxMg = flags.hypertension ? 1500 : 2100;
  const waterTargetGlasses = profile?.waterTargetGlasses
    ?? (weightKg ? Math.max(8, Math.min(12, Math.round((weightKg * 33) / 250))) : 8);

  const recommendedFoods = [];
  const foodsToLimit = [];
  const prescriptionNotes = [];
  const avoidPatterns = [];
  const diseaseRules = [];

  if (flags.gastric || flags.nsaid) {
    recommendedFoods.push('Soft oats / porridge', 'Plain curd or buttermilk', 'Steamed moong dal, banana, boiled eggs');
    foodsToLimit.push('Very spicy or deep-fried meals', 'Empty-stomach coffee/tea & soda');
    prescriptionNotes.push('Acidity/NSAID care: prefer gentle, low-spice meals; avoid fried or acidic food near doses.');
    diseaseRules.push({
      key: 'gastric_nsaid',
      conditionLabel: 'Acidity / Pain Medicine Care',
      avoidSummary: 'spicy chilli dishes, deep-fried snacks, vinegar & fizzy soda',
      eatSummary: 'soft oats, curd/buttermilk & steamed dal',
    });
    avoidPatterns.push(
      { regex: /\b(chili|chilli|spicy|fried|pakora|samosa|kachori|manchurian|soda|cola|espresso|energy drink|vinegar)\b/i, reason: 'spicy, fried, or acidic foods can irritate the stomach with acidity/pain medicines' },
    );
  }
  if (flags.antibiotic) {
    recommendedFoods.push('Probiotic curd / yogurt with meals', 'Light protein & warm fluids');
    prescriptionNotes.push('Antibiotic gut support: pair meals with curd/buttermilk to protect digestion.');
    diseaseRules.push({
      key: 'antibiotic',
      conditionLabel: 'Antibiotic Recovery',
      avoidSummary: 'heavy greasy street food & alcohol',
      eatSummary: 'probiotic curd/yogurt & warm soups',
    });
  }
  if (flags.diabetes) {
    recommendedFoods.push('Steel-cut/rolled oats & millets', 'Sprouts, paneer, eggs & green veg');
    foodsToLimit.push('Added sugars, sweet drinks & white flour');
    prescriptionNotes.push('Blood sugar care: keep added sugar under 20 g/day and pair carbs with fibre/protein.');
    diseaseRules.push({
      key: 'diabetes',
      conditionLabel: 'Diabetes / Blood Sugar',
      avoidSummary: 'sweets, pastries, sugary tea/juice, white bread & maida',
      eatSummary: 'oats, millets, sprouts, eggs & leafy vegetables',
    });
    avoidPatterns.push(
      { regex: /\b(sugar|candy|pastry|cake|donut|gulab jamun|jalebi|soda|milkshake|ice cream|syrup|sweetened|white bread|naan|parotta)\b/i, reason: 'refined carbs and sugar spike blood glucose quickly for diabetes' },
    );
  }
  if (flags.hypertension) {
    recommendedFoods.push('Fresh fruit, leafy greens & unsalted nuts', 'Home-cooked low-salt dal & grains');
    foodsToLimit.push('Pickles, chips, salted snacks & instant noodles');
    prescriptionNotes.push('BP care: target <= 1,500 mg sodium today.');
    diseaseRules.push({
      key: 'hypertension',
      conditionLabel: 'High Blood Pressure',
      avoidSummary: 'pickles (achaar), papad, salty chips, instant noodles & soy sauce',
      eatSummary: 'banana, spinach, oats & unsalted home food',
    });
    avoidPatterns.push(
      { regex: /\b(pickle|achaar|papad|chips|fries|salted|instant noodle|ramen|soy sauce|cured|bacon|salami)\b/i, reason: 'high sodium raises blood pressure' },
    );
  }
  if (flags.cholesterol) {
    recommendedFoods.push('Oats/barley soluble fibre, walnuts & flaxseed', 'Steamed/grilled lean protein & vegetables');
    foodsToLimit.push('Ghee/butter excess, red meat, cream & palm-oil snacks');
    prescriptionNotes.push('Heart/Cholesterol care: replace saturated fats & fried snacks with oats, walnuts & olive/mustard oil.');
    diseaseRules.push({
      key: 'cholesterol',
      conditionLabel: 'Cholesterol / Cardiac Care',
      avoidSummary: 'butter-heavy curries, creamy pastries, deep-fried snacks & red meat',
      eatSummary: 'rolled oats, flaxseeds, walnuts & high-fibre veggies',
    });
    avoidPatterns.push(
      { regex: /\b(ghee|butter|cream|cheese burst|mutton|pork|sausage|vanaspati|deep fried|samosa)\b/i, reason: 'saturated and trans fats elevate LDL cholesterol' },
    );
  }
  if (flags.thyroid) {
    recommendedFoods.push('Brazil nuts / roasted seeds (selenium & zinc)', 'Eggs, dal & cooked vegetables (after morning tablet)');
    foodsToLimit.push('Soy/coffee within 60 mins of morning thyroid tablet');
    prescriptionNotes.push('Thyroid care: wait 45–60 mins after levothyroxine before coffee, milk, calcium, or soy meals.');
    diseaseRules.push({
      key: 'thyroid',
      conditionLabel: 'Thyroid Care',
      avoidSummary: 'soy milk/tofu or coffee right after morning thyroid medicine, excess ultra-processed food',
      eatSummary: 'eggs, cooked veggies, nuts & balanced breakfast after a 45-min gap',
    });
    avoidPatterns.push(
      { regex: /\b(soy milk|tofu|soybean|raw cabbage|raw cauliflower)\b/i, reason: 'excess raw crucifers/soy can interfere near thyroid medication' },
    );
  }
  if (flags.kidneyUric) {
    recommendedFoods.push('Low-salt hydration, cucumber, bottle gourd & berries', 'Measured moderate protein (paneer/egg whites)');
    foodsToLimit.push('Red meat, organ meats, shellfish, colas & high-salt foods');
    prescriptionNotes.push('Kidney/Uric acid care: limit purine-rich meats, sugary sodas & excess salt.');
    diseaseRules.push({
      key: 'kidney_uric',
      conditionLabel: 'Kidney / Uric Acid Care',
      avoidSummary: 'red meat, seafood, beer/colas & high-salt processed foods',
      eatSummary: 'cucumber, lauki, berries & adequate clean water',
    });
    avoidPatterns.push(
      { regex: /\b(mutton|liver|kidney meat|shellfish|prawn|sardine|anchovy|cola|fructose)\b/i, reason: 'high purines/phosphates strain kidneys and raise uric acid' },
    );
  }
  if (flags.pcos) {
    recommendedFoods.push('Low-GI whole grains, cinnamon/fenugreek, eggs & sprouts', 'Protein + fibre first in every meal');
    foodsToLimit.push('Sugary drinks, white rice excess & bakery snacks');
    prescriptionNotes.push('PCOS/Hormonal care: prioritize high protein + low-GI meals to steady insulin.');
    diseaseRules.push({
      key: 'pcos',
      conditionLabel: 'PCOS / Hormonal Balance',
      avoidSummary: 'sugary drinks, pastries, refined maida & late-night sweets',
      eatSummary: 'sprouts, paneer, oats, seeds & leafy greens',
    });
  }
  if (flags.healingEnt) {
    recommendedFoods.push('Warm vitamin-C rich foods (amla/lemon water, soup), dal & protein for tissue healing');
    foodsToLimit.push('Ice-cold drinks, ice cream & spicy street food while recovering');
    prescriptionNotes.push('ENT/Recovery care: avoid ice-cold drinks and harsh spices; focus on warm hydrating protein meals.');
    diseaseRules.push({
      key: 'healing_ent',
      conditionLabel: 'ENT & Recovery Support',
      avoidSummary: 'ice-cold beverages, ice cream & oily street snacks',
      eatSummary: 'warm clear soups, oats, eggs & vitamin-C rich warm fluids',
    });
    avoidPatterns.push(
      { regex: /\b(ice cream|iced|slush|chilled soda|cold drink)\b/i, reason: 'ice-cold foods can irritate ENT/throat recovery' },
    );
  }
  if (goal === 'weight' || (bmi != null && bmi >= 25)) {
    recommendedFoods.push('High-protein whole foods (eggs, paneer, chana, lean fish)', 'High-fibre veggies & roasted seeds in small portions');
    foodsToLimit.push('Sugary beverages & deep-fried snacks');
    avoidPatterns.push(
      { regex: /\b(deep fried|fries|burger|pizza|soda|milkshake|cake|brownie)\b/i, reason: 'very calorie-dense relative to your weight goal' },
    );
  }
  if (recommendedFoods.length === 0) {
    recommendedFoods.push('Balanced plate: whole grains, lean protein, colourful vegetables', 'Unsweetened oats, dal & fresh fruit');
  }
  if (foodsToLimit.length === 0) {
    foodsToLimit.push('Ultra-processed snacks & excess added sugar');
  }

  return {
    configured: canComputeTargets,
    goalKey: goal || 'balanced',
    goalLabel: GOAL_LABELS[goal] || 'Balanced Nutrition',
    age,
    weightKg,
    heightCm,
    bmi,
    calorieTarget,
    macroTargets,
    sugarMaxG,
    sodiumMaxMg,
    waterTargetGlasses,
    recommendedFoods: [...new Set(recommendedFoods)].slice(0, 4),
    foodsToLimit: [...new Set(foodsToLimit)].slice(0, 4),
    prescriptionNotes: [...new Set(prescriptionNotes)],
    diseaseRules,
    avoidPatterns,
    flags,
    allergies: allergies.map((a) => a.name || a).filter(Boolean),
  };
}

/**
 * Formats a concise condition/prescription-specific food alert signature & copy
 * so new or active diseases always trigger an accurate dietary warning.
 */
export function buildDiseaseFoodAlert(dietPlan) {
  const rules = dietPlan?.diseaseRules || [];
  if (!rules.length) return null;
  const labels = rules.map((r) => r.conditionLabel).join(' + ');
  const signature = rules.map((r) => r.key).sort().join('|');
  const first = rules[0];
  const moreAvoid = rules.slice(0, 2).map((r) => r.avoidSummary).join('; ');
  const targetLine = dietPlan.calorieTarget
    ? ` Daily goal: ${dietPlan.calorieTarget} kcal & ${dietPlan.macroTargets?.proteinG ?? 70}g protein.`
    : '';
  return {
    signature,
    title: `⚠️ Food Alert for ${first.conditionLabel}`,
    body: `Active care (${labels}): avoid ${moreAvoid}. Prefer ${first.eatSummary}.${targetLine}`,
  };
}

/**
 * Checks a meal (title + items + macros) against a member's personalized plan, conditions & prescriptions.
 */
export function evaluateFoodForMember(meal, dietPlan) {
  if (!meal || !dietPlan) return [];
  const warnings = [];
  const seen = new Set();
  const pushWarn = (kind, message) => {
    if (seen.has(message)) return;
    seen.add(message);
    warnings.push({ kind, message });
  };

  const text = `${meal.title || ''} ${(meal.items || []).map((i) => i.name).join(' ')} ${meal.notes || ''}`.toLowerCase();

  for (const rule of (dietPlan.avoidPatterns || [])) {
    const re = rule?.regex instanceof RegExp
      ? rule.regex
      : (typeof rule?.regex === 'string' ? new RegExp(rule.regex, 'i') : null);
    if (re && re.test(text)) {
      pushWarn('prescription_diet', `Care note: ${rule.reason}.`);
    }
  }

  const sugarG = Number(meal.sugarG ?? meal.nutrition?.sugarG ?? 0);
  const sodiumMg = Number(meal.sodiumMg ?? meal.nutrition?.sodiumMg ?? 0);
  const kcal = Number(meal.calories ?? meal.nutrition?.calories ?? 0);

  if (dietPlan.flags?.diabetes && sugarG > 12) {
    pushWarn('blood_sugar', `High sugar (${Math.round(sugarG)} g) for your blood-sugar goal (daily limit ${dietPlan.sugarMaxG} g).`);
  } else if (sugarG > dietPlan.sugarMaxG) {
    pushWarn('sugar_limit', `High added sugar (${Math.round(sugarG)} g vs ${dietPlan.sugarMaxG} g daily limit).`);
  }
  if (dietPlan.flags?.hypertension && sodiumMg > 650) {
    pushWarn('blood_pressure', `High sodium (${Math.round(sodiumMg)} mg) for your BP goal (daily limit ${dietPlan.sodiumMaxMg} mg).`);
  } else if (sodiumMg > 1000) {
    pushWarn('sodium_limit', `High sodium (${Math.round(sodiumMg)} mg vs ${dietPlan.sodiumMaxMg} mg daily limit).`);
  }
  if (dietPlan.calorieTarget && kcal > dietPlan.calorieTarget * 0.55) {
    pushWarn('portion_size', `Large meal (${Math.round(kcal)} kcal — over half of your ${dietPlan.calorieTarget} kcal daily target).`);
  }
  return warnings;
}
