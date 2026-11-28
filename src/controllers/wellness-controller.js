import { asyncHandler } from '../middleware/async-handler.js';
import { globalCache } from '../cache/cache-manager.js';

const num = (value) => (value !== undefined && value !== null ? Number(value) : 0);

export class WellnessController {
  constructor({ wellnessService, nutritionService }) {
    this.wellness = wellnessService;
    this.nutrition = nutritionService;
  }

  #invalidate(memberId) {
    globalCache.invalidatePrefix(`api:${memberId}`);
  }

  metabolicSummary = asyncHandler(async (req, res) => {
    res.json({ status: 'ok', data: await this.wellness.getMetabolicSummary(req.memberId) });
  });

  logMeal = asyncHandler(async (req, res) => {
    const b = req.body || {};
    const result = await this.nutrition.logMeal(req.memberId, {
      title: String(b.title || b.name || b.dishName || 'Logged Meal').trim(),
      mealType: b.mealType || 'lunch',
      calories: num(b.calories),
      proteinG: num(b.proteinG),
      carbsG: num(b.carbsG),
      fatG: num(b.fatG),
      fiberG: num(b.fiberG),
      sugarG: num(b.sugarG),
      sodiumMg: num(b.sodiumMg),
      glycemicIndex: b.glycemicIndex != null ? Math.round(Number(b.glycemicIndex)) : null,
      source: b.source || 'manual',
      photoUrl: b.photoUrl || null,
      items: Array.isArray(b.items) ? b.items : [],
      notes: b.notes || null,
    });
    this.#invalidate(req.memberId);
    res.status(201).json({ status: 'ok', ...(result || {}) });
  });

  logWater = asyncHandler(async (req, res) => {
    const { glasses, ml, amountMl } = req.body || {};
    const input = glasses !== undefined
      ? { glasses: Math.max(0.5, Number(glasses)) }
      : { ml: Math.max(50, Number(ml !== undefined ? ml : amountMl) || 250) };
    const result = await this.nutrition.logWater(req.memberId, input);
    this.#invalidate(req.memberId);
    res.status(201).json({ status: 'ok', result });
  });

  recalculateExercise = asyncHandler(async (req, res) => {
    const updated = await this.wellness.recordManualActivity(req.memberId, req.body || {});
    this.#invalidate(req.memberId);
    res.json({ status: 'ok', updated });
  });
}
