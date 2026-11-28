export class DeviceRepository {
  constructor(pool) { this.pool = pool; }

  async list(memberId) {
    const { rows } = await this.pool.query(
      `SELECT id, provider, model, status, battery_pct AS "batteryPct", metrics_provided AS "metrics",
              last_sync_at AS "lastSyncAt", connected_at AS "connectedAt", metadata
         FROM wearable_links WHERE member_id = $1 ORDER BY (status IN ('connected','syncing')) DESC, provider`,
      [memberId],
    );
    return rows;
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
