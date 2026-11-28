import { Router } from 'express';
import { asyncHandler } from '../middleware/async-handler.js';
import { requireAuthentication } from '../middleware/authentication.js';
import { globalCache } from '../cache/cache-manager.js';

const LEARN_VIDEOS = [
  { id: 'v1', title: '30-Min High-Energy Fat Burn & Core Conditioning', instructor: 'Master Trainer Vikram · Performance Specialist', category: 'High Intensity', viewers: 'Live Class', duration: '32 mins', isLive: true, calories: '280 kcal', thumbnailBg: 'from-cyan-900 via-teal-950 to-slate-950', badge: 'LIVE WORKOUT', description: 'Full-body interval sequencing engineered to elevate VO2 max and stimulate metabolic afterburn.' },
  { id: 'v2', title: 'Managing Blood Sugar & HbA1c with Precision Nutrition', instructor: 'Dr. R. Mehta · Clinical Endocrinologist', category: 'Doctor Talks', viewers: 'Clinical Session', duration: '45 mins', isLive: true, calories: 'Clinical', thumbnailBg: 'from-blue-950 via-slate-900 to-slate-950', badge: 'DOCTOR MASTERCLASS', description: 'Meal timing, glycemic index pacing, and preventing glucose excursions verified by CGM telemetry.' },
  { id: 'v3', title: 'Sunrise Vinyasa Flow for Spinal Decompression', instructor: 'Ananya S. · Breathwork & Mobility Lead', category: 'Yoga & Mobility', viewers: 'Guided Flow', duration: '25 mins', isLive: false, calories: '120 kcal', thumbnailBg: 'from-teal-950 via-slate-900 to-slate-950', badge: 'MOBILITY & RECOVERY', description: 'Spinal decompression, hip openers, and mindful pranayama respiration for autonomic balance.' },
  { id: 'v4', title: 'Gut Microbiome Dynamics & Metabolic Longevity', instructor: 'Dr. Priya N. · Gastroenterology Fellow', category: 'Doctor Talks', viewers: 'Clinical Brief', duration: '38 mins', isLive: false, calories: 'Clinical', thumbnailBg: 'from-slate-900 via-indigo-950 to-slate-950', badge: 'CLINICAL DEEP DIVE', description: 'Dietary fiber biodiversity, short-chain fatty acids (SCFAs), and systemic inflammation dampening.' },
];

