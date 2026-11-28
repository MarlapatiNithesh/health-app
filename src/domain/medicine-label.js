const FORMS = ['tablet', 'capsule', 'injection', 'drops', 'syrup', 'inhaler', 'cream'];
const FREQUENCIES = [
  [/\b(?:twice (?:a )?(?:daily|day)|two times (?:a )?day|bid|b\.i\.d\.?)\b/i, 'twice daily', 2],
  [/\b(?:three times (?:a )?(?:daily|day)|tid|t\.i\.d\.?)\b/i, 'three times daily', 3],
  [/\b(?:once (?:a )?(?:daily|day)|every day|daily|qd|1 tablet daily)\b/i, 'once daily', 1],
  [/\b(?:as needed|prn)\b/i, 'as needed', null],
];
const MEAL_RULES = [
  [/\bwith (?:food|meals?|dinner|breakfast|lunch)\b/i, 'with_food'],
  [/\bbefore (?:meals?|food)\b/i, 'before_meal'],
  [/\bafter (?:meals?|food)\b/i, 'after_meal'],
  [/\bempty stomach\b/i, 'empty_stomach'],
];

/**
 * Reads a pharmacy label from OCR text. Everything it returns was printed on the label; a field it
 * cannot find is null, and the member reviews all of it before anything is saved.
 */
export function parseMedicineLabel(rawText) {
  const text = String(rawText ?? '').replace(/[|]/g, ' ').replace(/[ \t]+/g, ' ').trim();
  const strength = text.match(/\b(\d{1,5}(?:\.\d+)?)\s?(mg|mcg|µg|g|ml|iu)\b/i);
  const form = FORMS.find((f) => new RegExp(String.raw`\b${f}s?\b`, 'i').test(text)) ?? null;
  const frequencyRule = FREQUENCIES.find(([pattern]) => pattern.test(text));
  const meal = MEAL_RULES.find(([pattern]) => pattern.test(text));
  const expiry = text.match(/\bexp(?:iry|\.|:)?\s*:?\s*(\d{1,2})\s*[/-]\s*(\d{2,4})\b/i);
  const count = text.match(/\b(?:qty|quantity|count|dispense)\s*:?\s*(\d{1,4})\b/i);

  // The name is the first line that starts with letters and is not an instruction or a label heading.
  const lines = rawText ? String(rawText).split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
  const nameLine = lines.find((l) => /^[A-Za-z][A-Za-z -]{2,}/.test(l) && !/^(rx|take|exp|qty|dr\.?|pharmacy|patient|refill|dispense|directions?)/i.test(l));
  const name = nameLine ? nameLine.replace(/\s+\d.*$/, '').replace(/\b(tablets?|capsules?)\b/i, '').trim() || null : null;

  const month = expiry ? Number(expiry[1]) : null;
  const year = expiry ? (expiry[2].length === 2 ? 2000 + Number(expiry[2]) : Number(expiry[2])) : null;
  return {
    name,
    strength: strength ? { value: Number(strength[1]), unit: strength[2].toLowerCase() } : null,
    form,
    frequency: frequencyRule ? { label: frequencyRule[1], timesPerDay: frequencyRule[2] } : null,
    mealRule: meal?.[1] ?? null,
    expiry: month >= 1 && month <= 12 ? { month, year } : null,
    quantity: count ? Number(count[1]) : null,
    complete: Boolean(name && strength),
  };
}
