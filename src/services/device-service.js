import { ApplicationError } from '../errors/application-error.js';
import { localDate } from '../util/time.js';

const MGDL_PER_MMOL = 18.0182;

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
}

/** Connected-devices screen: what is paired, its battery and last sync, and fingerstick calibration. */
export class DeviceService {
  constructor({ deviceRepo, vitalsRepo, settingsService, now = () => new Date() }) {
    this.repo = deviceRepo;
    this.vitals = vitalsRepo;
    this.settings = settingsService;
    this.now = now;
  }

  async list(memberId) {
    const devices = await this.repo.list(memberId);
    const items = devices.map((d) => ({
      id: d.id, provider: d.provider, model: d.model, status: d.status, batteryPct: d.batteryPct, metrics: d.metrics,
      lastSyncAt: d.lastSyncAt, calibration: d.metadata?.calibration ?? null,
      kind: d.metrics.includes('blood_glucose') ? 'glucose_monitor' : d.metrics.includes('blood_pressure_systolic') ? 'blood_pressure_monitor' : 'wearable',
    }));
    return {
      items,
      summary: {
        connected: items.filter((d) => ['connected', 'syncing'].includes(d.status)).length,
        total: items.length,
        lastSyncAt: items.reduce((latest, d) => (d.lastSyncAt && (!latest || d.lastSyncAt > latest) ? d.lastSyncAt : latest), null),
      },
    };
  }

  /** Compares a fingerstick meter value with the sensor's latest reading and stores the difference. */
  async calibrate(memberId, id, { meterValue, unit }) {
    const device = await this.repo.get(memberId, id);
    if (!device) throw new ApplicationError('Device not found', 404, 'not_found');
    const isGlucoseMonitor = (Array.isArray(device.metrics) && device.metrics.includes('blood_glucose')) ||
      (typeof device.provider === 'string' && (device.provider.includes('cgm') || device.provider.includes('glucose') || device.provider === 'dexcom' || device.provider === 'abbott'));
    if (!isGlucoseMonitor) throw new ApplicationError('Only glucose monitors can be calibrated', 422, 'invalid_input');
    const meterMgDl = unit === 'mmol/L' ? meterValue * MGDL_PER_MMOL : meterValue;
    if (meterMgDl < 20 || meterMgDl > 600) throw new ApplicationError('That reading is outside the supported range', 422, 'invalid_input');
    const sensor = await this.repo.latestSensorReading(memberId, 'blood_glucose', device.provider);
    const at = this.now();
    let offset = 0;
    if (sensor) {
      if (at - new Date(sensor.recordedAt) > 30 * 60_000) throw new ApplicationError('The sensor reading is older than 30 minutes. Sync the sensor and try again', 409, 'stale_sensor_reading');
      offset = Math.round((meterMgDl - sensor.value) * 10) / 10;
    }

    const { timeZone } = await this.settings.load(memberId);
    await this.vitals.insertReadings(memberId, [{
      metric: 'blood_glucose', value: Math.round(meterMgDl), unit: 'mg/dL', recordedAt: at, localDate: localDate(timeZone, at), metadata: { context: 'fingerstick' },
    }]);
    const calibration = await this.repo.saveCalibration(memberId, id, { offsetMgDl: offset, meterMgDl: Math.round(meterMgDl), sensorMgDl: sensor ? sensor.value : Math.round(meterMgDl), calibratedAt: at.toISOString() });
    return { calibration };
  }
}
