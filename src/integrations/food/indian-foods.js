/**
 * Curated Indian & South-Asian Food Composition reference (per 100 g edible cooked weight),
 * aligned with ICMR-NIN Indian Food Composition Tables (IFCT) & standard home recipes.
 * Used as a regional nutrition fallback when USDA FoodData Central has no close dish match.
 */
export const INDIAN_FOODS = [
  // Flatbreads & Grains
  {
    name: 'Whole Wheat Roti / Chapati',
    aliases: ['roti', 'chapati', 'chappati', 'phulka', 'wheat roti', 'whole wheat roti', 'fulka'],
    foodType: 'grain_starch',
    typicalServingGrams: 35,
    servingLabel: 'piece',
    per100g: { calories: 264, proteinG: 8.8, carbsG: 52.0, fatG: 2.2, fiberG: 7.4, sugarG: 1.2, sodiumMg: 180 },
  },
  {
    name: 'Plain Paratha',
    aliases: ['paratha', 'plain paratha', 'tawa paratha', 'lachha paratha'],
    foodType: 'grain_starch',
    typicalServingGrams: 60,
    servingLabel: 'piece',
    per100g: { calories: 320, proteinG: 7.6, carbsG: 46.5, fatG: 11.4, fiberG: 5.5, sugarG: 1.4, sodiumMg: 290 },
  },
  {
    name: 'Aloo Paratha',
    aliases: ['aloo paratha', 'stuffed potato paratha'],
    foodType: 'grain_starch',
    typicalServingGrams: 110,
    servingLabel: 'piece',
    per100g: { calories: 258, proteinG: 5.8, carbsG: 39.0, fatG: 8.8, fiberG: 4.1, sugarG: 1.6, sodiumMg: 340 },
  },
  {
    name: 'Steamed White Rice (Cooked)',
    aliases: ['steamed rice', 'boiled rice', 'basmati rice', 'jeera rice', 'chawal', 'plain cooked rice'],
    foodType: 'grain_starch',
    typicalServingGrams: 150,
    servingLabel: 'bowl',
    per100g: { calories: 130, proteinG: 2.5, carbsG: 28.2, fatG: 0.3, fiberG: 0.4, sugarG: 0.1, sodiumMg: 5 },
  },
  {
    name: 'Vegetable Pulao / Veg Biryani',
    aliases: ['veg biryani', 'vegetable biryani', 'veg pulao', 'vegetable pulao', 'pulao'],
    foodType: 'mixed_dish',
    typicalServingGrams: 220,
    servingLabel: 'plate',
    per100g: { calories: 165, proteinG: 3.6, carbsG: 26.8, fatG: 4.8, fiberG: 2.1, sugarG: 1.4, sodiumMg: 320 },
  },
  {
    name: 'Chicken Biryani',
    aliases: ['chicken biryani', 'hyderabadi chicken biryani', 'dum biryani'],
    foodType: 'mixed_dish',
    typicalServingGrams: 280,
    servingLabel: 'plate',
    per100g: { calories: 192, proteinG: 10.6, carbsG: 22.4, fatG: 6.7, fiberG: 1.3, sugarG: 1.0, sodiumMg: 390 },
  },
  {
    name: 'Moong Dal Khichdi',
    aliases: ['khichdi', 'dal khichdi', 'moong dal khichdi', 'kichdi'],
    foodType: 'mixed_dish',
    typicalServingGrams: 220,
    servingLabel: 'bowl',
    per100g: { calories: 122, proteinG: 4.4, carbsG: 20.5, fatG: 2.5, fiberG: 2.4, sugarG: 0.7, sodiumMg: 240 },
  },
  // Dals & Legume Curries
  {
    name: 'Yellow Dal Tadka (Toor / Moong Dal)',
    aliases: ['dal', 'dhal', 'yellow dal tadka', 'dal tadka', 'yellow dal', 'toor dal', 'moong dal', 'masoor dal', 'dal fry', 'arhar dal'],
    foodType: 'protein',
    typicalServingGrams: 160,
    servingLabel: 'katori',
    per100g: { calories: 108, proteinG: 5.8, carbsG: 15.2, fatG: 2.7, fiberG: 4.1, sugarG: 1.1, sodiumMg: 285 },
  },
  {
    name: 'Dal Makhani',
    aliases: ['dal makhani', 'black dal'],
    foodType: 'protein',
    typicalServingGrams: 160,
    servingLabel: 'katori',
    per100g: { calories: 146, proteinG: 5.5, carbsG: 14.5, fatG: 7.4, fiberG: 3.6, sugarG: 1.8, sodiumMg: 340 },
  },
  {
    name: 'Rajma Curry (Red Kidney Beans)',
    aliases: ['rajma', 'rajma masala', 'rajma curry'],
    foodType: 'protein',
    typicalServingGrams: 170,
    servingLabel: 'katori',
    per100g: { calories: 126, proteinG: 6.2, carbsG: 17.8, fatG: 3.3, fiberG: 5.2, sugarG: 1.9, sodiumMg: 310 },
  },
  {
    name: 'Chole / Chana Masala',
    aliases: ['chole', 'chana masala', 'kabuli chana', 'chickpea curry'],
    foodType: 'protein',
    typicalServingGrams: 170,
    servingLabel: 'katori',
    per100g: { calories: 142, proteinG: 6.5, carbsG: 19.6, fatG: 4.2, fiberG: 5.4, sugarG: 2.2, sodiumMg: 340 },
  },
  {
    name: 'Sambar (South Indian Lentil Vegetable Stew)',
    aliases: ['sambar', 'sambhar', 'drumstick sambar'],
    foodType: 'mixed_dish',
    typicalServingGrams: 180,
    servingLabel: 'katori',
    per100g: { calories: 74, proteinG: 3.2, carbsG: 11.4, fatG: 1.8, fiberG: 2.9, sugarG: 1.6, sodiumMg: 310 },
  },
  // Curries, Paneer & Sabzis
  {
    name: 'Palak Paneer',
    aliases: ['palak paneer', 'spinach paneer curry'],
    foodType: 'protein',
    typicalServingGrams: 160,
    servingLabel: 'katori',
    per100g: { calories: 158, proteinG: 7.8, carbsG: 5.6, fatG: 11.6, fiberG: 2.4, sugarG: 1.4, sodiumMg: 330 },
  },
  {
    name: 'Paneer Butter Masala / Kadai Paneer',
    aliases: ['paneer butter masala', 'paneer masala', 'kadai paneer', 'matar paneer', 'paneer curry', 'shahi paneer'],
    foodType: 'protein',
    typicalServingGrams: 160,
    servingLabel: 'katori',
    per100g: { calories: 196, proteinG: 8.4, carbsG: 7.8, fatG: 14.5, fiberG: 1.6, sugarG: 2.9, sodiumMg: 390 },
  },
  {
    name: 'Butter Chicken / Chicken Curry',
    aliases: ['chicken curry', 'butter chicken', 'murgh makhani', 'home style chicken curry'],
    foodType: 'protein',
    typicalServingGrams: 180,
    servingLabel: 'katori',
    per100g: { calories: 168, proteinG: 14.2, carbsG: 5.4, fatG: 9.8, fiberG: 1.0, sugarG: 1.9, sodiumMg: 380 },
  },
  {
    name: 'Mixed Vegetable Sabzi / Poriyal',
    aliases: ['sabzi', 'subzi', 'mix veg', 'mixed vegetable curry', 'poriyal', 'veg curry', 'cabbage sabzi', 'beans poriyal'],
    foodType: 'vegetable',
    typicalServingGrams: 140,
    servingLabel: 'katori',
    per100g: { calories: 92, proteinG: 2.6, carbsG: 10.4, fatG: 4.3, fiberG: 3.5, sugarG: 2.8, sodiumMg: 260 },
  },
  {
    name: 'Aloo Gobi (Potato Cauliflower Sabzi)',
    aliases: ['aloo gobi', 'gobi masala', 'cauliflower potato sabzi'],
    foodType: 'vegetable',
    typicalServingGrams: 140,
    servingLabel: 'katori',
    per100g: { calories: 104, proteinG: 2.5, carbsG: 13.8, fatG: 4.2, fiberG: 2.8, sugarG: 2.1, sodiumMg: 270 },
  },
  {
    name: 'Bhindi Masala (Okra Stir-Fry)',
    aliases: ['bhindi', 'bhindi masala', 'okra stir fry', 'ladyfinger sabzi'],
    foodType: 'vegetable',
    typicalServingGrams: 130,
    servingLabel: 'katori',
    per100g: { calories: 112, proteinG: 2.4, carbsG: 10.6, fatG: 6.4, fiberG: 3.8, sugarG: 2.4, sodiumMg: 265 },
  },
  {
    name: 'Lauki / Bottle Gourd Sabzi',
    aliases: ['lauki sabzi', 'ghiya sabzi', 'bottle gourd curry', 'sorakaya'],
    foodType: 'vegetable',
    typicalServingGrams: 150,
    servingLabel: 'katori',
    per100g: { calories: 58, proteinG: 1.4, carbsG: 6.8, fatG: 2.7, fiberG: 2.1, sugarG: 1.9, sodiumMg: 220 },
  },
  // South / Western Breakfast & Snacks
  {
    name: 'Steamed Idli',
    aliases: ['idli', 'idly', 'steamed idli', 'rava idli'],
    foodType: 'grain_starch',
    typicalServingGrams: 40,
    servingLabel: 'piece',
    per100g: { calories: 146, proteinG: 4.8, carbsG: 30.2, fatG: 0.7, fiberG: 1.6, sugarG: 0.4, sodiumMg: 210 },
  },
  {
    name: 'Plain Dosa',
    aliases: ['dosa', 'plain dosa', 'sada dosa', 'set dosa'],
    foodType: 'grain_starch',
    typicalServingGrams: 90,
    servingLabel: 'piece',
    per100g: { calories: 185, proteinG: 4.6, carbsG: 33.0, fatG: 3.8, fiberG: 1.7, sugarG: 0.6, sodiumMg: 275 },
  },
  {
    name: 'Masala Dosa',
    aliases: ['masala dosa', 'onion masala dosa'],
    foodType: 'mixed_dish',
    typicalServingGrams: 165,
    servingLabel: 'piece',
    per100g: { calories: 178, proteinG: 4.1, carbsG: 29.5, fatG: 4.9, fiberG: 2.2, sugarG: 1.1, sodiumMg: 310 },
  },
  {
    name: 'Kanda Poha (Flattened Rice)',
    aliases: ['poha', 'kanda poha', 'aloo poha', 'avalakki'],
    foodType: 'grain_starch',
    typicalServingGrams: 160,
    servingLabel: 'bowl',
    per100g: { calories: 158, proteinG: 3.4, carbsG: 26.5, fatG: 4.2, fiberG: 1.9, sugarG: 1.1, sodiumMg: 260 },
  },
  {
    name: 'Vegetable Upma (Semolina)',
    aliases: ['upma', 'rava upma', 'suji upma', 'vegetable upma'],
    foodType: 'grain_starch',
    typicalServingGrams: 170,
    servingLabel: 'bowl',
    per100g: { calories: 148, proteinG: 3.6, carbsG: 23.2, fatG: 4.4, fiberG: 2.1, sugarG: 1.0, sodiumMg: 290 },
  },
  {
    name: 'Besan Chilla (Gram Flour Pancake)',
    aliases: ['besan chilla', 'cheela', 'moong dal chilla'],
    foodType: 'protein',
    typicalServingGrams: 75,
    servingLabel: 'piece',
    per100g: { calories: 186, proteinG: 8.6, carbsG: 22.8, fatG: 6.4, fiberG: 4.4, sugarG: 1.2, sodiumMg: 280 },
  },
  {
    name: 'Ragi Malt / Finger Millet Porridge',
    aliases: ['ragi malt', 'ragi porridge', 'ragi java', 'finger millet porridge'],
    foodType: 'grain_starch',
    typicalServingGrams: 220,
    servingLabel: 'bowl',
    per100g: { calories: 88, proteinG: 2.3, carbsG: 18.2, fatG: 0.7, fiberG: 2.6, sugarG: 1.5, sodiumMg: 45 },
  },
  // Sides & Accompaniments
  {
    name: 'Plain Curd / Dahi',
    aliases: ['curd', 'dahi', 'plain curd', 'homemade yogurt'],
    foodType: 'dairy',
    typicalServingGrams: 120,
    servingLabel: 'katori',
    per100g: { calories: 64, proteinG: 3.5, carbsG: 4.7, fatG: 3.4, fiberG: 0, sugarG: 4.5, sodiumMg: 42 },
  },
  {
    name: 'Cucumber Boondi / Vegetable Raita',
    aliases: ['raita', 'cucumber raita', 'boondi raita', 'veg raita'],
    foodType: 'dairy',
    typicalServingGrams: 110,
    servingLabel: 'katori',
    per100g: { calories: 72, proteinG: 3.1, carbsG: 6.5, fatG: 3.7, fiberG: 0.7, sugarG: 3.5, sodiumMg: 195 },
  },
  {
    name: 'Coconut Chutney',
    aliases: ['coconut chutney', 'nariyal chutney'],
    foodType: 'fat_oil',
    typicalServingGrams: 40,
    servingLabel: 'tbsp',
    per100g: { calories: 215, proteinG: 2.8, carbsG: 8.4, fatG: 19.2, fiberG: 4.6, sugarG: 2.6, sodiumMg: 340 },
  },
  {
    name: 'Kachumber / Fresh Cucumber Tomato Salad',
    aliases: ['kachumber', 'cucumber salad', 'indian salad', 'onion tomato salad'],
    foodType: 'vegetable',
    typicalServingGrams: 100,
    servingLabel: 'bowl',
    per100g: { calories: 24, proteinG: 1.0, carbsG: 4.8, fatG: 0.2, fiberG: 1.4, sugarG: 2.5, sodiumMg: 25 },
  },
  {
    name: 'Roasted Makhana (Fox Nuts)',
    aliases: ['makhana', 'roasted makhana', 'fox nuts'],
    foodType: 'other',
    typicalServingGrams: 25,
    servingLabel: 'bowl',
    per100g: { calories: 358, proteinG: 9.7, carbsG: 76.9, fatG: 0.8, fiberG: 7.6, sugarG: 0.5, sodiumMg: 95 },
  },
  {
    name: 'Sprouted Moong Salad',
    aliases: ['sprouts', 'moong sprouts', 'sprouted moong salad'],
    foodType: 'protein',
    typicalServingGrams: 100,
    servingLabel: 'bowl',
    per100g: { calories: 98, proteinG: 7.4, carbsG: 16.5, fatG: 0.5, fiberG: 4.2, sugarG: 1.8, sodiumMg: 60 },
  },
  {
    name: 'Rolled Oats Porridge (Cooked)',
    aliases: ['oats', 'oats bowl', 'rolled oats', 'oats porridge', 'masala oats', 'cooked oats', 'oatmeal'],
    foodType: 'grain_starch',
    typicalServingGrams: 200,
    servingLabel: 'bowl',
    per100g: { calories: 76, proteinG: 2.9, carbsG: 12.8, fatG: 1.5, fiberG: 2.0, sugarG: 1.4, sodiumMg: 35 },
  },
  {
    name: 'Chocolate / Cocoa Oats Porridge (with Milk)',
    aliases: ['chocolate oats', 'cocoa oats', 'soaked oats', 'overnight oats', 'oats with cocoa and seeds'],
    foodType: 'grain_starch',
    typicalServingGrams: 220,
    servingLabel: 'bowl',
    per100g: { calories: 105, proteinG: 4.1, carbsG: 15.6, fatG: 2.8, fiberG: 2.4, sugarG: 4.2, sodiumMg: 48 },
  },
  {
    name: 'Dalia (Broken Wheat Porridge)',
    aliases: ['dalia', 'daliya', 'broken wheat porridge', 'meetha dalia', 'vegetable dalia'],
    foodType: 'grain_starch',
    typicalServingGrams: 200,
    servingLabel: 'bowl',
    per100g: { calories: 94, proteinG: 3.1, carbsG: 16.5, fatG: 1.6, fiberG: 3.2, sugarG: 1.5, sodiumMg: 140 },
  },
  {
    name: 'Pumpkin Seeds (Pepitas)',
    aliases: ['pumpkin seeds', 'pepitas', 'kaddu ke beej'],
    foodType: 'fat_oil',
    typicalServingGrams: 15,
    servingLabel: 'tbsp',
    per100g: { calories: 559, proteinG: 30.2, carbsG: 10.7, fatG: 49.0, fiberG: 6.0, sugarG: 1.4, sodiumMg: 7 },
  },
  {
    name: 'Flax Seeds (Alsi)',
    aliases: ['flax seeds', 'flaxseed', 'alsi seeds', 'roasted flax seeds'],
    foodType: 'fat_oil',
    typicalServingGrams: 10,
    servingLabel: 'tbsp',
    per100g: { calories: 534, proteinG: 18.3, carbsG: 28.9, fatG: 42.2, fiberG: 27.3, sugarG: 1.6, sodiumMg: 30 },
  },
  {
    name: 'Chia Seeds (Soaked / Raw)',
    aliases: ['chia seeds', 'soaked chia seeds', 'chia pudding'],
    foodType: 'fat_oil',
    typicalServingGrams: 15,
    servingLabel: 'tbsp',
    per100g: { calories: 486, proteinG: 16.5, carbsG: 42.1, fatG: 30.7, fiberG: 34.4, sugarG: 0, sodiumMg: 16 },
  },
  {
    name: 'Paneer Bhurji',
    aliases: ['paneer bhurji', 'scrambled paneer'],
    foodType: 'protein',
    typicalServingGrams: 140,
    servingLabel: 'katori',
    per100g: { calories: 215, proteinG: 12.8, carbsG: 4.9, fatG: 16.1, fiberG: 1.1, sugarG: 1.9, sodiumMg: 340 },
  },
  {
    name: 'Egg Bhurji / Masala Omelette',
    aliases: ['egg bhurji', 'masala omelette', 'boiled egg', 'eggs'],
    foodType: 'protein',
    typicalServingGrams: 110,
    servingLabel: 'serving',
    per100g: { calories: 162, proteinG: 11.4, carbsG: 2.3, fatG: 11.8, fiberG: 0.4, sugarG: 0.9, sodiumMg: 295 },
  },
];

