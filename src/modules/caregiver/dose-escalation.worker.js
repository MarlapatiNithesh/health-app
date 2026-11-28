import { logger } from '../../logger.js';

export class DoseEscalationWorker {
  constructor({ escalationService, intervalMs = 60_000 }) {
    this.service = escalationService;
    this.intervalMs = intervalMs;
    this.timer = null;
    this.running = false;
  }

  start() {
    if (this.timer) return this;
    this.timer = setInterval(() => this.tick(), this.intervalMs);
    this.timer.unref?.();
    logger.info(`[DoseEscalation] started, every ${this.intervalMs / 1000}s`);
    return this;
  }

  // Skips a tick if the previous sweep is still running, so sweeps never overlap.
  async tick() {
    if (this.running) return null;
    this.running = true;
    try {
      const stats = await this.service.sweep();
      if (stats.reminders || stats.caregiverAlerts || stats.failures) logger.info('[DoseEscalation] sweep', stats);
      return stats;
    } catch (err) {
      logger.error('[DoseEscalation] sweep failed', { err: err.message });
      return null;
    } finally {
      this.running = false;
    }
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
