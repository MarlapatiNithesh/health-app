import { INDIAN_FOODS } from '../integrations/food/indian-foods.js';

export const DIETARY_PREFERENCES = ['veg', 'egg', 'non_veg'];

export const DIET_CATEGORIES = [
  { key: 'all', label: 'All Plans (12)' },
  { key: 'clinical', label: 'Clinical & Organ Care' },
  { key: 'acute', label: 'Fever & Recovery' },
  { key: 'fitness', label: 'Body & Wellness' },
];

const SLOT_BLUEPRINT = [
  { key: 'early_morning', mealType: 'snack', label: 'Early Morning', defaultStart: '06:45', defaultEnd: '07:15', share: 0.05 },
  { key: 'breakfast', mealType: 'breakfast', label: 'Breakfast', defaultStart: '08:00', defaultEnd: '09:30', share: 0.25 },
  { key: 'mid_morning', mealType: 'snack', label: 'Mid-Morning', defaultStart: '11:00', defaultEnd: '11:30', share: 0.08 },
  { key: 'lunch', mealType: 'lunch', label: 'Lunch', defaultStart: '12:30', defaultEnd: '14:00', share: 0.30 },
  { key: 'evening_snack', mealType: 'snack', label: 'Evening Snack', defaultStart: '16:30', defaultEnd: '17:30', share: 0.10 },
  { key: 'dinner', mealType: 'dinner', label: 'Dinner', defaultStart: '19:30', defaultEnd: '21:00', share: 0.20 },
  { key: 'bedtime', mealType: 'snack', label: 'Bedtime', defaultStart: '21:30', defaultEnd: '22:00', share: 0.02 },
];

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function calcMacroSet({ calories, proteinPct, carbPct, fatPct, fiberG, weightKg = null, proteinPerKg = null }) {
  const kcal = Math.round(calories / 10) * 10;
  let proteinG = proteinPerKg && weightKg
    ? Math.round(weightKg * proteinPerKg)
    : Math.round((kcal * proteinPct) / 4);
  proteinG = clamp(proteinG, 40, Math.round((kcal * 0.38) / 4));
  const fatG = clamp(Math.round((kcal * fatPct) / 9), 20, Math.round((kcal * 0.45) / 9));
  const carbsG = Math.max(50, Math.round((kcal - proteinG * 4 - fatG * 9) / 4));
  return { calorieTarget: kcal, macroTargets: { proteinG, carbsG, fatG, fiberG } };
}

function filterAllergy(text, allergies = []) {
  if (!allergies.length || !text) return text;
  let out = text;
  const low = allergies.map((a) => String(a).toLowerCase()).join(' ');
  if (/lactose|dairy|milk|paneer|curd/.test(low)) {
    out = out
      .replace(/paneer|low-fat paneer/gi, 'firm tofu / soya chunks')
      .replace(/curd|dahi|yogurt|buttermilk|chaas/gi, 'dairy-free oat yogurt / kanji water')
      .replace(/warm milk|milk/gi, 'fortified almond / soy-free oat drink');
  }
  if (/peanut|nut|almond|walnut/.test(low)) {
    out = out
      .replace(/peanut butter/gi, 'roasted pumpkin seed butter')
      .replace(/soaked almonds & walnuts|almonds|walnuts|peanuts|mixed nuts/gi, 'soaked pumpkin & sunflower seeds');
  }
  if (/gluten|wheat|roti|dalia/.test(low)) {
    out = out
      .replace(/whole wheat phulka rotis?|phulkas?|rotis?|roti/gi, 'jowar / rice bhakri')
      .replace(/broken wheat dalia|dalia/gi, 'rice & moong porridge')
      .replace(/plain white toast|toast/gi, 'steamed rice idli');
  }
  return out;
}