const SYNONYMS = new Map([
  ['chappati', 'chapati'], ['chappathi', 'chapati'], ['rotti', 'roti'], ['phulka', 'chapati'],
  ['dhal', 'dal'], ['daal', 'dal'], ['subzi', 'sabzi'], ['bhaji', 'sabzi'],
  ['sambhar', 'sambar'], ['idly', 'idli'], ['dosai', 'dosa'], ['curds', 'curd'], ['dahi', 'curd'],
  ['channa', 'chana'], ['kichdi', 'khichdi'],
]);

function normTokens(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => SYNONYMS.get(w) || w);
}

function scoreEntry(query, entry) {
  const qWords = normTokens(query);
  if (!qWords.length) return 0;
  const qStr = qWords.join(' ');
  let best = 0;

  for (const candidate of [entry.name, ...entry.aliases]) {
    const cWords = normTokens(candidate);
    const cStr = cWords.join(' ');
    if (qStr === cStr) return 1.0;
    if (cWords.every((w) => qWords.includes(w)) && cWords.length >= 1) {
      const ratio = cWords.length / Math.max(qWords.length, cWords.length);
      best = Math.max(best, 0.72 + ratio * 0.25);
    }
    const qSet = new Set(qWords);
    const cSet = new Set(cWords);
    const hits = qWords.filter((w) => cSet.has(w)).length;
    const score = hits / Math.max(qWords.length, cSet.size);
    best = Math.max(best, score);
  }
  return best;
}

