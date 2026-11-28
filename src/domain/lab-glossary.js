// Plain-language names and one-line meanings for common blood and urine tests, so a result is understandable
// without medical training. This is general health education, not advice about any one person's result.
// `match` recognises how labs print the test; `words` are the everyday words a person might type when asking.
const ENTRIES = [
  { key: 'hba1c', category: 'Blood Sugar & Diabetes', match: /\b(hba1c|hb a1c|a1c|glycated h?a?emoglobin|glycosylated h?a?emoglobin|h?a?emoglobin a1c)\b/i, words: ['hba1c', 'a1c', 'sugar average', 'average sugar', 'diabetes test'], plainName: 'Average blood sugar (3 months)', about: 'Shows your average blood sugar over the last 3 months. It is the main test for diabetes control.' },
  { key: 'glucose', category: 'Blood Sugar & Diabetes', match: /\b(glucose|blood sugar|fbs|rbs|ppbs|fasting sugar)\b/i, words: ['sugar', 'glucose', 'blood sugar', 'fasting sugar'], plainName: 'Fasting blood sugar', about: 'The amount of sugar in your blood. High fasting sugar indicates diabetes or prediabetes.' },
  { key: 'ldl', category: 'Cholesterol & Heart', match: /\b(ldl|low[- ]density lipoprotein)\b/i, words: ['ldl', 'bad cholesterol'], plainName: 'Bad cholesterol (LDL)', about: 'The "bad" cholesterol that can build up in blood vessels. Lower is better for your heart.' },
  { key: 'hdl', category: 'Cholesterol & Heart', match: /\b(hdl|high[- ]density lipoprotein)\b/i, words: ['hdl', 'good cholesterol'], plainName: 'Good cholesterol (HDL)', about: 'The "good" cholesterol that protects your heart by carrying away bad fats. Higher is better.' },
  { key: 'cholesterol', category: 'Cholesterol & Heart', match: /\b(total cholesterol|cholesterol, total|cholesterol)\b/i, words: ['cholesterol', 'total cholesterol'], plainName: 'Total cholesterol', about: 'All the cholesterol in your blood, good and bad together.' },
  { key: 'triglycerides', category: 'Cholesterol & Heart', match: /\b(triglycerides?|tg)\b/i, words: ['triglycerides', 'fat in blood', 'blood fat'], plainName: 'Blood fats (triglycerides)', about: 'A type of fat stored in your blood. High levels can raise heart risk.' },
  { key: 'creatinine', category: 'Kidney Health', match: /\b(creatinine)\b/i, words: ['creatinine', 'kidney'], plainName: 'Kidney check (creatinine)', about: 'A waste product filtered by healthy kidneys. A high value means kidneys may need attention.' },
  { key: 'urea', category: 'Kidney Health', match: /\b(urea|bun|blood urea nitrogen)\b/i, words: ['urea', 'bun'], plainName: 'Kidney waste (urea)', about: 'Waste product cleared by your kidneys from broken down proteins.' },
  { key: 'egfr', category: 'Kidney Health', match: /\b(e?gfr|glomerular filtration)\b/i, words: ['egfr', 'kidney function'], plainName: 'Kidney filtering score (eGFR)', about: 'Shows how effectively your kidneys filter blood. 90 or higher is great; higher is better.' },
  { key: 'alt', category: 'Liver Health', match: /\b(alt|sgpt|alanine)\b/i, words: ['alt', 'sgpt', 'liver'], plainName: 'Liver enzyme (ALT)', about: 'An enzyme produced by the liver. Elevated levels can indicate liver stress or fatty liver.' },
  { key: 'ast', category: 'Liver Health', match: /\b(ast|sgot|aspartate)\b/i, words: ['ast', 'sgot'], plainName: 'Liver & muscle enzyme (AST)', about: 'An enzyme found in liver cells and heart muscles.' },
  { key: 'alp', category: 'Liver Health', match: /\b(alp|alkaline phosphatase)\b/i, words: ['alp'], plainName: 'Liver & bone enzyme (ALP)', about: 'An enzyme found in liver bile ducts and bones.' },
  { key: 'bilirubin', category: 'Liver Health', match: /\b(bilirubin)\b/i, words: ['bilirubin', 'jaundice'], plainName: 'Bilirubin (bile pigment)', about: 'A yellow substance made when old red cells break down. High levels can cause jaundice.' },
  { key: 'hemoglobin', category: 'Blood Count', match: /\b(h?a?emoglobin|hgb|hb)\b/i, words: ['hemoglobin', 'haemoglobin', 'hb', 'anemia', 'anaemia', 'blood count'], plainName: 'Blood strength (hemoglobin)', about: 'The protein that carries oxygen throughout your body. Low levels mean anemia.' },
  { key: 'wbc', category: 'Blood Count', match: /\b(wbc|white blood cell|leuk?ocytes?|total leuk?ocyte count|tlc)\b/i, words: ['wbc', 'white cells', 'white blood cells', 'infection'], plainName: 'Infection fighters (WBC)', about: 'White blood cells defend against infections. High levels can mean an active infection.' },
  { key: 'platelets', category: 'Blood Count', match: /\b(platelets?|plt)\b/i, words: ['platelets', 'clotting'], plainName: 'Blood clotting cells (platelets)', about: 'Tiny cells that plug cuts and prevent bleeding.' },
  { key: 'tsh', category: 'Thyroid', match: /\b(tsh|thyroid stimulating)\b/i, words: ['tsh', 'thyroid'], plainName: 'Thyroid regulator (TSH)', about: 'Signals how hard your thyroid gland is working to control your metabolism and energy.' },
  { key: 'vitamin_d', category: 'Vitamins & Minerals', match: /\b(vitamin d|25[- ]?oh)\b/i, words: ['vitamin d', 'vit d'], plainName: 'Vitamin D (sunshine vitamin)', about: 'Essential for strong bones, immunity, and energy. Low levels are very common.' },
  { key: 'vitamin_b12', category: 'Vitamins & Minerals', match: /\b(vitamin b[- ]?12|b12|cobalamin)\b/i, words: ['b12', 'vitamin b12'], plainName: 'Vitamin B12', about: 'Crucial for brain health, nerve function, and red blood cells. Low levels cause fatigue.' },
  { key: 'sodium', category: 'Minerals & Electrolytes', match: /\b(sodium)\b/i, words: ['sodium', 'salt level'], plainName: 'Body salt (sodium)', about: 'A mineral that keeps fluids and blood pressure in healthy balance.' },
  { key: 'potassium', category: 'Minerals & Electrolytes', match: /\b(potassium)\b/i, words: ['potassium'], plainName: 'Potassium', about: 'A vital electrolyte for heart rhythm, muscle contractions, and nerve signals.' },
  { key: 'uric_acid', category: 'Kidney Health', match: /\b(uric acid)\b/i, words: ['uric acid', 'gout'], plainName: 'Uric acid (gout check)', about: 'High uric acid crystals can collect in joints causing painful gout attacks.' },
  { key: 'calcium', category: 'Vitamins & Minerals', match: /\b(calcium)\b/i, words: ['calcium'], plainName: 'Calcium', about: 'Builds strong bones and teeth, and helps your heart pump smoothly.' },
  { key: 'ferritin', category: 'Blood Count', match: /\b(ferritin|serum iron|iron)\b/i, words: ['ferritin', 'iron'], plainName: 'Iron reserve (ferritin)', about: 'Measures how much iron your body has stored in reserve for making blood.' },
];

