import { logger } from '../../logger.js';
import { DEFAULT_MISSED_DOSE, DEFAULT_MISSED_MEAL } from '../../constants/vitals.js';
import { localTime } from '../../util/time.js';

const MAX_AGE_MINUTES = 360;
const BATCH = 500;

/**
 * Executes each member's missed-dose and missed-meal protocols:
 * - Patient reminders repeat every N minutes while pending & not snoozed.
 * - After 60 minutes (default 1 hour) past scheduled time, alerts CloseOne Guardians
 *   by email even if the patient tapped Snooze / Not Taken.
 * Every action is idempotent (unique notification keys and atomic DB claims).
 */
export class DoseEscalationService {
  constructor({ medicationRepo, taskRepo = null, caregiverRepo, notificationRepo, emailService, now = () => new Date() }) {
    this.medicationRepo = medicationRepo;
    this.taskRepo = taskRepo;
    this.caregiverRepo = caregiverRepo;
    this.notificationRepo = notificationRepo;
    this.email = emailService;
    this.now = now;
  }

  async sweep() {
    const now = this.now();
    const doses = await this.medicationRepo.listOverdueDoses(now, { maxAgeMinutes: MAX_AGE_MINUTES, limit: BATCH });
    const meals = this.taskRepo
      ? await this.taskRepo.listOverdueMealTasks(now, { maxAgeMinutes: MAX_AGE_MINUTES, limit: BATCH })
      : [];

    const stats = { scanned: doses.length + meals.length, reminders: 0, caregiverAlerts: 0, failures: 0 };

    // 1. Overdue Medication Doses
    for (const dose of doses) {
      try {
        const snoozedUntil = dose.metadata?.snoozedUntil ? new Date(dose.metadata.snoozedUntil) : null;
        const isSnoozed = Boolean(snoozedUntil && snoozedUntil > now);

        const protocol = { ...DEFAULT_MISSED_DOSE, ...(dose.missedDose ?? {}) };
        const minutesOverdue = Math.floor((now.getTime() - new Date(dose.dueAt).getTime()) / 60_000);

        if (!isSnoozed && (await this.#remindDose(dose, protocol, minutesOverdue))) {
          stats.reminders += 1;
        }
        // 1-hour guardian cutoff fires regardless of snooze state if still untaken
        if (await this.#alertGuardiansForDose(dose, protocol, minutesOverdue, now)) {
          stats.caregiverAlerts += 1;
        }
      } catch (err) {
        stats.failures += 1;
        logger.error('[escalation] dose failed', { err: err.message, doseId: dose.id });
      }
    }

    // 2. Overdue Scheduled Meals
    for (const meal of meals) {
      try {
        if (meal.alreadyLogged) {
          await this.taskRepo.completeMealTask(meal.memberId, meal.id, now);
          continue;
        }

        const snoozedUntil = meal.metadata?.snoozedUntil ? new Date(meal.metadata.snoozedUntil) : null;
        const isSnoozed = Boolean(snoozedUntil && snoozedUntil > now);
        const minutesOverdue = Math.floor((now.getTime() - new Date(meal.dueAt).getTime()) / 60_000);

        if (!isSnoozed && (await this.#remindMeal(meal, minutesOverdue))) {
          stats.reminders += 1;
        }
        if (await this.#alertGuardiansForMeal(meal, minutesOverdue, now)) {
          stats.caregiverAlerts += 1;
        }
      } catch (err) {
        stats.failures += 1;
        logger.error('[escalation] meal failed', { err: err.message, mealTaskId: meal.id });
      }
    }

    return stats;
  }

  async #remindDose(dose, protocol, minutesOverdue) {
    if (minutesOverdue >= protocol.repeatForMinutes) return false;
    const slot = Math.floor(minutesOverdue / protocol.repeatEveryMinutes);
    const lastSlot = Math.floor((protocol.repeatForMinutes - 1) / protocol.repeatEveryMinutes);
    if (slot > lastSlot) return false;

    const created = await this.notificationRepo.createNotification({
      memberId: dose.memberId,
      category: 'medication_reminder',
      priority: 'high',
      title: `Time for ${dose.title}`,
      body: slot === 0
        ? (dose.subtitle ?? 'Your dose is due.')
        : `Still not taken · ${minutesOverdue} minutes overdue`,
      sourceType: 'care_task',
      sourceRefId: dose.id,
      actionLabel: 'Mark as taken',
      idempotencyKey: `dose:${dose.id}:remind:${slot}`,
      metadata: { taskKind: 'medication', minutesOverdue },
    });
    return Boolean(created);
  }

  async #remindMeal(meal, minutesOverdue) {
    const slot = Math.floor(minutesOverdue / 20);
    if (slot > 2) return false; // T+0, T+20m, T+40m

    const created = await this.notificationRepo.createNotification({
      memberId: meal.memberId,
      category: 'nutrition_reminder',
      priority: 'high',
      title: `Time for ${meal.title}`,
      body: slot === 0
        ? (meal.subtitle ?? 'Remember to eat on time and log your meal.')
        : `Meal still pending · ${minutesOverdue} minutes past scheduled time`,
      sourceType: 'care_task',
      sourceRefId: meal.id,
      actionLabel: 'Mark Meal Done',
      idempotencyKey: `meal:${meal.id}:remind:${slot}`,
      metadata: { taskKind: 'meal', mealType: meal.metadata?.mealType, minutesOverdue },
    });
    return Boolean(created);
  }

  async #resolveEmailRecipients(memberId, preferredContactId = null) {
    const [guardians, contacts] = await Promise.all([
      this.caregiverRepo.listGuardians(memberId),
      this.caregiverRepo.listContacts(memberId),
    ]);