export const THERAPEUTIC_DIET_PLANS = [
  {
    key: 'diabetic',
    title: 'Diabetic Care Diet',
    shortTitle: 'Diabetic',
    category: 'clinical',
    evidenceSource: 'ADA Diabetes Plate + ICMR-NIN 2024',
    heroImage: '/images/diets/diabetic-chilla-plate.jpg',
    badge: 'Low GI · Sugar ≤20g',
    summary: 'Stabilizes post-meal glucose spikes using 50% non-starchy greens, 25% lean protein, and high-fiber millets/oats.',
    sugarMaxG: 20,
    sodiumMaxMg: 2000,
    waterTargetGlasses: 10,
    recommendedFoods: ['Moong/besan chilla, steel-cut oats, ragi/jowar roti', 'Sprouts, paneer, eggs, palak, methi, roasted chana'],
    foodsToLimit: ['Added sugars, sweets, fruit juices, white bread, maida'],
    clinicalSafetyNotes: ['Pair every carb with protein & fiber; keep added sugar <= 20 g/day.', 'If on insulin or sulfonylureas (glimepiride/gliclazide), never skip scheduled meals.'],
    diseaseRule: { key: 'diabetes', conditionLabel: 'Diabetic Care', avoidSummary: 'sweets, sugary tea/juice, white bread & maida', eatSummary: 'moong chilla, oats, millets, sprouts & greens' },
    avoidPatterns: [
      { regex: /\b(sugar|candy|pastry|cake|donut|gulab jamun|jalebi|soda|milkshake|ice cream|syrup|sweetened|white bread|naan|parotta|fruit juice)\b/i, reason: 'refined carbs and sugar spike blood glucose quickly for diabetes' },
    ],
    computeTargets: ({ tdee, weightKg, gender }) => {
      const base = tdee ? tdee * 0.92 : (gender === 'female' ? 1600 : 1850);
      return calcMacroSet({ calories: Math.max(1350, base), proteinPct: 0.22, carbPct: 0.38, fatPct: 0.35, fiberG: 34, weightKg, proteinPerKg: 1.25 });
    },
    slots: {
      early_morning: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Warm methi (fenugreek) seed water + 4 soaked almonds', tip: 'Helps fasting glycemic sensitivity' },
      breakfast: { image: '/images/diets/diabetic-chilla-plate.jpg', veg: '2 Moong dal / besan chillas with mint chutney + 1 bowl spinach sauté', egg: '2 Moong dal chillas + 2 boiled egg whites with mint chutney', non_veg: 'Vegetable omelette (2 eggs + 1 white) + 1 small oat roti', tip: 'Low-GI protein start keeps morning glucose flat' },
      mid_morning: { image: '/images/diets/clean-salad-soup-dinner.jpg', veg: '1 whole guava or apple + roasted flaxseeds (1 tbsp)', tip: 'Whole fruit over juice prevents glucose spikes' },
      lunch: { image: '/images/diets/dash-balanced-thali.jpg', veg: '2 small jowar/multigrain rotis + 1 katori thick moong dal + 1.5 katori palak/bhindi sabzi + kachumber salad + curd', egg: '1 multigrain roti + 1 katori dal + 2 egg bhurji + large cucumber salad', non_veg: '1.5 multigrain roti + 120g grilled chicken/fish curry + green beans poriyal + salad', tip: 'Eat salad & dal before rotis to blunt glucose curve' },
      evening_snack: { image: '/images/diets/diabetic-chilla-plate.jpg', veg: 'Unsweetened green/milk tea + 1 bowl moong sprouts or roasted chana (30g)', tip: 'Prevents pre-dinner hypoglycemia' },
      dinner: { image: '/images/diets/clean-salad-soup-dinner.jpg', veg: '80g grilled paneer/tofu + clear lentil-vegetable soup + 1 phulka & lauki sabzi', egg: 'Boiled egg white salad + clear veg soup + 1 phulka', non_veg: '120g grilled fish or clear chicken-veggie stew + sautéed greens', tip: 'Finish dinner at least 2 hours before sleep' },
      bedtime: { image: '/images/diets/clean-salad-soup-dinner.jpg', veg: 'Warm cinnamon-water or 1 small cup unsweetened buttermilk (only if hungry)', tip: 'Keep late-night carbs minimal' },
    },
  },

  {
    key: 'hypertension',
    title: 'Hypertension (DASH) Diet',
    shortTitle: 'High BP / DASH',
    category: 'clinical',
    evidenceSource: 'AHA DASH + ICMR-NIN (<5g Salt/Day)',
    heroImage: '/images/diets/dash-balanced-thali.jpg',
    badge: 'Sodium ≤1500mg',
    summary: 'Potassium-, magnesium-, and calcium-rich DASH pattern designed to lower systolic & diastolic blood pressure naturally.',
    sugarMaxG: 25,
    sodiumMaxMg: 1500,
    waterTargetGlasses: 9,
    recommendedFoods: ['Unsalted home dal, phulkas, oats, spinach, banana, guava', 'Low-fat curd, walnuts, unsalted roasted seeds, lauki'],
    foodsToLimit: ['Pickles (achaar), papad, chips, salted nuts, instant noodles, soy sauce'],
    clinicalSafetyNotes: ['Keep total sodium <= 1,500 mg/day (~3/4 tsp total salt across all home cooking).', 'Flavor dishes with lemon, jeera, garlic, ginger, and coriander instead of extra table salt.'],
    diseaseRule: { key: 'hypertension', conditionLabel: 'Hypertension (DASH)', avoidSummary: 'pickles, papad, salty chips, instant noodles & cured meats', eatSummary: 'low-salt home dal-roti, spinach, banana & unsalted curd' },
    avoidPatterns: [
      { regex: /\b(pickle|achaar|papad|chips|fries|salted|instant noodle|ramen|soy sauce|cured|bacon|salami|namkeen)\b/i, reason: 'high sodium raises blood pressure' },
    ],
    computeTargets: ({ tdee, weightKg, gender }) => {
      const base = tdee ? tdee * 0.96 : (gender === 'female' ? 1650 : 1950);
      return calcMacroSet({ calories: Math.max(1400, base), proteinPct: 0.20, carbPct: 0.50, fatPct: 0.27, fiberG: 32, weightKg, proteinPerKg: 1.15 });
    },
    slots: {
      early_morning: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Plain water + 4 soaked unsalted walnuts & 4 raisins', tip: 'Omega-3 + potassium start for vascular tone' },
      breakfast: { image: '/images/diets/diabetic-chilla-plate.jpg', veg: 'Cooked rolled oats porridge with berries/apple OR 2 low-salt poha/idli bowls with fresh mint chutney', egg: 'Low-salt vegetable oats bowl + 2 poached/boiled egg whites', non_veg: 'Vegetable dalia + 2 egg whites + herbal tea', tip: 'Skip salted butter & pickles at breakfast' },
      mid_morning: { image: '/images/diets/brat-gut-soothe.jpg', veg: '1 ripe banana or pomegranate + fresh coconut water', tip: 'Rich in natural potassium to balance sodium' },
      lunch: { image: '/images/diets/dash-balanced-thali.jpg', veg: '2 whole-wheat phulkas + 1 katori low-salt yellow dal + palak/lauki sabzi + fresh cucumber salad + plain curd', egg: '2 phulkas + low-salt dal + 2 boiled egg curry + salad + curd', non_veg: 'Brown/steamed rice + 120g low-salt herb-grilled fish/chicken + spinach sabzi + curd', tip: 'Lemon juice boosts flavor without sodium' },
      evening_snack: { image: '/images/diets/weight-gain-smoothie-nuts.jpg', veg: 'Unsalted roasted makhana (25g) with green tea', tip: 'Zero-sodium crunchy alternative to namkeen' },
      dinner: { image: '/images/diets/khichdi-recovery-bowl.jpg', veg: '1.5 katori moong dal khichdi (pinch of salt) + boiled/stir-fried tori sabzi + fresh curd', non_veg: 'Soft phulka + 100g grilled chicken/fish soup + steamed broccoli', tip: 'Light dinner lowers nocturnal BP load' },
      bedtime: { image: '/images/diets/clean-salad-soup-dinner.jpg', veg: 'Chamomile or plain warm water', tip: 'Avoid salty snacks late evening' },
    },
  },

  {
    key: 'heart_transplant',
    title: 'Heart Transplant Recovery Diet',
    shortTitle: 'Heart Transplant',
    category: 'clinical',
    evidenceSource: 'ISHLT / Stanford & Hopkins Transplant Nutrition',
    heroImage: '/images/diets/dash-balanced-thali.jpg',
    badge: 'No Grapefruit · Safe Food',
    summary: 'Immunosuppressed food-safety protocol + cardiac low-sodium & protein support for tissue healing and tacrolimus safety.',
    sugarMaxG: 20,
    sodiumMaxMg: 1800,
    waterTargetGlasses: 8,
    recommendedFoods: ['Freshly cooked home dal-rice, phulka, pasteurized curd/milk', 'Thoroughly cooked paneer/eggs/fish, peeled washed fruits'],
    foodsToLimit: ['Grapefruit, Seville orange, pomelo, raw sprouts, unpasteurized dairy, street food, raw salads/sushi'],
    clinicalSafetyNotes: [
      'CRITICAL DRUG SAFETY: Strictly avoid grapefruit, grapefruit juice, Seville oranges, and pomelo — they spike Tacrolimus/Cyclosporine blood levels dangerously.',
      'INFECTION PREVENTION: Consume only freshly cooked hot meals, pasteurized dairy, and washed + peeled fruits. No raw sprouts, raw eggs, sushi, or cold deli meats.',
    ],
    diseaseRule: { key: 'heart_transplant', conditionLabel: 'Heart Transplant Safety', avoidSummary: 'grapefruit/pomelo, raw sprouts, unpasteurized milk/cheese & raw street food', eatSummary: 'freshly cooked hot dal, pasteurized curd, cooked eggs/paneer & peeled fruit' },
    avoidPatterns: [
      { regex: /\b(grapefruit|pomelo|seville orange|marmalade)\b/i, reason: 'grapefruit/Seville citrus dangerously elevates Tacrolimus/Cyclosporine levels' },
      { regex: /\b(sprout|alfalfa|sushi|sashimi|raw fish|raw egg|unpasteurized|raw milk|street food|chaat|golgappa|deli meat|salami|cold cut)\b/i, reason: 'raw or unpasteurized foods carry infection risk while immunosuppressed' },
    ],
    computeTargets: ({ tdee, weightKg, gender }) => {
      const base = tdee ? tdee * 1.0 : (gender === 'female' ? 1700 : 2000);
      return calcMacroSet({ calories: Math.max(1500, base), proteinPct: 0.25, carbPct: 0.45, fatPct: 0.28, fiberG: 28, weightKg, proteinPerKg: 1.4 });
    },
    slots: {
      early_morning: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Boiled & cooled clean water + 4 soaked peeled almonds', tip: 'Always peel almonds & avoid raw unwashed nuts' },
      breakfast: { image: '/images/diets/khichdi-recovery-bowl.jpg', veg: 'Freshly cooked warm vegetable dalia or 2 steamed idlis with cooked sambar (pasteurized curd side)', egg: '2 thoroughly hard-cooked eggs (firm yolk) + 2 dry-toasted breads/rotis', non_veg: '2 hard-cooked eggs + cooked oats porridge in pasteurized milk', tip: 'All eggs & dairy must be well cooked/pasteurized' },
      mid_morning: { image: '/images/diets/brat-gut-soothe.jpg', veg: 'Washed & peeled fresh apple or ripe banana (NEVER grapefruit/pomelo)', tip: 'Stick to thick-skinned peeled fruits washed in clean running water' },
      lunch: { image: '/images/diets/dash-balanced-thali.jpg', veg: 'Freshly pressure-cooked moong dal + 2 phulkas + thoroughly cooked paneer/palak sabzi + pasteurized fresh curd', egg: '2 phulkas + dal + thoroughly cooked egg masala + steamed cooked lauki', non_veg: 'Steamed rice + 120g well-cooked grilled chicken/fish (>74°C internal) + thoroughly cooked greens', tip: 'Eat food piping hot; never consume leftover food >24h old' },
      evening_snack: { image: '/images/diets/clean-salad-soup-dinner.jpg', veg: 'Freshly boiled home lentil soup or pasteurized milk tea + roasted makhana', tip: 'Low sodium (<1800 mg/day) protects against steroid fluid retention' },
      dinner: { image: '/images/diets/khichdi-recovery-bowl.jpg', veg: 'Hot pressure-cooked moong dal khichdi + cooked bottle gourd/tori sabzi (minimal salt)', non_veg: 'Soft phulkas + well-cooked clear chicken & vegetable stew', tip: 'Keep added sugar low to prevent steroid-induced diabetes' },
      bedtime: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Warm pasteurized low-fat milk (optional)', tip: 'Confirm total daily fluid limit with your transplant team' },
    },
  },

  {
    key: 'muscle_gain',
    title: 'Muscle Focused Diet',
    shortTitle: 'Muscle Focus',
    category: 'fitness',
    evidenceSource: 'ISSN Protein & Hypertrophy Stand (1.6–2.0 g/kg)',
    heroImage: '/images/diets/muscle-protein-bowl.jpg',
    badge: 'High Protein · Surplus',
    summary: 'Distributes 25–40g bioavailable protein every 3–4 hours with clean complex carbohydrates to maximize muscle protein synthesis.',
    sugarMaxG: 30,
    sodiumMaxMg: 2300,
    waterTargetGlasses: 12,
    recommendedFoods: ['Paneer, tofu, soya chunks, eggs, chicken breast, fish', 'Moong/besan chilla, roasted chana, oats, brown rice, curd'],
    foodsToLimit: ['Empty fried fast food, alcohol (blunts MPS), sugary sodas'],
    clinicalSafetyNotes: ['Aim for 1.6–2.0 g/kg protein split evenly across 4–5 meals.', 'Include fast+slow protein & carbs within 90 minutes post-training.'],
    diseaseRule: { key: 'muscle_gain', conditionLabel: 'Muscle Hypertrophy Focus', avoidSummary: 'alcohol & deep-fried junk displacing lean protein', eatSummary: 'paneer, eggs, chicken/soya, oats & complex carbs' },
    avoidPatterns: [
      { regex: /\b(alcohol|beer|whisky|rum|vodka|deep fried|donut)\b/i, reason: 'alcohol and empty calories impair muscle recovery' },
    ],
    computeTargets: ({ tdee, weightKg, gender }) => {
      const base = tdee ? tdee * 1.13 : (gender === 'female' ? 2100 : 2550);
      return calcMacroSet({ calories: base, proteinPct: 0.28, carbPct: 0.48, fatPct: 0.24, fiberG: 32, weightKg, proteinPerKg: 1.8 });
    },
    slots: {
      early_morning: { image: '/images/diets/weight-gain-smoothie-nuts.jpg', veg: 'Warm water + 1 banana + 6 soaked almonds (pre-workout fuel)', tip: 'Fast glycogen top-up before morning training' },
      breakfast: { image: '/images/diets/diabetic-chilla-plate.jpg', veg: '3 Besan-paneer stuffed chillas (100g paneer) + curd + 1 bowl oats', egg: '4 egg whites + 2 whole eggs omelette + 2 whole wheat toasts + peanut butter', non_veg: 'Egg bhurji (3 whole + 3 whites) + 1 large oatmeal milk bowl', tip: '~35–40g protein kicks off anabolic signaling' },
      mid_morning: { image: '/images/diets/weight-gain-smoothie-nuts.jpg', veg: 'Roasted chana (40g) + 250ml milk / high-protein buttermilk', tip: 'Steady amino acid pool before lunch' },
      lunch: { image: '/images/diets/muscle-protein-bowl.jpg', veg: 'Steamed brown rice + 2 rotis + 150g paneer/soya chunk curry + thick dal + kachumber salad', egg: 'Steamed rice + 2 rotis + 4 egg curry + dal + cucumber salad', non_veg: '200g grilled/baked chicken breast or fish + steamed rice + 1.5 katori dal + veggies', tip: 'Complete carb + leucine-rich protein anchor' },
      evening_snack: { image: '/images/diets/weight-gain-smoothie-nuts.jpg', veg: 'Post-workout: Banana oats smoothie with 150g Greek curd/paneer or 1 scoop whey', tip: 'Post-training recovery & glycogen replenishment' },
      dinner: { image: '/images/diets/clean-salad-soup-dinner.jpg', veg: '150g paneer/tofu bhurji + 2 rotis + sautéed greens & moong sprouts', non_veg: '180g tandoori chicken / fish tikka + 2 rotis + lentil soup + veggies', tip: 'Slow-digesting protein supports overnight repair' },
      bedtime: { image: '/images/diets/weight-gain-smoothie-nuts.jpg', veg: '200ml warm low-fat milk with pinch of nutmeg/cardamom', tip: 'Casein protein feeds muscles overnight' },
    },
  },

  {
    key: 'lean_weight_loss',
    title: 'Lean Weight Loss Diet',
    shortTitle: 'Lean Weight Loss',
    category: 'fitness',
    evidenceSource: 'ISSN Calorie Deficit & Lean Retention',
    heroImage: '/images/diets/clean-salad-soup-dinner.jpg',
    badge: 'Calorie Deficit · High Satiety',
    summary: 'Sustained 20% calorie deficit powered by high protein (1.4–1.6 g/kg) and high-volume fiber to burn fat while keeping muscle.',
    sugarMaxG: 20,
    sodiumMaxMg: 2000,
    waterTargetGlasses: 11,
    recommendedFoods: ['Moong sprouts, egg whites, low-fat paneer/tofu, clear soups', 'Steamed veggies, cucumber/kachumber, oats, makhana, 1-tsp oil cooking'],
    foodsToLimit: ['Deep-fried snacks, sugary drinks, creamy gravies, oversized white-rice portions'],
    clinicalSafetyNotes: ['Never drop below safe minimum calories (1,300 F / 1,500 M).', 'Drink 1 glass of water 15 min before lunch and dinner for natural portion control.'],
    diseaseRule: { key: 'lean_weight_loss', conditionLabel: 'Lean Fat Loss', avoidSummary: 'deep-fried snacks, sugary shakes & pastries', eatSummary: 'high-protein sprouts/egg-whites, greens & clear soups' },
    avoidPatterns: [
      { regex: /\b(deep fried|fries|burger|pizza|soda|milkshake|cake|brownie|samosa|kachori)\b/i, reason: 'calorie-dense foods stall fat-loss deficit' },
    ],
    computeTargets: ({ tdee, weightKg, gender }) => {
      const floor = gender === 'female' ? 1300 : 1500;
      const base = tdee ? Math.max(floor, tdee * 0.80) : (gender === 'female' ? 1400 : 1650);
      return calcMacroSet({ calories: base, proteinPct: 0.30, carbPct: 0.40, fatPct: 0.28, fiberG: 34, weightKg, proteinPerKg: 1.5 });
    },
    slots: {
      early_morning: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Warm jeera/lemon water + 4 soaked almonds', tip: 'Hydration boost before calories' },
      breakfast: { image: '/images/diets/diabetic-chilla-plate.jpg', veg: '2 Moong dal chillas stuffed with grated paneer (60g) + mint chutney', egg: '4 egg white bhurji with veggies + 1 multigrain toast', non_veg: 'Vegetable omelette (3 whites + 1 whole egg) + 1 small oats bowl', tip: 'High volume + protein stops mid-morning cravings' },
      mid_morning: { image: '/images/diets/brat-gut-soothe.jpg', veg: '1 bowl papaya or apple slices + green tea', tip: 'Low-calorie soluble fiber' },
      lunch: { image: '/images/diets/dash-balanced-thali.jpg', veg: 'Large kachumber salad first + 1 multigrain roti + 1.5 katori yellow dal + green veg + thin chaas', egg: 'Large salad + 1 roti + 2 boiled eggs + 1 katori dal + chaas', non_veg: '150g grilled chicken/fish + sautéed broccoli/beans + 1 small bowl dal-rice', tip: 'Eat salad & dal first; keep oil <= 1 tsp/meal' },
      evening_snack: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: '25g roasted makhana or 1 bowl moong sprouts + black coffee/green tea (no sugar)', tip: '<130 kcal high-crunch snack' },
      dinner: { image: '/images/diets/clean-salad-soup-dinner.jpg', veg: 'Warm lentil-veggie soup + 100g grilled tofu/paneer + sautéed lauki/beans (skip roti at night)', non_veg: '150g clear chicken & vegetable soup + grilled herbs veggies', tip: 'Low-carb, protein-rich light dinner' },
      bedtime: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Warm herbal/chamomile tea', tip: 'Zero calories post-dinner' },
    },
  },

  {
    key: 'weight_gain',
    title: 'Healthy Weight Gain Diet',
    shortTitle: 'Weight Gain',
    category: 'fitness',
    evidenceSource: 'Clean Nutrient-Dense Surplus (+400–550 kcal)',
    heroImage: '/images/diets/weight-gain-smoothie-nuts.jpg',
    badge: '+450 kcal Healthy Surplus',
    summary: 'Adds clean, healthy calories using whole Indian staples, nuts, dairy, complex carbs, and steady protein rather than junk.',
    sugarMaxG: 35,
    sodiumMaxMg: 2300,
    waterTargetGlasses: 10,
    recommendedFoods: ['Oats-banana-peanut smoothie, paneer/aloo paratha + curd', 'Whole milk, dates, soaked almonds/walnuts, dal-rice with 1 tsp ghee, chicken/eggs'],
    foodsToLimit: ['Trans-fat bakery snacks, skipping meals, filling up on plain tea/soda before meals'],
    clinicalSafetyNotes: ['Add calorie density via healthy fats (nuts, peanut butter, moderate ghee) rather than fried fast food.', 'Never skip meals; use liquid smoothies between main meals if appetite fills early.'],
    diseaseRule: { key: 'weight_gain', conditionLabel: 'Healthy Weight Gain', avoidSummary: 'skipping meals & trans-fat fast food', eatSummary: 'banana-nut smoothies, paneer/paratha, rice-dal & dry fruits' },
    avoidPatterns: [],
    computeTargets: ({ tdee, weightKg, gender }) => {
      const base = tdee ? tdee * 1.18 : (gender === 'female' ? 2150 : 2650);
      return calcMacroSet({ calories: Math.max(1900, base), proteinPct: 0.22, carbPct: 0.50, fatPct: 0.28, fiberG: 28, weightKg, proteinPerKg: 1.5 });
    },
    slots: {
      early_morning: { image: '/images/diets/weight-gain-smoothie-nuts.jpg', veg: '6 soaked almonds + 4 walnuts + 3 dates + 1 glass warm milk', tip: '~240 nutrient-dense morning calories' },
      breakfast: { image: '/images/diets/weight-gain-smoothie-nuts.jpg', veg: '2 Stuffed paneer/aloo parathas with curd OR large banana-peanut butter oats smoothie bowl', egg: '2 parathas with curd + 2 boiled/scrambled eggs', non_veg: '3-egg masala omelette with 2 buttered whole wheat toasts + banana shake', tip: 'Calorie-dense breakfast builds healthy surplus early' },
      mid_morning: { image: '/images/diets/brat-gut-soothe.jpg', veg: '1 bowl fruit curd parfait / mango-banana bowl with pumpkin seeds', tip: 'Easy non-filling energy bridge' },
      lunch: { image: '/images/diets/muscle-protein-bowl.jpg', veg: '1.5 bowls steamed rice + 2 rotis + rajma/paneer masala + thick dal (1 tsp ghee) + raita', egg: 'Rice + 2 rotis + 3 egg curry + dal + curd', non_veg: 'Rice + 2 rotis + 180g home-style chicken curry + dal + raita', tip: 'Complete high-calorie wholesome Indian thali' },
      evening_snack: { image: '/images/diets/weight-gain-smoothie-nuts.jpg', veg: 'Peanut-jaggery chikki + banana milkshake OR poha/upma with roasted peanuts', tip: '~350 kcal healthy afternoon boost' },
      dinner: { image: '/images/diets/dash-balanced-thali.jpg', veg: '2 soft rotis + palak paneer/dal khichdi with ghee + veggie curry', non_veg: '2 rotis + steamed rice + 150g chicken/fish curry + mixed veg', tip: 'Substantial but easy to sleep on' },
      bedtime: { image: '/images/diets/weight-gain-smoothie-nuts.jpg', veg: '1 glass warm turmeric/cardamom whole milk with 2 dates', tip: 'Supports overnight recovery & surplus' },
    },
  },

  {
    key: 'maintain_health',
    title: 'Maintain Good Health Diet',
    shortTitle: 'Maintain Health',
    category: 'fitness',
    evidenceSource: 'ICMR-NIN 2024 MyPlate for the Day',
    heroImage: '/images/diets/dash-balanced-thali.jpg',
    badge: 'Balanced Wellness',
    summary: 'Follows ICMR-NIN MyPlate proportions: balanced whole grains, millets, pulses, seasonal vegetables, probiotic curd & healthy fats.',
    sugarMaxG: 25,
    sodiumMaxMg: 2100,
    waterTargetGlasses: 9,
    recommendedFoods: ['Whole-wheat rotis, dal, poha, idli, oats, seasonal veggies', 'Fresh curd/chaas, seasonal fruits, handful of mixed nuts & seeds'],
    foodsToLimit: ['Ultra-processed packaged snacks, excess added sugar & deep-fried street foods'],
    clinicalSafetyNotes: ['Aim for 3–4 colors of vegetables/fruits daily plus 1 fermented probiotic food (curd/idli).'],
    diseaseRule: { key: 'maintain_health', conditionLabel: 'Balanced Maintenance', avoidSummary: 'ultra-processed snacks & excess refined sugar', eatSummary: 'balanced dal-roti-sabzi-curd thali & seasonal fruit' },
    avoidPatterns: [],
    computeTargets: ({ tdee, weightKg, gender }) => {
      const base = tdee ? tdee * 1.0 : (gender === 'female' ? 1800 : 2100);
      return calcMacroSet({ calories: Math.max(1500, base), proteinPct: 0.20, carbPct: 0.50, fatPct: 0.28, fiberG: 30, weightKg, proteinPerKg: 1.1 });
    },
    slots: {
      early_morning: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: '1 glass lukewarm water + 5 soaked almonds & 1 walnut', tip: 'Gentle digestive start' },
      breakfast: { image: '/images/diets/brat-gut-soothe.jpg', veg: 'Vegetable poha / 3 steamed idlis with sambar OR oats porridge with seeds', egg: 'Vegetable upma/poha + 2 boiled eggs', non_veg: '2-egg vegetable omelette + 2 phulkas/toasts', tip: 'Slow-release energy through noon' },
      mid_morning: { image: '/images/diets/diabetic-chilla-plate.jpg', veg: '1 seasonal fruit (apple, guava, orange, or pomegranate)', tip: 'Natural antioxidants & vitamin C' },
      lunch: { image: '/images/diets/dash-balanced-thali.jpg', veg: '2 phulkas + 1 bowl rice + 1 katori dal + seasonal veg sabzi + kachumber salad + curd', egg: '2 phulkas + rice + dal + 2 egg curry + curd', non_veg: '2 phulkas + small rice bowl + 120g fish/chicken curry + sabzi + curd', tip: 'Half plate veggies & dal, quarter grain, quarter protein' },
      evening_snack: { image: '/images/diets/weight-gain-smoothie-nuts.jpg', veg: 'Tea/coffee (low sugar) + roasted makhana or chana', tip: 'Light bridging snack' },
      dinner: { image: '/images/diets/khichdi-recovery-bowl.jpg', veg: '2 phulkas or 1 bowl dal khichdi + mixed veg sabzi/palak', non_veg: '2 phulkas + light grilled chicken/dal + lauki sabzi', tip: 'Light & restorative evening meal' },
      bedtime: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Plain warm water or 150ml warm milk', tip: 'Supports calm sleep' },
    },
  },

  {
    key: 'fever',
    title: 'Fever Recovery Diet',
    shortTitle: 'Fever Diet',
    category: 'acute',
    evidenceSource: 'Clinical Acute Febrile Nutrition Guidelines',
    heroImage: '/images/diets/khichdi-recovery-bowl.jpg',
    badge: 'Soft · High Hydration',
    summary: 'High-hydration, easy-to-digest warm carbs & light protein to offset elevated fever metabolism without straining digestion.',
    sugarMaxG: 30,
    sodiumMaxMg: 2100,
    waterTargetGlasses: 12,
    recommendedFoods: ['Warm moong dal khichdi, dal ka pani, soft dalia, steamed idli', 'ORS, tender coconut water, clear veggie/chicken soup, stewed apple'],
    foodsToLimit: ['Heavy fried foods, spicy oily curries, ice-cold drinks/ice cream, red meat'],
    clinicalSafetyNotes: ['Sip warm water, ORS, or clear broth every hour to replace sweat & fever fluid losses.', 'Small frequent meals (every 2–3 hrs) prevent nausea and energy crashes.'],
    diseaseRule: { key: 'fever', conditionLabel: 'Fever Recovery Care', avoidSummary: 'oily/spicy fried food, heavy meat & ice-cold drinks', eatSummary: 'warm moong khichdi, dal pani, coconut water, soups & soft idli' },
    avoidPatterns: [
      { regex: /\b(ice cream|chilled|cold drink|samosa|pakora|biryani|mutton|spicy|fried)\b/i, reason: 'heavy, fried, or ice-cold foods strain digestion during fever' },
    ],
    computeTargets: ({ tdee, weightKg, gender }) => {
      const base = tdee ? tdee * 1.05 : (gender === 'female' ? 1800 : 2100);
      return calcMacroSet({ calories: Math.max(1600, base), proteinPct: 0.20, carbPct: 0.57, fatPct: 0.22, fiberG: 20, weightKg, proteinPerKg: 1.2 });
    },
    slots: {
      early_morning: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: '1 glass lukewarm water or mild ginger-tulsi infusion', tip: 'Rehydrates gently after overnight fever sweat' },
      breakfast: { image: '/images/diets/brat-gut-soothe.jpg', veg: 'Soft vegetable dalia (broken wheat porridge) OR 3 warm steamed idlis', egg: 'Soft dalia + 2 boiled egg whites (mashed soft)', non_veg: 'Soft oats porridge + 2 poached egg whites', tip: 'Soft texture saves chewing & digestive energy' },
      mid_morning: { image: '/images/diets/brat-gut-soothe.jpg', veg: 'Fresh tender coconut water or mosambi juice + ripe banana', tip: 'Replenishes potassium & electrolytes' },
      lunch: { image: '/images/diets/khichdi-recovery-bowl.jpg', veg: 'Soft overcooked yellow moong dal khichdi + mashed steamed lauki + small bowl fresh curd', egg: 'Soft moong khichdi + 2 soft-boiled eggs mashed lightly', non_veg: 'Soft white rice + clear chicken bone/meat broth with shredded chicken + lauki', tip: 'Keep spices minimal (pinch of haldi & jeera)' },
      evening_snack: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Steaming clear moong dal pani (broth) or vegetable soup + plain crackers/toast', tip: 'Warm fluids soothe body aches & chills' },
      dinner: { image: '/images/diets/khichdi-recovery-bowl.jpg', veg: 'Warm thin moong dal soup + 1 soft phulka or small bowl soft rice + stewed apple', non_veg: 'Warm clear chicken-carrot soup + soft white rice', tip: 'Light meal eases fever night rest' },
      bedtime: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Warm water or ORS sips if fever continues', tip: 'Maintain hydration overnight' },
    },
  },

  {
    key: 'loose_motion',
    title: 'Loose Motion / Diarrhea Diet',
    shortTitle: 'Loose Motion',
    category: 'acute',
    evidenceSource: 'WHO Oral Rehydration + Indian BRAT Protocol',
    heroImage: '/images/diets/brat-gut-soothe.jpg',
    badge: 'Low Residue · ORS',
    summary: 'Binding, low-residue Indian BRAT foods (banana, white rice, stewed apple, dry toast, thin chaas & moong dal) plus heavy rehydration.',
    sugarMaxG: 25,
    sodiumMaxMg: 2300,
    waterTargetGlasses: 13,
    recommendedFoods: ['Boiled white rice, watery moong khichdi, ripe banana, stewed apple', 'ORS solution, rice water (kanji), thin salted buttermilk (chaas), steamed idli'],
    foodsToLimit: ['Chili/spices, fried food, raw high-fiber salads, full-fat milk excess, coffee/soda, rajma/chole'],
    clinicalSafetyNotes: ['Sip WHO-style ORS or salted rice kanji after every loose stool.', 'Prefer fermented curd/thin buttermilk over plain milk; reintroduce fiber gradually after 48h recovery.'],
    diseaseRule: { key: 'loose_motion', conditionLabel: 'Loose Motion / Gut Rest', avoidSummary: 'spicy chilli, oily fried food, milk excess, coffee & raw salads', eatSummary: 'ripe banana, soft white rice, moong khichdi, stewed apple & ORS/chaas' },
    avoidPatterns: [
      { regex: /\b(chili|chilli|spicy|fried|samosa|pakora|rajma|chole|coffee|cola|salad|biryani|pickle)\b/i, reason: 'spices, excess fiber, fat, and caffeine worsen loose motions' },
    ],
    computeTargets: ({ tdee, weightKg, gender }) => {
      const base = tdee ? tdee * 0.90 : (gender === 'female' ? 1450 : 1700);
      return calcMacroSet({ calories: Math.max(1350, base), proteinPct: 0.17, carbPct: 0.64, fatPct: 0.18, fiberG: 14, weightKg, proteinPerKg: 1.0 });
    },
    slots: {
      early_morning: { image: '/images/diets/brat-gut-soothe.jpg', veg: '1 glass ORS or lukewarm salted lemon-sugar water + 1/2 ripe banana', tip: 'Restores sodium-glucose cotransport immediately' },
      breakfast: { image: '/images/diets/brat-gut-soothe.jpg', veg: '2 soft steamed white idlis (no spicy chutney) OR plain white toast + 1 ripe banana', egg: '2 plain white breads + 2 plain boiled egg whites (light salt)', non_veg: 'Soft white rice porridge with salt + 2 boiled egg whites', tip: 'Low-residue binding carbs calm gut motility' },
      mid_morning: { image: '/images/diets/brat-gut-soothe.jpg', veg: '1 bowl mashed stewed apple (skin peeled) + 1 glass rice kanji/ORS', tip: 'Apple pectin helps bind watery stools' },
      lunch: { image: '/images/diets/khichdi-recovery-bowl.jpg', veg: 'Very soft watery white-rice moong dal khichdi (zero oil/chili) + 1 glass thin roasted-jeera buttermilk (chaas)', egg: 'Soft white rice + thin moong dal soup + 1 boiled egg white + curd', non_veg: 'Soft white rice + clear fat-skimmed chicken broth + fresh curd', tip: 'Yogurt probiotics restore healthy gut flora' },
      evening_snack: { image: '/images/diets/brat-gut-soothe.jpg', veg: 'Pomegranate seeds/fresh juice or arrowroot/plain toast + ORS glass', tip: 'Natural astringent tannins calm bowel' },
      dinner: { image: '/images/diets/khichdi-recovery-bowl.jpg', veg: 'Small bowl curd-rice (soft white rice mixed with fresh sweet curd) + boiled mashed potato/lauki', non_veg: 'Clear salted broth + soft white rice & steamed carrot puree', tip: 'Zero oil or red chili at night' },
      bedtime: { image: '/images/diets/brat-gut-soothe.jpg', veg: '200ml ORS or boiled cooled water', tip: 'Prevents nocturnal dehydration' },
    },
  },

  {
    key: 'jaundice',
    title: 'Jaundice / Liver Recovery Diet',
    shortTitle: 'Jaundice / Liver',
    category: 'acute',
    evidenceSource: 'Clinical Hepatology Bile-Sparing Protocol',
    heroImage: '/images/diets/khichdi-recovery-bowl.jpg',
    badge: 'Ultra Low-Fat · Zero Alcohol',
    summary: 'Ultra-low-fat, high easy-carb hepatic support so an inflamed liver recovers bile flow cleanly without fat overload.',
    sugarMaxG: 35,
    sodiumMaxMg: 1800,
    waterTargetGlasses: 11,
    recommendedFoods: ['Fat-free moong dal pani, boiled white rice, dry phulka (no ghee)', 'Steamed idli, mashed lauki/tori, ripe papaya, banana, home mosambi juice, skimmed chaas'],
    foodsToLimit: ['Alcohol (strict zero), ALL fried food, butter/ghee/oil gravies, red meat, street juices, heavy herbal/turmeric tonics'],
    clinicalSafetyNotes: [
      'ABSOLUTE ZERO ALCOHOL & ZERO DEEP-FRIED FATS: Impaired bile cannot digest fats; keep fat <= 15% of calories.',
      'Avoid unhygienic street sugarcane/fruit juices and concentrated herbal/turmeric supplements which can worsen drug/herb liver stress.',
    ],
    diseaseRule: { key: 'jaundice', conditionLabel: 'Jaundice Liver Recovery', avoidSummary: 'alcohol, butter/ghee/fried food, heavy curries, red meat & street juices', eatSummary: 'oil-free moong khichdi, dal pani, steamed idli, lauki, papaya & chaas' },
    avoidPatterns: [
      { regex: /\b(alcohol|beer|whisky|wine|rum|ghee|butter|cream|fried|samosa|pakora|puri|mutton|pork|dal makhani|paneer butter|biryani)\b/i, reason: 'fats and alcohol overload an inflamed jaundiced liver' },
    ],
    computeTargets: ({ tdee, weightKg, gender }) => {
      const base = tdee ? tdee * 1.0 : (gender === 'female' ? 1650 : 1950);
      return calcMacroSet({ calories: Math.max(1500, base), proteinPct: 0.17, carbPct: 0.67, fatPct: 0.15, fiberG: 22, weightKg, proteinPerKg: 1.0 });
    },
    slots: {
      early_morning: { image: '/images/diets/brat-gut-soothe.jpg', veg: '1 glass clean boiled lukewarm water or home glucose-electrolyte water', tip: 'Hydrates liver without fat strain' },
      breakfast: { image: '/images/diets/brat-gut-soothe.jpg', veg: '2–3 fat-free steamed idlis OR plain water-cooked dalia + 1 ripe banana', egg: '2 plain white toasts (no butter) + 2 boiled egg whites (discard yolk)', non_veg: 'Plain dalia + 2 boiled egg whites (no yolk/oil)', tip: 'Keep fats < 3g at breakfast (egg yolk & butter skipped)' },
      mid_morning: { image: '/images/diets/brat-gut-soothe.jpg', veg: '1 bowl ripe papaya or home-squeezed hygienic sweet lime (mosambi) juice', tip: 'Easy carbohydrates replenish liver glycogen' },
      lunch: { image: '/images/diets/khichdi-recovery-bowl.jpg', veg: 'Soft steamed rice or 2 dry phulkas (NO ghee) + fat-free yellow moong dal + boiled mashed lauki + fat-free skimmed buttermilk', egg: '2 dry phulkas + fat-free moong dal + 2 poached/boiled egg whites + mashed lauki', non_veg: 'Soft rice + thin moong dal + boiled carrot/lauki + fat-skimmed curd (save chicken for later recovery)', tip: 'Zero tadka/tempering oil; season with mild cumin only' },
      evening_snack: { image: '/images/diets/brat-gut-soothe.jpg', veg: 'Stewed peeled apple + 1 glass skimmed chaas or coconut water', tip: 'Soothing & liver-friendly' },
      dinner: { image: '/images/diets/khichdi-recovery-bowl.jpg', veg: 'Oil-free thin moong dal khichdi with boiled tori/pumpkin puree', non_veg: 'Oil-free vegetable rice porridge + moong dal pani', tip: 'Eat early & small portions for bile comfort' },
      bedtime: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Boiled cooled water', tip: 'Skip heavy night milk' },
    },
  },

  {
    key: 'cough_cold',
    title: 'Cough & Cold Relief Diet',
    shortTitle: 'Cough & Cold',
    category: 'acute',
    evidenceSource: 'Warm Hydration + Anti-Inflammatory Recovery',
    heroImage: '/images/diets/cough-cold-warm-infusion.jpg',
    badge: 'Warm Soothing · Vit C',
    summary: 'Keeps airways moist with warm herbal infusions, ginger-tulsi broths, zinc-rich protein, and room-temperature Vitamin C fruits.',
    sugarMaxG: 25,
    sodiumMaxMg: 2100,
    waterTargetGlasses: 11,
    recommendedFoods: ['Warm ginger-tulsi tea, garlic-pepper rasam, clear veg/chicken soup', 'Warm haldi-pepper milk, soft khichdi, boiled eggs, room-temp guava/amla/orange'],
    foodsToLimit: ['Ice-cold beverages, ice cream, chilled sodas, oily/fried fritters that irritate throat'],
    clinicalSafetyNotes: ['Serve ALL fluids warm or room temperature — never chilled.', 'A teaspoon of honey in warm water calms cough (adults/children >1 yr only).'],
    diseaseRule: { key: 'cough_cold', conditionLabel: 'Cough & Cold Soothing', avoidSummary: 'ice-cold water/sodas, ice cream & deep-fried oily snacks', eatSummary: 'warm ginger-tulsi tea, clear soups, rasam & haldi milk' },
    avoidPatterns: [
      { regex: /\b(ice cream|iced|slush|chilled soda|cold drink|cold milk|pakora|samosa)\b/i, reason: 'chilled and deep-fried foods aggravate throat irritation and congestion' },
    ],
    computeTargets: ({ tdee, weightKg, gender }) => {
      const base = tdee ? tdee * 1.0 : (gender === 'female' ? 1700 : 2000);
      return calcMacroSet({ calories: Math.max(1500, base), proteinPct: 0.20, carbPct: 0.52, fatPct: 0.28, fiberG: 26, weightKg, proteinPerKg: 1.15 });
    },
    slots: {
      early_morning: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Warm ginger, tulsi, black pepper & lemon infusion (optional 1 tsp honey)', tip: 'Loosens morning nasal/chest congestion' },
      breakfast: { image: '/images/diets/diabetic-chilla-plate.jpg', veg: 'Warm oats porridge with crushed walnuts + pinch of cinnamon OR warm vegetable upma', egg: 'Warm masala/pepper egg omelette (2 eggs) + 2 warm toasts + ginger tea', non_veg: 'Warm pepper-garlic scrambled eggs + vegetable oats', tip: 'Warm temperature eases swallowing' },
      mid_morning: { image: '/images/diets/clean-salad-soup-dinner.jpg', veg: 'Room-temperature guava or Indian gooseberry (amla) + warm herbal water', tip: 'Natural Vitamin C supports immune defense' },
      lunch: { image: '/images/diets/dash-balanced-thali.jpg', veg: '2 warm phulkas + garlic-jeera yellow dal + sautéed palak/methi + warm garlic rasam', egg: 'Steamed warm rice + pepper garlic rasam + 2 boiled eggs + sabzi', non_veg: 'Steamed warm rice + warm pepper chicken soup/curry + greens', tip: 'Garlic & black pepper act as gentle natural decongestants' },
      evening_snack: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Hot clear vegetable / lentil broth soup with crushed ginger & coriander', tip: 'Hydrating steam soothes sore throat' },
      dinner: { image: '/images/diets/clean-salad-soup-dinner.jpg', veg: 'Hot moong dal khichdi + warm steamed veggies with mild turmeric', non_veg: 'Hot chicken & sweetcorn/veggie clear soup + 1 soft phulka', tip: 'Keep dinner light so nasal breathing stays clear during sleep' },
      bedtime: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Warm haldi (turmeric) milk with a pinch of black pepper (or warm oat milk)', tip: 'Classic soothing nightcap for cough calm' },
    },
  },

  {
    key: 'kidney_uric',
    title: 'Kidney & Uric Acid Care Diet',
    shortTitle: 'Kidney / Uric Acid',
    category: 'clinical',
    evidenceSource: 'KDOQI Conservative Renal + Low-Purine Care',
    heroImage: '/images/diets/clean-salad-soup-dinner.jpg',
    badge: 'Low Sodium · Low Purine',
    summary: 'Measured moderate protein, strict low sodium, and purine-safe Indian staples that protect kidney filtration and reduce uric acid.',
    sugarMaxG: 25,
    sodiumMaxMg: 1500,
    waterTargetGlasses: 9,
    recommendedFoods: ['Bottle gourd (lauki), cucumber, apple, berries, oats, phulka', 'Measured paneer or egg whites, fresh curd'],
    foodsToLimit: ['Organ meats, mutton, shellfish, beer, fructose sodas, high-salt pickles/chips'],
    clinicalSafetyNotes: ['Keep sodium <= 1,500 mg/day and avoid high-purine red meats/shellfish.', 'If your nephrologist gave specific fluid or potassium restrictions, always follow them.'],
    diseaseRule: { key: 'kidney_uric', conditionLabel: 'Kidney / Uric Acid Care', avoidSummary: 'red/organ meat, shellfish, beer/colas & high salt', eatSummary: 'lauki, cucumber, apple, measured paneer/egg whites & phulka' },
    avoidPatterns: [
      { regex: /\b(mutton|liver|kidney meat|shellfish|prawn|sardine|anchovy|cola|fructose|beer|pickle)\b/i, reason: 'high purines/sodium strain kidneys and elevate uric acid' },
    ],
    computeTargets: ({ tdee, weightKg, gender }) => {
      const base = tdee ? tdee * 0.98 : (gender === 'female' ? 1650 : 1900);
      return calcMacroSet({ calories: Math.max(1450, base), proteinPct: 0.16, carbPct: 0.54, fatPct: 0.29, fiberG: 26, weightKg, proteinPerKg: 0.9 });
    },
    slots: {
      early_morning: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Clean lukewarm water (check doctor fluid allowance) + lemon wedge', tip: 'Supports urinary citrate excretion' },
      breakfast: { image: '/images/diets/brat-gut-soothe.jpg', veg: 'Vegetable poha or cooked rolled oats in water + apple slices', egg: 'Plain vegetable poha + 2 egg whites', non_veg: 'Cooked oats bowl + 2 poached egg whites', tip: 'Low purine & controlled protein breakfast' },
      mid_morning: { image: '/images/diets/clean-salad-soup-dinner.jpg', veg: '1 bowl fresh peeled cucumber & pineapple/pear slices', tip: 'Low-purine hydrating fruit' },
      lunch: { image: '/images/diets/dash-balanced-thali.jpg', veg: '2 phulkas + 1 measured katori light moong dal + lauki/tori sabzi + plain curd', egg: '2 phulkas + lauki sabzi + 2 boiled egg whites + curd', non_veg: '2 phulkas + boiled lauki + 90g light grilled white chicken breast (skip red meat)', tip: 'Moderate protein prevents hyperfiltration' },
      evening_snack: { image: '/images/diets/weight-gain-smoothie-nuts.jpg', veg: '20g unsalted puffed rice (murmura) or roasted makhana with herbal tea', tip: 'Zero-purine low-sodium crunch' },
      dinner: { image: '/images/diets/khichdi-recovery-bowl.jpg', veg: 'Light rice & bottle gourd khichdi + small paneer cube portion (50g)', non_veg: '2 soft phulkas + pumpkin sabzi + small poached egg-white/chicken broth', tip: 'Easy evening renal load' },
      bedtime: { image: '/images/diets/cough-cold-warm-infusion.jpg', veg: 'Plain warm water', tip: 'Avoid high-phosphate colas or dairy excess late' },
    },
  },
];

