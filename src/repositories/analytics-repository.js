/** Aggregate queries behind the glucose, blood-pressure and post-meal analytics report. */
export class AnalyticsRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async getGlucoseStats(memberId, from, to, range) {
    const { rows } = await this.pool.query(
      `SELECT count(*)::int AS n, avg(value)::float8 AS mean, stddev_samp(value)::float8 AS sd,
              count(*) FILTER (WHERE value < $4)::int AS low,
              count(*) FILTER (WHERE value >= $4 AND value <= $5)::int AS in_range,
              count(*) FILTER (WHERE value > $5 AND value <= $6)::int AS high,
              count(*) FILTER (WHERE value > $6)::int AS very_high
         FROM timeseries
        WHERE member_id = $1 AND metric_type = 'blood_glucose' AND unit = 'mg/dL' AND local_date BETWEEN $2::date AND $3::date`,
      [memberId, from, to, range.low, range.high, range.veryHigh],
    );
    return rows[0];
  }

  async getGlucoseProfileByHour(memberId, from, to, timeZone) {
    const { rows } = await this.pool.query(
      `SELECT EXTRACT(hour FROM recorded_at AT TIME ZONE $4)::int AS hour,
              percentile_cont(ARRAY[0.1,0.25,0.5,0.75,0.9]) WITHIN GROUP (ORDER BY value) AS p, count(*)::int AS n
         FROM timeseries
        WHERE member_id = $1 AND metric_type = 'blood_glucose' AND unit = 'mg/dL' AND local_date BETWEEN $2::date AND $3::date
        GROUP BY 1 ORDER BY 1`,
      [memberId, from, to, timeZone],
    );
    return rows;
  }

  async getBloodPressureAverage(memberId, from, to) {
    const { rows } = await this.pool.query(
      `SELECT avg(value) FILTER (WHERE metric_type = 'blood_pressure_systolic')::float8 AS systolic,
              avg(value) FILTER (WHERE metric_type = 'blood_pressure_diastolic')::float8 AS diastolic,
              count(*) FILTER (WHERE metric_type = 'blood_pressure_systolic')::int AS n
         FROM timeseries WHERE member_id = $1 AND metric_type IN ('blood_pressure_systolic','blood_pressure_diastolic')
          AND local_date BETWEEN $2::date AND $3::date`,
      [memberId, from, to],
    );
    return rows[0];
  }

  async getDailySystolic(memberId, from, to, timeZone) {
    const { rows } = await this.pool.query(
      `SELECT local_date::text AS date,
              avg(value) FILTER (WHERE EXTRACT(hour FROM recorded_at AT TIME ZONE $4) < 12)::float8 AS morning,
              avg(value) FILTER (WHERE EXTRACT(hour FROM recorded_at AT TIME ZONE $4) >= 12)::float8 AS evening
         FROM timeseries WHERE member_id = $1 AND metric_type = 'blood_pressure_systolic' AND local_date BETWEEN $2::date AND $3::date
        GROUP BY local_date ORDER BY local_date`,
      [memberId, from, to, timeZone],
    );
    return rows;
  }

  async getSystolicDayNight(memberId, from, to, timeZone) {
    const { rows } = await this.pool.query(
      `SELECT avg(value) FILTER (WHERE EXTRACT(hour FROM recorded_at AT TIME ZONE $4) < 6)::float8 AS night,
              avg(value) FILTER (WHERE EXTRACT(hour FROM recorded_at AT TIME ZONE $4) BETWEEN 6 AND 21)::float8 AS day
         FROM timeseries WHERE member_id = $1 AND metric_type = 'blood_pressure_systolic' AND local_date BETWEEN $2::date AND $3::date`,
      [memberId, from, to, timeZone],
    );
    return rows[0];
  }

  async getAverageHeartRate(memberId, from, to) {
    const { rows } = await this.pool.query(
      `SELECT avg(value)::float8 AS hr FROM timeseries WHERE member_id = $1 AND metric_type IN ('resting_heart_rate','heart_rate')
          AND local_date BETWEEN $2::date AND $3::date`,
      [memberId, from, to],
    );
    return rows[0].hr;
  }

  async getPostMealGlucoseRise(memberId, from, to) {
    const { rows } = await this.pool.query(
      `SELECT m.meal_type AS "mealType", count(*)::int AS meals, avg(peak.v - base.v)::float8 AS delta
         FROM meal_logs m
         JOIN LATERAL (SELECT value AS v FROM timeseries t WHERE t.member_id = m.member_id AND t.metric_type = 'blood_glucose'
                          AND t.recorded_at BETWEEN m.logged_at - interval '30 minutes' AND m.logged_at
                        ORDER BY t.recorded_at DESC LIMIT 1) base ON TRUE
         JOIN LATERAL (SELECT max(value) AS v FROM timeseries t WHERE t.member_id = m.member_id AND t.metric_type = 'blood_glucose'
                          AND t.recorded_at BETWEEN m.logged_at AND m.logged_at + interval '2 hours') peak ON peak.v IS NOT NULL
        WHERE m.member_id = $1 AND m.for_date BETWEEN $2::date AND $3::date GROUP BY m.meal_type`,
      [memberId, from, to],
    );
    return rows;
  }

  async countMealLogDays(memberId, from, to) {
    const { rows } = await this.pool.query(
      'SELECT count(DISTINCT for_date)::int AS days FROM meal_logs WHERE member_id = $1 AND for_date BETWEEN $2::date AND $3::date',
      [memberId, from, to],
    );
    return rows[0].days;
  }
}