/**
 * Finds a reliable regional Indian food composition match when USDA misses or mismatches.
 * Returns null if similarity is below 0.65 so unrelated queries never false-match.
 */
export function lookupIndianFood(query) {
  const cleaned = String(query || '').trim();
  if (!cleaned) return null;
  let bestEntry = null;
  let bestScore = 0;
  for (const entry of INDIAN_FOODS) {
    const s = scoreEntry(cleaned, entry);
    if (s > bestScore) {
      bestScore = s;
      bestEntry = entry;
    }
  }
  if (!bestEntry || bestScore < 0.65) return null;
  return {
    sourceType: 'indian_food_db',
    description: bestEntry.name,
    dataType: 'IFCT/NIN Indian Reference',
    per100g: { ...bestEntry.per100g },
    typicalServingGrams: bestEntry.typicalServingGrams,
    servingLabel: bestEntry.servingLabel,
    score: Math.round(bestScore * 100) / 100,
  };
}

/** Searches curated regional Indian foods by keyword for quick logging / food search. */
export function searchIndianFoods(query, limit = 10) {
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 2) return [];
  const scored = [];
  for (const entry of INDIAN_FOODS) {
    const direct = entry.name.toLowerCase().includes(q) || entry.aliases.some((a) => a.includes(q));
    const s = Math.max(scoreEntry(q, entry), direct ? 0.8 : 0);
    if (s >= 0.45) {
      scored.push({
        name: entry.name,
        brand: 'Indian Home Cooking (IFCT/NIN)',
        servingGrams: entry.typicalServingGrams,
        servingLabel: entry.servingLabel,
        per100g: { ...entry.per100g },
        source: 'indian_food_db',
        score: s,
      });
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map(({ score, ...rest }) => rest);
}