export const THERAPEUTIC_DIET_MAP = new Map(THERAPEUTIC_DIET_PLANS.map((p) => [p.key, p]));

export function listTherapeuticDietSummaries({ member = {}, activityFactor = 1.375 } = {}) {
  const weightKg = member.weightKg != null ? Number(member.weightKg) : null;
  const heightCm = member.heightCm != null ? Number(member.heightCm) : null;
  const gender = String(member.gender || '').toLowerCase();
  let tdee = null;
  if (weightKg) {
    const h = heightCm || (gender === 'female' ? 160 : 172);
    const bmr = gender === 'female' ? 10 * weightKg + 6.25 * h - 150 - 161 : 10 * weightKg + 6.25 * h - 150 + 5;
    tdee = Math.round(bmr * activityFactor);
  }
  return THERAPEUTIC_DIET_PLANS.map((p) => {
    const { calorieTarget, macroTargets } = p.computeTargets({ tdee, weightKg, gender });
    return {
      key: p.key,
      title: p.title,
      shortTitle: p.shortTitle,
      category: p.category,
      badge: p.badge,
      heroImage: p.heroImage,
      evidenceSource: p.evidenceSource,
      summary: p.summary,
      calorieTarget,
      macroTargets,
      sugarMaxG: p.sugarMaxG,
      sodiumMaxMg: p.sodiumMaxMg,
      waterTargetGlasses: p.waterTargetGlasses,
      clinicalSafetyNotes: p.clinicalSafetyNotes,
      recommendedFoods: p.recommendedFoods,
      foodsToLimit: p.foodsToLimit,
    };
  });
}

