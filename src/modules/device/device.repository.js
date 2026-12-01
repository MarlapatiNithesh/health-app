export class DeviceRepository {
  constructor(pool) { this.pool = pool; }

  async list(memberId) {
    const { rows } = await this.pool.query(
      `SELECT id, provider, model, status, battery_pct AS "batteryPct", metrics_provided AS "metrics",
              last_sync_at AS "lastSyncAt", connected_at AS "connectedAt", metadata
         FROM wearable_links WHERE member_id = $1 AND provider NOT IN ('apple_health', 'health_connect', 'phone_pedometer')
        ORDER BY (status IN ('connected','syncing')) DESC, provider`,
      [memberId],
    );
    return rows;
  }

  // The Bluetooth watch the member connected (one at a time): its name, battery and what it reports
  async saveWatch(memberId, { name, bleId, batteryPct = null, metrics = ['heart_rate'], metadata = {} }) {
    const cleanMetadata = { ...(metadata && typeof metadata === 'object' ? metadata : {}), bleId };
    const { rows } = await this.pool.query(
      `INSERT INTO wearable_links (member_id, provider, connection_type, status, model, battery_pct, metrics_provided, metadata, connected_at, last_sync_at)
       VALUES ($1, 'ble_watch', 'ble', 'connected', $2, $3, $4::text[], $5::jsonb, now(), now())
       ON CONFLICT (member_id, provider) DO UPDATE SET
         status = 'connected', model = EXCLUDED.model, battery_pct = COALESCE(EXCLUDED.battery_pct, wearable_links.battery_pct),
         metrics_provided = CASE
           WHEN cardinality(EXCLUDED.metrics_provided) > 0 THEN
             ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(wearable_links.metrics_provided, '{}'::text[]) || EXCLUDED.metrics_provided) AS x)
           ELSE EXCLUDED.metrics_provided
         END,
         metadata = wearable_links.metadata || EXCLUDED.metadata,
         connected_at = now(), disconnected_at = NULL, updated_at = now()
       RETURNING id, provider, model, status, battery_pct AS "batteryPct", metrics_provided AS metrics, last_sync_at AS "lastSyncAt", metadata`,
      [memberId, name, batteryPct, metrics, JSON.stringify(cleanMetadata)],
    );
    return rows[0];
  }

  async forgetWatch(memberId) {
    const { rowCount } = await this.pool.query(
      `UPDATE wearable_links SET status = 'disconnected', disconnected_at = now(), updated_at = now()
        WHERE member_id = $1 AND provider = 'ble_watch'`,
      [memberId],
    );
    return rowCount > 0;
  }

  async get(memberId, id) {
    const { rows } = await this.pool.query(
      `SELECT id, provider, metrics_provided AS metrics, metadata FROM wearable_links WHERE member_id = $1 AND id = $2`, [memberId, id],
    );
    return rows[0] ?? null;
  }

  async latestSensorReading(memberId, metric, provider = null) {
    if (provider) {
      const { rows: devRows } = await this.pool.query(
        `SELECT value, unit, recorded_at AS "recordedAt" FROM timeseries
          WHERE member_id = $1 AND metric_type = $2 AND provider = $3 ORDER BY recorded_at DESC LIMIT 1`, [memberId, metric, provider],
      );
      if (devRows.length > 0) return devRows[0];
      return null;
    }
    const { rows } = await this.pool.query(
      `SELECT value, unit, recorded_at AS "recordedAt" FROM timeseries
        WHERE member_id = $1 AND metric_type = $2 AND provider <> 'manual' ORDER BY recorded_at DESC LIMIT 1`, [memberId, metric],
    );
    return rows[0] ?? null;
  }

  async saveCalibration(memberId, id, calibration) {
    const { rows } = await this.pool.query(
      `UPDATE wearable_links SET metadata = jsonb_set(metadata, '{calibration}', $3::jsonb)
        WHERE member_id = $1 AND id = $2 RETURNING metadata`, [memberId, id, JSON.stringify(calibration)],
    );
    return rows[0]?.metadata?.calibration ?? null;
  }

  async countConnectedDevices(memberId, client = this.pool) {
    const { rows: [{ n }] } = await client.query(
      `SELECT count(*)::int AS n FROM wearable_links WHERE member_id = $1 AND status IN ('connected','syncing')`, [memberId],
    );
    return n;
  }
}