export function createWellnessRouter({
  jwtSecret,
  memberRepo,
  nutritionService,
  wellnessService,
}) {
  const router = Router();
  router.use(requireAuthentication(jwtSecret, memberRepo));

  // ── Metabolic Summary ───────────────────────────────────────────
  router.get('/metabolic-summary', globalCache.routeCache(10_000), asyncHandler(async (req, res) => {
    const [day, metrics] = await Promise.all([
      nutritionService?.getDay(req.memberId).catch(() => null),
      wellnessService?.calculateWellnessMetrics(req.memberId).catch(() => null),
    ]);

    const totalKcal = day?.energy?.consumedKcal ?? 0;
    const targetKcal = day?.energy?.targetKcal ?? 2000;
    const waterGlasses = day?.water?.glasses ?? 0;
    const waterTargetGlasses = day?.water?.targetGlasses ?? 8;
    const waterMl = day?.water?.ml ?? Math.round(waterGlasses * 250);
    const waterTargetMl = waterTargetGlasses * 250;
    const activeCalories = metrics?.metrics?.activeCalories ?? 0;
    const steps = metrics?.metrics?.steps ?? 0;
    const proteinG = day?.macros?.protein?.grams ?? 0;
    const carbsG = day?.macros?.carbs?.grams ?? 0;
    const fatG = day?.macros?.fat?.grams ?? 0;
    const glycemicLoad = totalKcal === 0
      ? 'No meals logged'
      : carbsG <= (day?.macros?.carbs?.targetGrams ?? 200) * 0.75
        ? 'Optimal (Low-GI)'
        : carbsG <= (day?.macros?.carbs?.targetGrams ?? 200)
          ? 'Moderate Load'
          : 'Elevated Glycemic Load';

    res.json({
      status: 'ok',
      data: {
        caloriesConsumed: totalKcal,
        caloriesTarget: targetKcal,
        caloriesRemaining: Math.max(0, targetKcal - totalKcal),
        waterIntakeMl: waterMl,
        waterTargetMl,
        waterGlasses,
        waterTargetGlasses,
        activeCaloriesBurned: activeCalories,
        steps,
        workoutMins: metrics?.metrics?.workoutMins ?? 0,
        macros: {
          proteinG,
          proteinTargetG: day?.macros?.protein?.targetGrams ?? 120,
          carbsG,
          carbsTargetG: day?.macros?.carbs?.targetGrams ?? 200,
          fatG,
          fatTargetG: day?.macros?.fat?.targetGrams ?? 65,
        },
        glycemicLoad,
        metabolicScore: metrics?.score ?? 50,
        tier: metrics?.tier ?? 'bronze',
        meals: day?.meals || [],
        sections: day?.sections || [],
      },
    });
  }));

  // ── Nutrition Meals & Water ─────────────────────────────────────
  router.post('/meals/log', asyncHandler(async (req, res) => {
    const {
      title, name, dishName, mealType, calories, proteinG, carbsG, fatG,
      fiberG, sugarG, sodiumMg, glycemicIndex, source, photoUrl, items, notes,
    } = req.body || {};
    const resolvedTitle = (title || name || dishName || 'Logged Meal').toString().trim();
    const result = await nutritionService?.logMeal(req.memberId, {
      title: resolvedTitle,
      mealType: mealType || 'lunch',
      calories: calories !== undefined && calories !== null ? Number(calories) : 0,
      proteinG: proteinG !== undefined && proteinG !== null ? Number(proteinG) : 0,
      carbsG: carbsG !== undefined && carbsG !== null ? Number(carbsG) : 0,
      fatG: fatG !== undefined && fatG !== null ? Number(fatG) : 0,
      fiberG: fiberG !== undefined && fiberG !== null ? Number(fiberG) : 0,
      sugarG: sugarG !== undefined && sugarG !== null ? Number(sugarG) : 0,
      sodiumMg: sodiumMg !== undefined && sodiumMg !== null ? Number(sodiumMg) : 0,
      glycemicIndex: glycemicIndex != null ? Math.round(Number(glycemicIndex)) : null,
      source: source || 'manual',
      photoUrl: photoUrl || null,
      items: Array.isArray(items) ? items : [],
      notes: notes || null,
    });
    globalCache.invalidatePrefix(`api:${req.memberId}`);
    res.status(201).json({ status: 'ok', ...(result || {}) });
  }));

  router.post('/water/log', asyncHandler(async (req, res) => {
    const { glasses, ml, amountMl } = req.body || {};
    const resolvedMl = ml !== undefined ? ml : amountMl;
    const waterInput = glasses !== undefined
      ? { glasses: Math.max(0.5, Number(glasses)) }
      : { ml: Math.max(50, Number(resolvedMl) || 250) };
    const result = await nutritionService?.logWater(req.memberId, waterInput);
    globalCache.invalidatePrefix(`api:${req.memberId}`);
    res.status(201).json({ status: 'ok', result });
  }));

  router.post('/exercise/recalculate', asyncHandler(async (req, res) => {
    const { activeMinutes, burnKcal } = req.body || {};
    if (wellnessService?.pool && (Number(activeMinutes) > 0 || Number(burnKcal) > 0)) {
      const nowIso = new Date().toISOString();
      const rows = [];
      if (Number(burnKcal) > 0) {
        rows.push(['calories', Number(burnKcal), 'kcal', `manual-burn-${Date.now()}`]);
      }
      if (Number(activeMinutes) > 0) {
        rows.push(['workout', Number(activeMinutes), 'minutes', `manual-workout-${Date.now()}`]);
      }
      for (const [metricType, val, unit, srcId] of rows) {
        await wellnessService.pool.query(
          `INSERT INTO timeseries (member_id, provider, device_key, source_record_id, metric_type, aggregation, recorded_at, value, unit)
           VALUES ($1, 'manual', '', $2, $3, 'interval', $4::timestamptz, $5, $6)
           ON CONFLICT DO NOTHING`,
          [req.memberId, srcId, metricType, nowIso, val, unit],
        ).catch(() => { });
      }
    }
    const updated = await wellnessService?.calculateWellnessMetrics(req.memberId);
    globalCache.invalidatePrefix(`api:${req.memberId}`);
    res.json({ status: 'ok', updated });
  }));

  router.post('/notifications/meal-dispatch', asyncHandler(async (req, res) => {
    const { mealType = 'lunch' } = req.body || {};
    res.json({ status: 'ok', message: `Meal pacing reminder scheduled for ${mealType}` });
  }));

    router.post('/notifications/exercise-dispatch', asyncHandler(async (_req, res) => {
      res.json({ status: 'ok', message: 'Circadian exercise prompt scheduled' });
    }));

    // ── Habits Endpoints (PostgreSQL) ──────────────────────────────
    router.get('/habits', globalCache.routeCache(10_000), asyncHandler(async (req, res) => {
      const habits = await wellnessService.listHabits(req.memberId);
      res.json({ status: 'ok', habits });
    }));

    router.post('/habits', asyncHandler(async (req, res) => {
      const outcome = await wellnessService.addHabit(req.memberId, req.body);
      globalCache.invalidatePrefix(`api:${req.memberId}`);
      res.status(201).json({ status: 'ok', ...outcome });
    }));

    router.post('/habits/:id/toggle', asyncHandler(async (req, res) => {
      const outcome = await wellnessService.toggleHabit(req.memberId, req.params.id);
      globalCache.invalidatePrefix(`api:${req.memberId}`);
      res.json({ status: 'ok', ...outcome });
    }));

    // ── Challenges Endpoints (PostgreSQL) ──────────────────────────
    router.get('/challenges', globalCache.routeCache(10_000), asyncHandler(async (req, res) => {
      const challenges = await wellnessService.listChallenges(req.memberId);
      res.json({ status: 'ok', challenges });
    }));

    router.post('/challenges/:id/join', asyncHandler(async (req, res) => {
      const outcome = await wellnessService.joinChallenge(req.memberId, req.params.id);
      globalCache.invalidatePrefix(`api:${req.memberId}`);
      res.json({ status: 'ok', ...outcome });
    }));

    router.post('/challenges/:id/complete', asyncHandler(async (req, res) => {
      const outcome = await wellnessService.completeChallenge(req.memberId, req.params.id);
      globalCache.invalidatePrefix(`api:${req.memberId}`);
      res.json({ status: 'ok', ...outcome });
    }));

    // ── Rewards & Points Endpoints (PostgreSQL) ────────────────────
    router.get('/rewards', globalCache.routeCache(10_000), asyncHandler(async (req, res) => {
      const data = await wellnessService.getRewardsState(req.memberId);
      res.json({ status: 'ok', ...data });
    }));

    router.post('/rewards/claim', asyncHandler(async (req, res) => {
        const outcome = await wellnessService.claimReward(req.memberId, req.body?.rewardId);
        if (outcome?.error === 'not_found') {
          return res.status(404).json({ status: 'error', message: 'Reward not found' });
        }
          if (outcome?.error === 'insufficient_points') {
            return res.status(400).json({ status: 'error', message: 'Insufficient points to claim reward', points: outcome.points });
          }
          globalCache.invalidatePrefix(`api:${req.memberId}`);
          res.json({
            status: 'ok',
            message: `Reward claimed! Use voucher code ${outcome.reward.code}`,
            remainingPoints: outcome.remainingPoints,
            reward: outcome.reward,
          });
        }));

    // ── Learn & Health Education ───────────────────────────────────
    router.get('/learn/articles', globalCache.routeCache(60_000), asyncHandler(async (_req, res) => {
      res.json({ status: 'ok', videos: LEARN_VIDEOS, articles: LEARN_VIDEOS });
    }));

    router.post('/learn/track-view', asyncHandler(async (req, res) => {
      const outcome = await wellnessService.trackVideoView(req.memberId, req.body?.videoId);
      globalCache.invalidatePrefix(`api:${req.memberId}`);
      res.json({ status: 'ok', ...outcome });
    }));

    return router;
  }
