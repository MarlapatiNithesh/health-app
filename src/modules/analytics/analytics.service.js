import { addDays, localDate } from '../../util/time.js';

const round = (value, digits = 1) => (value == null ? null : Math.round(value * 10 ** digits) / 10 ** digits);
const pct = (part, whole) => (whole > 0 ? round((part / whole) * 100) : null);

export const RANGE = Object.freeze({ low: 70, high: 180, veryHigh: 250 });

/** Glucose, blood-pressure and post-meal analytics over 7, 14, 30 or 90 days, computed from stored readings. */
export class AnalyticsService {
  constructor({ analyticsRepo, settingsService, now = () => new Date() }) {
    this.repo = analyticsRepo;
    this.settings = settingsService;
    this.now = now;
  }

  async getOverview(memberId, days) {
    const { timeZone } = await this.settings.load(memberId);
    const today = localDate(timeZone, this.now());
    const from = addDays(today, -(days - 1));
    const prevFrom = addDays(from, -days);
    const prevTo = addDays(from, -1);

    const [g, prev, agp, bp, daily, night, hr, post, mealLogDays] = await Promise.all([
      this.repo.getGlucoseStats(memberId, from, today, RANGE),
      this.repo.getGlucoseStats(memberId, prevFrom, prevTo, RANGE),
      this.repo.getGlucoseProfileByHour(memberId, from, today, timeZone),
      this.repo.getBloodPressureAverage(memberId, from, today),
      this.repo.getDailySystolic(memberId, from, today, timeZone),
      this.repo.getSystolicDayNight(memberId, from, today, timeZone),
      this.repo.getAverageHeartRate(memberId, from, today),
      this.repo.getPostMealGlucoseRise(memberId, from, today),
      this.repo.countMealLogDays(memberId, from, today),
    ]);

    const tir = pct(g.in_range, g.n);
    const prevTir = pct(prev.in_range, prev.n);
    const mean = g.mean;
    const day = night.day; const nightMean = night.night;
    return {
      days, from, to: today, timeZone,
      glucose: {
        readings: g.n,
        timeInRange: { percent: tir, targetPercent: 70, changeFromPreviousPeriod: tir != null && prevTir != null ? round(tir - prevTir) : null },
        distribution: {
          below70: { count: g.low, percent: pct(g.low, g.n) }, range70to180: { count: g.in_range, percent: tir },
          range181to250: { count: g.high, percent: pct(g.high, g.n) }, above250: { count: g.very_high, percent: pct(g.very_high, g.n) },
        },
        meanMgDl: round(mean), gmiPercent: mean == null ? null : round(3.31 + 0.02392 * mean, 1),
        variabilityCvPercent: mean ? round((g.sd / mean) * 100) : null, cvTargetPercent: 36,
        agp: agp.map((r) => ({ hour: r.hour, readings: r.n, p10: round(r.p[0]), p25: round(r.p[1]), p50: round(r.p[2]), p75: round(r.p[3]), p90: round(r.p[4]) })),
      },
      bloodPressure: {
        readings: bp.n,
        average: bp.n ? { systolic: Math.round(bp.systolic), diastolic: Math.round(bp.diastolic) } : null,
        dailySystolic: daily.map((r) => ({ date: r.date, morning: round(r.morning, 0), evening: round(r.evening, 0) })),
        nocturnalDipPercent: day && nightMean ? round(((day - nightMean) / day) * 100) : null,
        restingHeartRate: hr == null ? null : Math.round(hr),
      },
      postprandial: {
        byMeal: post.map((r) => ({ mealType: r.mealType, meals: r.meals, averageRiseMgDl: round(r.delta, 0) })),
        daysWithMealLog: mealLogDays, mealLogAdherencePercent: pct(mealLogDays, days),
      },
    };
  }
}
