import { MANUAL_PROVIDER } from '../../constants/vitals.js';

// A provider may report both interval rows and a daily total for the same day;
// prefer its daily total, otherwise sum its intervals. Across providers take the
// largest figure so a phone and a watch counting the same steps are not added.
const PROVIDER_TOTAL = `
  COALESCE(max(value) FILTER (WHERE aggregation = 'daily_total'),
           sum(value) FILTER (WHERE aggregation <> 'daily_total'))`;

export class VitalsRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async insertReadings(memberId, rows, client = this.pool) {
    const { rows: inserted } = await client.query(
      `INSERT INTO timeseries
         (member_id, provider, device_key, metric_type, aggregation, recorded_at, local_date, value, unit, quality_flag, metadata)
       SELECT $1, $7, '', t.metric, 'instant', t.recorded_at, t.local_date, t.value, t.unit, 'good', t.metadata
         FROM unnest($2::text[], $3::timestamptz[], $4::date[], $5::float8[], $6::text[], $8::jsonb[])
              AS t(metric, recorded_at, local_date, value, unit, metadata)
       ON CONFLICT (member_id, provider, device_key, metric_type, aggregation, recorded_at) DO NOTHING
       RETURNING metric_type AS metric, recorded_at AS "recordedAt", value, unit`,
      [
        memberId,
        rows.map((r) => r.metric),
        rows.map((r) => r.recordedAt),
        rows.map((r) => r.localDate),
        rows.map((r) => r.value),
        rows.map((r) => r.unit),
        MANUAL_PROVIDER,
        rows.map((r) => JSON.stringify(r.metadata ?? {})),
      ],
    );
    return inserted;
  }

  // Latest row per metric, one index probe each, optionally limited to what the
  // patient logged by hand or to what a device synced.
  async getLatest(memberId, metrics, { source }, client = this.pool) {
    const predicate = source === 'any' ? 'AND $3::text IS NOT NULL'
      : source === 'manual' ? 'AND provider = $3' : 'AND provider <> $3';
    const { rows } = await client.query(
      `SELECT m.metric, r.recorded_at AS "recordedAt", r.value, r.unit, r.metadata
         FROM unnest($2::text[]) AS m(metric)
         JOIN LATERAL (
           SELECT recorded_at, value, unit, metadata FROM timeseries
            WHERE member_id = $1 AND metric_type = m.metric ${predicate}
            ORDER BY recorded_at DESC LIMIT 1
         ) r ON TRUE`,
      [memberId, metrics, MANUAL_PROVIDER],
    );
    return new Map(rows.map((row) => [row.metric, row]));
  }

  // For each metric: when it was last read (any day) and what happened today.
  async getPlanState(memberId, metrics, date, client = this.pool) {
    const { rows } = await client.query(
      `SELECT m.metric,
              last.recorded_at AS "lastAt",
              COALESCE(day.cnt, 0)   AS "todayCount",
              COALESCE(day.total, 0) AS "todayTotal"
         FROM unnest($2::text[]) AS m(metric)
         LEFT JOIN LATERAL (
           SELECT recorded_at FROM timeseries
            WHERE member_id = $1 AND metric_type = m.metric
            ORDER BY recorded_at DESC LIMIT 1
         ) last ON TRUE
         LEFT JOIN LATERAL (
           SELECT sum(cnt)::int AS cnt, max(prov_total) AS total FROM (
             SELECT count(*) AS cnt, ${PROVIDER_TOTAL} AS prov_total
               FROM timeseries
              WHERE member_id = $1 AND local_date = $3::date AND metric_type = m.metric
              GROUP BY provider
           ) p
         ) day ON TRUE`,
      [memberId, metrics, date],
    );
    return new Map(rows.map((row) => [row.metric, {
      lastAt: row.lastAt,
      todayCount: Number(row.todayCount),
      todayTotal: Number(row.todayTotal),
    }]));
  }

  // Every stored reading of some metrics between two local dates, oldest first (for the history charts)
  async getSeriesRows(memberId, metrics, fromDate, toDate, client = this.pool) {
    const { rows } = await client.query(
      `SELECT metric_type AS metric, provider, aggregation, recorded_at AS "recordedAt", local_date::text AS date, value
         FROM timeseries
        WHERE member_id = $1 AND metric_type = ANY($2::text[]) AND local_date BETWEEN $3::date AND $4::date
        ORDER BY recorded_at`,
      [memberId, metrics, fromDate, toDate],
    );
    return rows.map((r) => ({ ...r, value: Number(r.value) }));
  }

  async getDailyTotals(memberId, fromDate, toDate, metric, client = this.pool) {
    const { rows } = await client.query(
      `SELECT local_date::text AS date, max(prov_total) AS total FROM (
         SELECT local_date, provider, ${PROVIDER_TOTAL} AS prov_total
           FROM timeseries
          WHERE member_id = $1 AND metric_type = $2 AND local_date BETWEEN $3::date AND $4::date
          GROUP BY local_date, provider
       ) x
       GROUP BY local_date ORDER BY local_date`,
      [memberId, metric, fromDate, toDate],
    );
    return new Map(rows.map((row) => [row.date, Number(row.total)]));
  }

  async getDailyTotalsByMetrics(memberId, fromDate, toDate, metrics, client = this.pool) {
    const { rows } = await client.query(
      `SELECT metric_type AS metric, local_date::text AS date, max(prov_total) AS total FROM (
         SELECT metric_type, local_date, provider, ${PROVIDER_TOTAL} AS prov_total
           FROM timeseries
          WHERE member_id = $1 AND metric_type = ANY($2::text[]) AND local_date BETWEEN $3::date AND $4::date
          GROUP BY metric_type, local_date, provider
       ) x
       GROUP BY metric_type, local_date ORDER BY local_date`,
      [memberId, metrics, fromDate, toDate],
    );
    const out = new Map(metrics.map((m) => [m, new Map()]));
    for (const row of rows) {
      let map = out.get(row.metric);
      if (!map) {
        map = new Map();
        out.set(row.metric, map);
      }
      map.set(row.date, Number(row.total));
    }
    return out;
  }

  async getDayTotalsForMetrics(memberId, date, metrics, client = this.pool) {
    const { rows } = await client.query(
      `SELECT metric_type AS metric, max(prov_total) AS total FROM (
         SELECT metric_type, provider, ${PROVIDER_TOTAL} AS prov_total
           FROM timeseries
          WHERE member_id = $1 AND local_date = $2::date AND metric_type = ANY($3::text[])
          GROUP BY metric_type, provider
       ) x
       GROUP BY metric_type`,
      [memberId, date, metrics],
    );
    return Object.fromEntries(rows.map((row) => [row.metric, Number(row.total)]));
  }

  async getMetricPresence(memberId, metrics, sinceDate, client = this.pool) {
    const { rows } = await client.query(
      `SELECT m.metric
         FROM unnest($2::text[]) AS m(metric)
        WHERE EXISTS (
          SELECT 1 FROM timeseries
           WHERE member_id = $1 AND metric_type = m.metric AND local_date >= $3::date)`,
      [memberId, metrics, sinceDate],
    );
    return new Set(rows.map((row) => row.metric));
  }

  // History for one metric, newest first, keyset-paginated on (recorded_at, provider).
  // Blood pressure pairs each systolic row with its diastolic twin in one pass.
  async listReadings(memberId, { metric, pairMetric = null, limit, cursor }, client = this.pool) {
    const { rows } = await client.query(
      `SELECT s.recorded_at AS "recordedAt", s.provider, s.value, s.unit, d.value AS "pairValue"
         FROM timeseries s
         LEFT JOIN timeseries d
                ON d.member_id = s.member_id AND d.provider = s.provider AND d.device_key = s.device_key
               AND d.aggregation = s.aggregation AND d.recorded_at = s.recorded_at
               AND d.metric_type = $3::text
        WHERE s.member_id = $1 AND s.metric_type = $2
          AND ($4::timestamptz IS NULL OR (s.recorded_at, s.provider) < ($4::timestamptz, $5::text))
        ORDER BY s.recorded_at DESC, s.provider DESC
        LIMIT $6`,
      [memberId, metric, pairMetric, cursor?.at ?? null, cursor?.provider ?? null, limit + 1],
    );
    return rows;
  }

  async getLastSyncAt(memberId, client = this.pool) {
    const { rows } = await client.query(
      'SELECT max(last_sync_at) AS "syncedAt" FROM wearable_links WHERE member_id = $1',
      [memberId],
    );
    return rows[0]?.syncedAt ?? null;
  }

  async getLastStepsAt(memberId, since) {
    const { rows } = await this.pool.query(
      `SELECT max(recorded_at) AS at FROM timeseries WHERE member_id = $1 AND metric_type = 'steps' AND value > 0 AND recorded_at > $2`,
      [memberId, since]);
    return rows[0]?.at ?? null;
  }

  async getDayStepsTotal(memberId, date) {
    const { rows } = await this.pool.query(
      `SELECT COALESCE(SUM(value), 0) AS steps FROM timeseries WHERE member_id = $1 AND metric_type = 'steps' AND local_date = $2`,
      [memberId, date]);
    return Number(rows[0].steps);
  }

  async getWeightChange(memberId, from, to) {
    const { rows } = await this.pool.query(
      `SELECT (array_agg(value ORDER BY recorded_at ASC))[1]  AS first,
              (array_agg(value ORDER BY recorded_at DESC))[1] AS last
         FROM timeseries WHERE member_id = $1 AND metric_type = 'weight' AND local_date BETWEEN $2::date AND $3::date`,
      [memberId, from, to]);
    return rows[0];
  }

  async listFhirReadings(memberId, since) {
    const { rows } = await this.pool.query(
      `SELECT metric_type, value, unit, recorded_at FROM timeseries
        WHERE member_id = $1 AND metric_type IN ('blood_glucose','blood_pressure_systolic','blood_pressure_diastolic','heart_rate','weight','spo2')
          AND recorded_at > $2 ORDER BY recorded_at DESC LIMIT 1000`, [memberId, since]);
    return rows;
  }


  /** Metrics the member has allowed on their phone's health store (reported by the app after they switch them on). */
  async getPhoneHealthAccess(memberId) {
    const { rows } = await this.pool.query(
      `SELECT DISTINCT unnest(metrics_provided) AS metric
         FROM wearable_links
        WHERE member_id = $1 AND connection_type = 'phone_sdk' AND status IN ('connected', 'syncing')`,
      [memberId],
    );
    return rows.map((r) => r.metric).sort();
  }

  /** Logged readings for one metric since a time, newest first (blood pressure pairs systolic with diastolic). */
  async listReadingsSince(memberId, { metric, pairMetric = null, since, limit }, client = this.pool) {
    const { rows } = await client.query(
      `SELECT s.recorded_at AS "recordedAt", s.provider, s.value, s.unit, d.value AS "pairValue"
         FROM timeseries s
         LEFT JOIN timeseries d
                ON d.member_id = s.member_id AND d.provider = s.provider AND d.device_key = s.device_key
               AND d.aggregation = s.aggregation AND d.recorded_at = s.recorded_at AND d.metric_type = $3::text
        WHERE s.member_id = $1 AND s.metric_type = $2 AND s.recorded_at >= $4::timestamptz
        ORDER BY s.recorded_at DESC, s.provider DESC
        LIMIT $5`,
      [memberId, metric, pairMetric, since, limit],
    );
    return rows;
  }

}