    const byEmail = new Map();

    // All enrolled CloseOne Guardians who accept email alerts
    for (const g of guardians) {
      if (g.email && (!g.alertChannels || g.alertChannels.includes('email'))) {
        byEmail.set(g.email.toLowerCase(), g);
      }
    }

    // Also include explicit caregiverContactId or legacy caregiver contact if not already included
    const explicit = contacts.find((c) => c.id === preferredContactId && c.email)
      ?? contacts.find((c) => c.role === 'caregiver' && c.email);
    if (explicit && !byEmail.has(explicit.email.toLowerCase())) {
      byEmail.set(explicit.email.toLowerCase(), explicit);
    }

    return [...byEmail.values()];
  }

  async #alertGuardiansForDose(dose, protocol, minutesOverdue, now) {
    if (protocol.notifyCaregiverAfterMinutes == null || minutesOverdue < protocol.notifyCaregiverAfterMinutes) return false;
    if (!(await this.medicationRepo.claimCaregiverAlert(dose.id, now))) return false;

    const recipients = await this.#resolveEmailRecipients(dose.memberId, protocol.caregiverContactId);
    if (recipients.length === 0) {
      logger.warn('[escalation] no guardian/caregiver with an email to alert', { memberId: dose.memberId, doseId: dose.id });
      return false;
    }

    const scheduledTime = localTime(dose.dueAt, dose.timezone || 'UTC');
    const outcomes = [];
    let anySuccess = false;
    let lastErr = null;

    for (const recipient of recipients) {
      try {
        await this.email.sendMissedDoseToCaregiver(recipient.email, {
          recipientName: recipient.name,
          patientName: dose.fullName,
          medication: dose.title,
          scheduledTime,
          minutesOverdue,
        });
        anySuccess = true;
        outcomes.push({ guardianId: recipient.id, channel: 'email', status: 'sent' });
      } catch (err) {
        lastErr = err;
        outcomes.push({ guardianId: recipient.id, channel: 'email', status: 'failed' });
      }
    }

    if (anySuccess && this.notificationRepo && this.caregiverRepo.listGuardianAccounts) {
      const accounts = await this.caregiverRepo.listGuardianAccounts(dose.memberId).catch(() => []);
      for (const acc of accounts) {
        await this.notificationRepo.createNotification({
          memberId: acc.guardianMemberId,
          category: 'medication_reminder',
          priority: 'high',
          title: `⏰ Missed Dose Alert: ${dose.fullName}`,
          body: `${dose.fullName} missed their ${scheduledTime} dose of ${dose.title} (${minutesOverdue}m overdue).`,
          actionLabel: 'Check In',
          sourceType: 'guardian_missed_dose',
          sourceRefId: dose.memberId,
          idempotencyKey: `guardian_missed_${dose.id}_${acc.guardianMemberId}`,
          metadata: { type: 'guardian_missed_dose', patientId: dose.memberId, patientName: dose.fullName, doseId: dose.id, medication: dose.title },
        }).catch(() => {});
      }
    }

    if (!anySuccess) {
      await this.medicationRepo.releaseCaregiverAlert(dose.id);
      throw lastErr || new Error('Failed to send missed-dose guardian alert');
    }

    await this.#logGuardianHistory(dose.memberId, 'missed_medication', `${dose.title} missed (${minutesOverdue}m overdue)`, outcomes, now);
    return true;
  }

  async #alertGuardiansForMeal(meal, minutesOverdue, now) {
    const triggerCfg = meal.guardianTriggers?.missed_meal;
    if (triggerCfg?.enabled === false) return false;
    const afterMinutes = triggerCfg?.threshold ?? DEFAULT_MISSED_MEAL.notifyGuardianAfterMinutes;
    if (afterMinutes == null || minutesOverdue < afterMinutes) return false;

    if (!(await this.medicationRepo.claimCaregiverAlert(meal.id, now))) return false;

    const recipients = await this.#resolveEmailRecipients(meal.memberId);
    if (recipients.length === 0) {
      logger.warn('[escalation] no guardian/caregiver with email for missed meal', { memberId: meal.memberId, mealTaskId: meal.id });
      return false;
    }

    const scheduledTime = localTime(meal.dueAt, meal.timezone || 'UTC');
    const outcomes = [];
    let anySuccess = false;
    let lastErr = null;

    for (const recipient of recipients) {
      try {
        await this.email.sendMissedMealToCaregiver(recipient.email, {
          recipientName: recipient.name,
          patientName: meal.fullName,
          mealName: meal.title,
          scheduledTime,
          minutesOverdue,
        });
        anySuccess = true;
        outcomes.push({ guardianId: recipient.id, channel: 'email', status: 'sent' });
      } catch (err) {
        lastErr = err;
        outcomes.push({ guardianId: recipient.id, channel: 'email', status: 'failed' });
      }
    }

    if (!anySuccess) {
      await this.medicationRepo.releaseCaregiverAlert(meal.id);
      throw lastErr || new Error('Failed to send missed-meal guardian alert');
    }

    await this.#logGuardianHistory(meal.memberId, 'missed_meal', `${meal.title} not logged (${minutesOverdue}m past ${scheduledTime})`, outcomes, now);
    return true;
  }

  async #logGuardianHistory(memberId, triggerKey, detail, recipients, now) {
    try {
      await this.caregiverRepo.pool.query(
        `INSERT INTO guardian_alert_log (member_id, trigger_key, detail, recipients, sent_at)
         VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz)`,
        [memberId, triggerKey, detail, JSON.stringify(recipients), now],
      );
    } catch {
      // non-fatal history log
    }
  }
}
