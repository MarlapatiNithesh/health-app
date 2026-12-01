import { ApplicationError } from '../../errors/application-error.js';
import { localDate } from '../../util/time.js';

const MGDL_PER_MMOL = 18.0182;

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

  /** The member connected a watch over Bluetooth: remember which one, so it shows in Device Sync. */
  async saveWatch(memberId, { name, bleId, batteryPct, heartRate, metrics, manufacturer, capabilities, firmware }) {
    const cleanMetrics = Array.isArray(metrics) && metrics.length > 0
      ? [...new Set(metrics.map((m) => String(m).toLowerCase()).slice(0, 20))]
      : (heartRate === false ? [] : ['heart_rate']);
    const watch = await this.repo.saveWatch(memberId, {
      name: String(name || 'Smartwatch').slice(0, 100),
      bleId: String(bleId || '').slice(0, 120),
      batteryPct: Number.isFinite(Number(batteryPct)) && batteryPct != null ? Math.max(0, Math.min(100, Math.round(Number(batteryPct)))) : null,
      metrics: cleanMetrics,
      metadata: {
        ...(manufacturer ? { manufacturer: String(manufacturer).slice(0, 100) } : {}),
        ...(firmware ? { firmware: String(firmware).slice(0, 80) } : {}),
        ...(capabilities && typeof capabilities === 'object' ? { capabilities } : {}),
      },
    });
    return {
      device: {
        id: watch.id,
        provider: watch.provider,
        model: watch.model,
        status: watch.status,
        batteryPct: watch.batteryPct,
        metrics: watch.metrics,
        lastSyncAt: watch.lastSyncAt,
        metadata: watch.metadata ?? {},
        kind: 'wearable',
      },
    };
  }

  async forgetWatch(memberId) {
    return { removed: await this.repo.forgetWatch(memberId) };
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
