/** Read-side queries behind the wellness score. Every method accepts an optional transaction client. */
export class WellnessRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async getBodyProfile(memberId, db = this.pool) {
    const { rows } = await db.query(
      'SELECT height_cm, weight_kg, timezone FROM members WHERE id = $1',
      [memberId],
    );
    return rows[0] ?? null;
  }

  async hasSamplesOn(memberId, date, db = this.pool) {
    const { rowCount } = await db.query(
      `SELECT 1 FROM timeseries
        WHERE member_id = $1 AND (local_date = $2::date OR (local_date IS NULL AND recorded_at::date = $2::date)) LIMIT 1`,
      [memberId, date],
    );
    return rowCount > 0;
  }

  async getLatestSampleDate(memberId, db = this.pool) {
    const { rows } = await db.query(
      `SELECT COALESCE(local_date, recorded_at::date) AS local_date FROM timeseries
        WHERE member_id = $1 ORDER BY COALESCE(local_date, recorded_at::date) DESC LIMIT 1`,
      [memberId],
    );
    return rows[0]?.local_date ?? null;
  }

  async getActivityTotals(memberId, date, db = this.pool) {
    const { rows } = await db.query(
      `SELECT metric_type, aggregation, SUM(value) AS total_val, MAX(value) AS max_val
         FROM timeseries
        WHERE member_id = $1
          AND (local_date = $2::date OR (local_date IS NULL AND recorded_at::date = $2::date))
          AND metric_type IN ('steps', 'step_count', 'calories', 'active_calories', 'active_energy_burned', 'workout', 'active_minutes')
        GROUP BY metric_type, aggregation`,
      [memberId, date],
    );
    return rows;
  }

  async getRecentSleepSessionMinutes(memberId, db = this.pool) {
    const { rows } = await db.query(
      `SELECT sleep_total_duration_mins AS mins FROM sleep_sessions
        WHERE member_id = $1 AND started_at >= now() - interval '2 days'
        ORDER BY started_at DESC LIMIT 1`,
      [memberId],
    );
    return rows[0]?.mins ? Number(rows[0].mins) : null;
  }

  async getSleepFromSamples(memberId, date, db = this.pool) {
    const { rows } = await db.query(
      `SELECT SUM(value) AS total_mins, MAX(value) AS max_mins, aggregation
         FROM timeseries
        WHERE member_id = $1 AND metric_type = 'sleep'
          AND (local_date = $2::date OR recorded_at >= now() - interval '2 days')
        GROUP BY aggregation ORDER BY total_mins DESC LIMIT 1`,
      [memberId, date],
    );
    return rows[0] ?? null;
  }

  async getRecentVitalAverages(memberId, db = this.pool) {
    const { rows } = await db.query(
      `SELECT AVG(CASE WHEN metric_type IN ('resting_heart_rate', 'heart_rate') THEN value END) AS avg_hr,
              AVG(CASE WHEN metric_type IN ('spo2', 'blood_oxygen') THEN value END) AS avg_spo2,
              MAX(CASE WHEN metric_type IN ('hrv', 'heart_rate_variability') THEN value END) AS max_hrv
         FROM timeseries
        WHERE member_id = $1 AND recorded_at >= now() - interval '3 days'`,
      [memberId],
    );
    return rows[0] ?? {};
  }
}
