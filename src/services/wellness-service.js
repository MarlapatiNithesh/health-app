import { scoreWellness } from '../domain/wellness-score.js';

const todayIn = (timeZone) => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};

const STEP_METRICS = new Set(['steps', 'step_count']);
const CALORIE_METRICS = new Set(['calories', 'active_calories', 'active_energy_burned']);
const MINUTE_METRICS = new Set(['workout', 'active_minutes']);
const whole = (value) => (value ? Math.round(Number(value)) : null);

/** Builds the wellness score from a member's latest activity, sleep, vitals and body metrics. */
export class WellnessService {
  constructor({ wellnessRepo, vitalsRepo = null, nutritionService = null }) {
    this.repo = wellnessRepo;
    this.vitalsRepo = vitalsRepo;
    this.nutrition = nutritionService;
  }

  /** Nutrition day totals merged with the activity-based wellness score for the metabolic dashboard. */
  async getMetabolicSummary(memberId) {
    const [day, metrics] = await Promise.all([
      this.nutrition.getDay(memberId).catch(() => null),
      this.calculateWellnessMetrics(memberId).catch(() => null),
    ]);
    const consumed = day?.energy?.consumedKcal ?? 0;
    const target = day?.energy?.targetKcal ?? 2000;
    const carbs = day?.macros?.carbs;
    const carbsG = carbs?.grams ?? 0;
    const carbsTarget = carbs?.targetGrams ?? 200;
    const glycemicLoad = consumed === 0 ? 'No meals logged'
      : carbsG <= carbsTarget * 0.75 ? 'Optimal (Low-GI)'
        : carbsG <= carbsTarget ? 'Moderate Load' : 'Elevated Glycemic Load';
    const waterGlasses = day?.water?.glasses ?? 0;
    const waterTargetGlasses = day?.water?.targetGlasses ?? 8;

    return {
      caloriesConsumed: consumed,
      caloriesTarget: target,
      caloriesRemaining: Math.max(0, target - consumed),
      waterIntakeMl: day?.water?.ml ?? Math.round(waterGlasses * 250),
      waterTargetMl: waterTargetGlasses * 250,
      waterGlasses,
      waterTargetGlasses,
      activeCaloriesBurned: metrics?.metrics?.activeCalories ?? 0,
      steps: metrics?.metrics?.steps ?? 0,
      workoutMins: metrics?.metrics?.workoutMins ?? 0,
      macros: {
        proteinG: day?.macros?.protein?.grams ?? 0,
        proteinTargetG: day?.macros?.protein?.targetGrams ?? 120,
        carbsG,
        carbsTargetG: carbsTarget,
        fatG: day?.macros?.fat?.grams ?? 0,
        fatTargetG: day?.macros?.fat?.targetGrams ?? 65,
      },
      glycemicLoad,
      metabolicScore: metrics?.score ?? 50,
      tier: metrics?.tier ?? 'bronze',
      meals: day?.meals || [],
      sections: day?.sections || [],
    };
  }

  /** Records manually entered exercise, then returns the refreshed score. */
  async recordManualActivity(memberId, { activeMinutes, burnKcal }) {
    const stamp = Date.now();
    const rows = [];
    if (Number(burnKcal) > 0) rows.push(['calories', Number(burnKcal), 'kcal', `manual-burn-${stamp}`]);
    if (Number(activeMinutes) > 0) rows.push(['workout', Number(activeMinutes), 'minutes', `manual-workout-${stamp}`]);
    if (rows.length > 0) await this.vitalsRepo.insertManualActivity(memberId, rows, new Date(stamp).toISOString());
    return this.calculateWellnessMetrics(memberId);
  }

  async calculateWellnessMetrics(memberId, db) {
    const member = await this.repo.getBodyProfile(memberId, db);
    const today = todayIn(member?.timezone || 'Asia/Kolkata');

    let date = today;
    if (!(await this.repo.hasSamplesOn(memberId, today, db))) {
      const latest = await this.repo.getLatestSampleDate(memberId, db);
      if (latest) date = new Date(latest).toISOString().slice(0, 10);
    }

    let steps = 0; let activeCalories = 0; let workoutMins = 0;
    for (const r of await this.repo.getActivityTotals(memberId, date, db)) {
      const total = Number(r.total_val || 0);
      if (STEP_METRICS.has(r.metric_type)) steps = Math.max(steps, r.aggregation === 'daily_total' ? Number(r.max_val || 0) : total);
      else if (CALORIE_METRICS.has(r.metric_type)) activeCalories = Math.max(activeCalories, Number(r.total_val || r.max_val || 0));
      else if (MINUTE_METRICS.has(r.metric_type)) workoutMins = Math.max(workoutMins, Number(r.total_val || r.max_val || 0));
    }

    let sleepMinutes = await this.repo.getRecentSleepSessionMinutes(memberId, db);
    if (sleepMinutes === null) {
      const fromSamples = await this.repo.getSleepFromSamples(memberId, date, db);
      sleepMinutes = fromSamples
        ? Number(fromSamples.aggregation === 'daily_total' ? fromSamples.max_mins : fromSamples.total_mins)
        : 0;
    }

    const vitals = await this.repo.getRecentVitalAverages(memberId, db);
    return scoreWellness({
      steps, activeCalories, workoutMins, sleepMinutes,
      restingHr: whole(vitals.avg_hr), spo2: whole(vitals.avg_spo2), hrv: whole(vitals.max_hrv),
      heightCm: member?.height_cm != null ? Number(member.height_cm) : null,
      weightKg: member?.weight_kg != null ? Number(member.weight_kg) : null,
      date,
    });
  }
}
