import { addDays, localDate } from '../util/time.js';

const round = (value, digits = 1) => (value == null ? null : Math.round(value * 10 ** digits) / 10 ** digits);
const pct = (part, whole) => (whole > 0 ? round((part / whole) * 100) : null);

export const RANGE = Object.freeze({ low: 70, high: 180, veryHigh: 250 });

/** Glucose, blood-pressure and post-meal analytics over 7, 14, 30 or 90 days, computed from stored readings. */
export class AnalyticsService {
  constructor({ pool, settingsService, now = () => new Date() }) {
    this.pool = pool;
    this.settings = settingsService;
    this.now = now;
  }

  async #glucose(memberId, from, to) {
    const { rows: [r] } = await this.pool.query(
      `SELECT count(*)::int AS n, avg(value)::float8 AS mean, stddev_samp(value)::float8 AS sd,
              count(*) FILTER (WHERE value < $4)::int AS low,
              count(*) FILTER (WHERE value >= $4 AND value <= $5)::int AS in_range,
              count(*) FILTER (WHERE value > $5 AND value <= $6)::int AS high,
              count(*) FILTER (WHERE value > $6)::int AS very_high
         FROM timeseries
        WHERE member_id = $1 AND metric_type = 'blood_glucose' AND unit = 'mg/dL' AND local_date BETWEEN $2::date AND $3::date`,
      [memberId, from, to, RANGE.low, RANGE.high, RANGE.veryHigh],
    );
    return r;
  }

  async getOverview(memberId, days) {
    const { timeZone } = await this.settings.load(memberId);
    const today = localDate(timeZone, this.now());
    const from = addDays(today, -(days - 1));
    const prevFrom = addDays(from, -days);
    const prevTo = addDays(from, -1);

    const [g, prev, agp, bp, daily, night, hr, post, meals] = await Promise.all([
      this.#glucose(memberId, from, today),
      this.#glucose(memberId, prevFrom, prevTo),
      this.pool.query(
        `SELECT EXTRACT(hour FROM recorded_at AT TIME ZONE $4)::int AS hour,
                percentile_cont(ARRAY[0.1,0.25,0.5,0.75,0.9]) WITHIN GROUP (ORDER BY value) AS p, count(*)::int AS n
           FROM timeseries
          WHERE member_id = $1 AND metric_type = 'blood_glucose' AND unit = 'mg/dL' AND local_date BETWEEN $2::date AND $3::date
          GROUP BY 1 ORDER BY 1`, [memberId, from, today, timeZone]),
      this.pool.query(
        `SELECT avg(value) FILTER (WHERE metric_type = 'blood_pressure_systolic')::float8 AS systolic,
                avg(value) FILTER (WHERE metric_type = 'blood_pressure_diastolic')::float8 AS diastolic,
                count(*) FILTER (WHERE metric_type = 'blood_pressure_systolic')::int AS n
           FROM timeseries WHERE member_id = $1 AND metric_type IN ('blood_pressure_systolic','blood_pressure_diastolic')
            AND local_date BETWEEN $2::date AND $3::date`, [memberId, from, today]),
      this.pool.query(
        `SELECT local_date::text AS date,
                avg(value) FILTER (WHERE EXTRACT(hour FROM recorded_at AT TIME ZONE $4) < 12)::float8 AS morning,
                avg(value) FILTER (WHERE EXTRACT(hour FROM recorded_at AT TIME ZONE $4) >= 12)::float8 AS evening
           FROM timeseries WHERE member_id = $1 AND metric_type = 'blood_pressure_systolic' AND local_date BETWEEN $2::date AND $3::date
          GROUP BY local_date ORDER BY local_date`, [memberId, from, today, timeZone]),
      this.pool.query(
        `SELECT avg(value) FILTER (WHERE EXTRACT(hour FROM recorded_at AT TIME ZONE $4) < 6)::float8 AS night,
                avg(value) FILTER (WHERE EXTRACT(hour FROM recorded_at AT TIME ZONE $4) BETWEEN 6 AND 21)::float8 AS day
           FROM timeseries WHERE member_id = $1 AND metric_type = 'blood_pressure_systolic' AND local_date BETWEEN $2::date AND $3::date`,
        [memberId, from, today, timeZone]),
      this.pool.query(
        `SELECT avg(value)::float8 AS hr FROM timeseries WHERE member_id = $1 AND metric_type IN ('resting_heart_rate','heart_rate')
            AND local_date BETWEEN $2::date AND $3::date`, [memberId, from, today]),
      this.pool.query(
        `SELECT m.meal_type AS "mealType", count(*)::int AS meals, avg(peak.v - base.v)::float8 AS delta
           FROM meal_logs m
           JOIN LATERAL (SELECT value AS v FROM timeseries t WHERE t.member_id = m.member_id AND t.metric_type = 'blood_glucose'
                            AND t.recorded_at BETWEEN m.logged_at - interval '30 minutes' AND m.logged_at
                          ORDER BY t.recorded_at DESC LIMIT 1) base ON TRUE
           JOIN LATERAL (SELECT max(value) AS v FROM timeseries t WHERE t.member_id = m.member_id AND t.metric_type = 'blood_glucose'
                            AND t.recorded_at BETWEEN m.logged_at AND m.logged_at + interval '2 hours') peak ON peak.v IS NOT NULL
          WHERE m.member_id = $1 AND m.for_date BETWEEN $2::date AND $3::date GROUP BY m.meal_type`, [memberId, from, today]),
      this.pool.query(
        `SELECT count(DISTINCT for_date)::int AS days FROM meal_logs WHERE member_id = $1 AND for_date BETWEEN $2::date AND $3::date`,
        [memberId, from, today]),
    ]);

    const tir = pct(g.in_range, g.n);
    const prevTir = pct(prev.in_range, prev.n);
    const mean = g.mean;
    const day = night.rows[0].day; const nightMean = night.rows[0].night;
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
        agp: agp.rows.map((r) => ({ hour: r.hour, readings: r.n, p10: round(r.p[0]), p25: round(r.p[1]), p50: round(r.p[2]), p75: round(r.p[3]), p90: round(r.p[4]) })),
      },
      bloodPressure: {
        readings: bp.rows[0].n,
        average: bp.rows[0].n ? { systolic: Math.round(bp.rows[0].systolic), diastolic: Math.round(bp.rows[0].diastolic) } : null,
        dailySystolic: daily.rows.map((r) => ({ date: r.date, morning: round(r.morning, 0), evening: round(r.evening, 0) })),
        nocturnalDipPercent: day && nightMean ? round(((day - nightMean) / day) * 100) : null,
        restingHeartRate: hr.rows[0].hr == null ? null : Math.round(hr.rows[0].hr),
      },
      postprandial: {
        byMeal: post.rows.map((r) => ({ mealType: r.mealType, meals: r.meals, averageRiseMgDl: round(r.delta, 0) })),
        daysWithMealLog: meals.rows[0].days, mealLogAdherencePercent: pct(meals.rows[0].days, days),
      },
    };
  }
}
