// Personalized clinical diet plan calculation from age, weight, height, gender, goal,
// active conditions, and prescribed medicines (from clinical records / uploaded prescriptions).

const GOAL_LABELS = {
  weight: 'Healthy Weight Loss',
  metabolic: 'Blood Sugar & Metabolic Control',
  cardio: 'Heart & Blood Pressure Care',
  longevity: 'Balanced Wellness',
};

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
    diabetes: goal === 'metabolic' || /\b(diabet|hyperglyc|prediab|hba1c|metformin|glimepiride|insulin|sitagliptin|gliclazide|dapagliflozin)\b/.test(all),
    hypertension: goal === 'cardio' || /\b(hypertens|blood pressure|amlodipine|telmisartan|losartan|atenolol|ramipril|metoprolol|cardiac|cholesterol|atorvastatin|rosuvastatin)\b/.test(all),
    gastric: /\b(gerd|gastrit|acid|ulcer|reflux|pantocid|sompraz|pantoprazole|omeprazole|rabeprazole|esomeprazole|domperidone|pan-d|pan )\b/.test(all),
    nsaid: /\b(zerodol|aceclofenac|diclofenac|ibuprofen|naproxen|combiflam|paracetamol)\b/.test(all),
    antibiotic: /\b(zodcef|cefuroxime|amoxiclav|amoxicillin|azithromycin|ciprofloxacin|cefixime|levofloxacin|doxycycline)\b/.test(all),
  };
}

/**
 * Computes personalized daily nutrition targets + condition/prescription food guidance.
 * Returns calorieTarget: null only when neither a saved target nor basic weight/height exists yet.
 */
export function buildPersonalizedDietPlan({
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
    const tdee = baseBmr * 1.35;
    const factor = goal === 'weight' || (bmi != null && bmi >= 26)
      ? 0.80
      : goal === 'metabolic'
        ? 0.90
        : goal === 'cardio'
          ? 0.95
          : 1.0;
    const minFloor = gender === 'female' ? 1300 : 1500;
    calorieTarget = Math.max(minFloor, Math.round((tdee * factor) / 10) * 10);
  }

  let macroTargets = profile?.macroTargets ?? null;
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

  if (flags.gastric || flags.nsaid) {
    recommendedFoods.push('Soft oats / porridge', 'Plain curd or buttermilk', 'Steamed moong dal, banana, boiled eggs');
    foodsToLimit.push('Very spicy or deep-fried meals', 'Empty-stomach coffee/tea & soda');
    prescriptionNotes.push('Acidity/NSAID care: prefer gentle, low-spice meals; avoid fried or acidic food near doses.');
    avoidPatterns.push(
      { regex: /\b(chili|chilli|spicy|fried|pakora|samosa|kachori|manchurian|soda|cola|espresso|energy drink|vinegar)\b/i, reason: 'spicy, fried, or acidic foods can irritate the stomach with acidity/pain medicines' },
    );
  }
  if (flags.antibiotic) {
    recommendedFoods.push('Probiotic curd / yogurt with meals', 'Light protein & warm fluids');
    prescriptionNotes.push('Antibiotic gut support: pair meals with curd/buttermilk to protect digestion.');
  }
  if (flags.diabetes) {
    recommendedFoods.push('Steel-cut/rolled oats & millets', 'Sprouts, paneer, eggs & green veg');
    foodsToLimit.push('Added sugars, sweet drinks & white flour');
    prescriptionNotes.push('Blood sugar care: keep added sugar under 20 g/day and pair carbs with fibre/protein.');
    avoidPatterns.push(
      { regex: /\b(sugar|candy|pastry|cake|donut|gulab jamun|jalebi|soda|milkshake|ice cream|syrup|sweetened)\b/i, reason: 'high sugar spikes blood glucose quickly' },
    );
  }
  if (flags.hypertension) {
    recommendedFoods.push('Fresh fruit, leafy greens & unsalted nuts', 'Home-cooked low-salt dal & grains');
    foodsToLimit.push('Pickles, chips, salted snacks & instant noodles');
    prescriptionNotes.push('BP care: target <= 1,500 mg sodium today.');
    avoidPatterns.push(
      { regex: /\b(pickle|achaar|papad|chips|fries|salted|instant noodle|ramen|soy sauce|cured|bacon|salami)\b/i, reason: 'high sodium raises blood pressure' },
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
    avoidPatterns,
    flags,
    allergies: allergies.map((a) => a.name || a).filter(Boolean),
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
    if (rule.regex.test(text)) {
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