function pickIndianFoodsForSlot({ slotShare, calorieTarget, macroTargets, dietaryPreference, allergies }) {
  const allergyText = allergies.map((a) => String(a).toLowerCase()).join(' ');
  const blockedAllergy = (foodName) => {
    const n = foodName.toLowerCase();
    if (/lactose|dairy|milk/.test(allergyText) && /(paneer|curd|dahi|raita|milk)/.test(n)) return true;
    if (/gluten|wheat/.test(allergyText) && /(roti|chapati|paratha|dalia)/.test(n)) return true;
    if (/peanut|nut/.test(allergyText) && /(peanut|almond|walnut)/.test(n)) return true;
    return false;
  };
  const allowedPref = (food) => {
    const n = food.name.toLowerCase();
    if (dietaryPreference === 'veg' && /(chicken|egg|fish|mutton|prawn)/.test(n)) return false;
    if (dietaryPreference === 'egg' && /(chicken|fish|mutton|prawn)/.test(n)) return false;
    return !blockedAllergy(food.name);
  };

  const targetKcal = Math.max(60, Math.round(calorieTarget * slotShare));
  const proteinRatio = macroTargets?.proteinG && calorieTarget ? (macroTargets.proteinG * 4) / calorieTarget : 0.22;
  const highProteinFocus = proteinRatio >= 0.25;

  const candidates = INDIAN_FOODS.filter(allowedPref).map((f) => {
    const perServingKcal = (f.per100g.calories * f.typicalServingGrams) / 100;
    const perServingPro = (f.per100g.proteinG * f.typicalServingGrams) / 100;
    const pDense = perServingKcal > 0 ? perServingPro / (perServingKcal / 100) : 0;
    const score = (highProteinFocus ? pDense * 2 : pDense) + (f.foodType === 'protein' ? 4 : f.foodType === 'mixed_dish' ? 3 : 1);
    return { food: f, perServingKcal, score };
  });
  candidates.sort((a, b) => b.score - a.score);

  const primary = candidates.find((c) => Math.abs(c.perServingKcal - targetKcal * 0.6) < 220) || candidates[0];
  const secondary = candidates.find((c) => c.food.name !== primary?.food?.name && c.food.foodType !== primary?.food?.foodType) || candidates[1];

  if (!primary) return 'Home-cooked balanced meal matching your targets';
  if (!secondary || targetKcal < 140) {
    return `${primary.food.name} (~${primary.food.typicalServingGrams}g ${primary.food.servingLabel})`;
  }
  const servings = Math.max(1, Math.min(3, Math.round((targetKcal * 0.65) / Math.max(80, primary.perServingKcal))));
  return `${servings} ${primary.food.servingLabel} ${primary.food.name} + 1 ${secondary.food.servingLabel} ${secondary.food.name}`;
}

