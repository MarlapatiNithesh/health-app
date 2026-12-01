import { DoseEscalationWorker } from '../modules/caregiver/dose-escalation.worker.js';
import { NotificationSchedulerWorker } from '../modules/notification/notification.worker.js';
import { backgroundQueue, shutdownWorkers } from '../workers/worker.js';

/** Starts the background timers and exposes the services they use on `app.locals` (tests drive them directly). */
export function startWorkers(app, c, config) {
  app.locals.guardianAlerts = c.guardianAlerts;
  app.locals.doseEscalation = c.doseEscalation;
  app.locals.notificationService = c.notificationService;

  if (config.startDoseEscalation !== false) {
    // every few minutes: tell guardians about breached safety checks
    app.locals.guardianAlertWorker = new DoseEscalationWorker({ escalationService: c.guardianAlerts, intervalMs: 5 * 60_000 }).start();
    // "if a dose is missed": repeat the reminder, then alert the caregiver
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
    app.locals.doseEscalationWorker?.stop?.();
    app.locals.notificationSchedulerWorker?.stop?.();
    await shutdownWorkers();
  };
}