/** The glossary entry for a test name as printed on a lab report, or null. */
export function glossaryFor(testName) {
  const name = String(testName ?? '');
  // Specific tests are listed before general ones, so "HDL cholesterol" is never read as "total cholesterol".
  return ENTRIES.find((entry) => entry.match.test(name)) ?? null;
}

/** The glossary entry a typed question is about ("what is my sugar?"), or null. */
export function glossaryFromQuestion(question) {
  const q = ` ${String(question ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ')} `;
  return ENTRIES.find((entry) => entry.words.some((word) => q.includes(` ${word} `))) ?? null;
}

/** Plain wording for a result's position against its range. */
export function plainStatus(status) {
  switch (status) {
    case 'above_target': return { label: 'Higher than normal', tone: 'high', simple: 'High' };
    case 'below_target': return { label: 'Lower than normal', tone: 'low', simple: 'Low' };
    case 'in_range': return { label: 'Normal', tone: 'normal', simple: 'Normal' };
    default: return { label: 'No range given', tone: 'unknown', simple: 'Recorded' };
  }
}

export function plainHeadline(counts) {
  const withRange = counts.aboveTarget + counts.belowTarget + counts.inRange;
  if (withRange === 0) return null;
  const outside = counts.aboveTarget + counts.belowTarget;
  if (outside === 0) return `All ${withRange} of your results are in the normal range.`;
  if (outside === 1) return `1 of your ${withRange} results is outside the normal range.`;
  return `${outside} of your ${withRange} results are outside the normal range.`;
}