export function recommendBestDietPlan({
  goal = null,
  clinicalFlags = {},
  calorieTarget = null,
  macroTargets = null,
  targetMode = 'auto',
} = {}) {
  let key = 'maintain_health';
  let reason = 'Best match for balanced daily wellness';

  if (clinicalFlags?.diabetes) {
    key = 'diabetic';
    reason = 'Best match for blood sugar & glycemic control';
  } else if (clinicalFlags?.kidneyUric) {
    key = 'kidney_uric';
    reason = 'Best match for kidney & uric acid care';
  } else if (clinicalFlags?.hypertension || clinicalFlags?.cholesterol) {
    key = 'hypertension';
    reason = 'Best match for heart & blood pressure (DASH)';
  } else if (goal === 'weight' || goal === 'weight_loss') {
    key = 'lean_weight_loss';
    reason = 'Best match for your Weight Loss goal';
  } else if (goal === 'weight_gain') {
    key = 'weight_gain';
    reason = 'Best match for your Weight Gain goal';
  } else if (goal === 'muscle_gain') {
    key = 'muscle_gain';
    reason = 'Best match for your Muscle Gain goal';
  } else if (goal === 'metabolic') {
    key = 'diabetic';
    reason = 'Best match for Blood Sugar & Metabolic Control';
  } else if (goal === 'cardio') {
    key = 'hypertension';
    reason = 'Best match for Heart & Blood Pressure Care';
  } else if (targetMode === 'manual' && calorieTarget) {
    const pG = Number(macroTargets?.proteinG ?? 0);
    if (calorieTarget >= 2350 && pG >= 120) {
      key = 'muscle_gain';
      reason = 'Best match for your high-protein manual surplus';
    } else if (calorieTarget >= 2300) {
      key = 'weight_gain';
      reason = 'Best match for your manual calorie surplus';
    } else if (calorieTarget <= 1700) {
      key = 'lean_weight_loss';
      reason = 'Best match for your manual calorie deficit';
    }
  }

  const plan = THERAPEUTIC_DIET_MAP.get(key) || THERAPEUTIC_DIET_PLANS[0];
  return {
    key: plan.key,
    title: plan.title,
    shortTitle: plan.shortTitle,
    badge: plan.badge,
    heroImage: plan.heroImage,
    evidenceSource: plan.evidenceSource,
    reason,
  };
}

