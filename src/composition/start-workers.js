import { DoseEscalationWorker } from '../modules/caregiver/dose-escalation.worker.js';
import { NotificationSchedulerWorker } from '../modules/notification/notification.worker.js';
import { backgroundQueue, shutdownWorkers } from '../workers/worker.js';

/** Starts the background timers and exposes the services they use on `app.locals` (tests drive them directly). */
export function startWorkers(app, c, config) {
  app.locals.guardianAlerts = c.guardianAlerts;
  app.locals.doseEscalation = c.doseEscalation;
  app.locals.dailyChrono = c.dailyChrono;
  app.locals.notificationService = c.notificationService;

  if (config.startDoseEscalation !== false) {
    // every few minutes: tell guardians about breached safety checks
    app.locals.guardianAlertWorker = new DoseEscalationWorker({ escalationService: c.guardianAlerts, intervalMs: 5 * 60_000 }).start();
    // systematic T-15m pre-reminders, meal schedules, sleep & fasting guards, and hydration pacing
    if (c.dailyChrono) {
      app.locals.dailyChronoWorker = new DoseEscalationWorker({ escalationService: c.dailyChrono, intervalMs: 60_000 }).start();
    }
    // missed-dose & missed-meal reminders + 1-hour CloseOne Guardian escalation
    app.locals.doseEscalationWorker = new DoseEscalationWorker({ escalationService: c.doseEscalation }).start();
  }
  if (config.startNotificationScheduler !== false) {
    app.locals.notificationSchedulerWorker = new NotificationSchedulerWorker({
      notificationRepo: c.notificationRepo,
      pushService: c.notificationService,
    }).start();
  }

  app.locals.drainBackground = () => backgroundQueue.drain();

  app.locals.stopWorkers = async () => {
    app.locals.guardianAlertWorker?.stop?.();
    app.locals.dailyChronoWorker?.stop?.();
    app.locals.doseEscalationWorker?.stop?.();
    app.locals.notificationSchedulerWorker?.stop?.();
    await shutdownWorkers();
  };
}
