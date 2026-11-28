import { logger } from '../../logger.js';

export class NotificationSchedulerWorker {
  constructor({ notificationRepo, pushService, intervalMs = 30_000 }) {
    this.repo     = notificationRepo;
    this.push     = pushService;
    this.interval = intervalMs;
    this._timer   = null;
  }

  start() {
    this._timer = setInterval(() => this.#tick(), this.interval);
    logger.info(`[NotifScheduler] Started. Polling every ${this.interval}ms`);
    this.#tick();
    return this;
  }

  stop() {
    clearInterval(this._timer);
    logger.info('[NotifScheduler] Stopped.');
  }

  async #tick() {
    try {
      const due = await this.repo.pollDue(50);
      if (!due.length) return;

      logger.info(`[NotifScheduler] ${due.length} notifications due for delivery`);

      await Promise.allSettled(due.map(async (notif) => {
        try {
          await this.repo.markEnqueued(notif.id);
          await this.push.enqueue(notif.id);
        } catch (err) {
          logger.error(`[NotifScheduler] Failed to enqueue notifId=${notif.id}`, { err: err.message });
        }
      }));
    } catch (err) {
      logger.error('[NotifScheduler] Tick error', { err: err.message });
    }
  }
}