/**
 * Builds the 7-node visual timeline roadmap for either a therapeutic diet preset OR manual macro targets.
 */
export function buildDietTimelineRoadmap({
  planKey = null,
  recommendedPlanKey = null,
  targetMode = 'auto',
  calorieTarget = null,
  macroTargets = null,
  dietaryPreference = 'veg',
  allergies = [],
  mealWindows = {},
} = {}) {
  const effectiveKcal = calorieTarget || 1900;
  const effectiveMacros = {
    proteinG: macroTargets?.proteinG ?? Math.round((effectiveKcal * 0.22) / 4),
    carbsG: macroTargets?.carbsG ?? Math.round((effectiveKcal * 0.48) / 4),
    fatG: macroTargets?.fatG ?? Math.round((effectiveKcal * 0.28) / 9),
    fiberG: macroTargets?.fiberG ?? 28,
  };

  const preset = planKey && planKey !== 'manual' ? THERAPEUTIC_DIET_MAP.get(planKey) : null;
  const fallbackPreset = THERAPEUTIC_DIET_MAP.get(recommendedPlanKey || 'maintain_health') || THERAPEUTIC_DIET_MAP.get('maintain_health');
  let remKcal = Math.round(effectiveKcal);
  let remP = Math.round(effectiveMacros.proteinG);
  let remC = Math.round(effectiveMacros.carbsG);
  let remF = Math.round(effectiveMacros.fatG);
  let remFib = Math.round(effectiveMacros.fiberG);

  return SLOT_BLUEPRINT.map((bp, idx) => {
    const isLast = idx === SLOT_BLUEPRINT.length - 1;
    const win = mealWindows?.[bp.mealType] || {};
    const slotKcal = isLast ? remKcal : Math.round(effectiveKcal * bp.share);
    const pG = isLast ? remP : Math.round(effectiveMacros.proteinG * bp.share);
    const cG = isLast ? remC : Math.round(effectiveMacros.carbsG * bp.share);
    const fG = isLast ? remF : Math.round(effectiveMacros.fatG * bp.share);
    const fibG = isLast ? remFib : Math.round(effectiveMacros.fiberG * bp.share);
    remKcal -= slotKcal; remP -= pG; remC -= cG; remF -= fG; remFib -= fibG;

    const slotCfg = preset?.slots?.[bp.key] || fallbackPreset?.slots?.[bp.key];
    let titleText;
    let tipText = null;
    let image = '/images/diets/dash-balanced-thali.jpg';

    if (slotCfg) {
      const rawPick = dietaryPreference === 'non_veg'
        ? (slotCfg.non_veg || slotCfg.egg || slotCfg.veg)
        : dietaryPreference === 'egg'
          ? (slotCfg.egg || slotCfg.veg)
          : slotCfg.veg;
      titleText = filterAllergy(rawPick, allergies);
      tipText = preset ? slotCfg.tip : null;
      image = slotCfg.image || preset?.heroImage || fallbackPreset?.heroImage || image;
    } else {
      titleText = bp.key === 'early_morning'
        ? filterAllergy('Lukewarm water + 4 soaked almonds', allergies)
        : bp.key === 'bedtime'
          ? 'Herbal infusion or plain water'
          : pickIndianFoodsForSlot({
            slotShare: bp.share,
            calorieTarget: effectiveKcal,
            macroTargets: effectiveMacros,
            dietaryPreference,
            allergies,
          });
      image = bp.key === 'breakfast' || bp.key === 'mid_morning'
        ? '/images/diets/diabetic-chilla-plate.jpg'
        : bp.key === 'dinner'
          ? '/images/diets/clean-salad-soup-dinner.jpg'
          : bp.key === 'lunch'
            ? (effectiveMacros.proteinG / (effectiveKcal / 400) > 25 ? '/images/diets/muscle-protein-bowl.jpg' : '/images/diets/dash-balanced-thali.jpg')
            : '/images/diets/weight-gain-smoothie-nuts.jpg';
    }

    return {
      slotKey: bp.key,
      mealType: bp.mealType,
      label: bp.label,
      start: (['breakfast', 'lunch', 'dinner'].includes(bp.key) && win.start) ? win.start : bp.defaultStart,
      end: (['breakfast', 'lunch', 'dinner'].includes(bp.key) && win.end) ? win.end : bp.defaultEnd,
      image,
      targetCalories: Math.max(0, slotKcal),
      macroTargets: {
        proteinG: Math.max(0, pG),
        carbsG: Math.max(0, cG),
        fatG: Math.max(0, fG),
        fiberG: Math.max(0, fibG),
      },
      title: titleText,
      tip: tipText,
      allergyFiltered: allergies.length > 0,
    };
  });
}
