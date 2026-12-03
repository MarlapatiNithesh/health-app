import { logger } from '../../logger.js';
import { DEFAULT_MISSED_DOSE, DEFAULT_MISSED_MEAL } from '../../constants/vitals.js';
import { localTime } from '../../util/time.js';
import { normalizePhoneE164 } from '../../util/phone.js';

const MAX_AGE_MINUTES = 1440;
const BATCH = 500;

/**
 * Executes each member's missed-dose and missed-meal protocols:
 * - Medicine doses: 1st push at scheduled time (0m), then reminders every 30m (max 3 reminders).
 * - Guardian escalation fires at 60m overdue by default (configurable down to 30m for critical medicines).
 * - Missed meals: 60m overdue triggers guardian email + in-app push alerts.
 * - Marking taken/done immediately stops all pending reminders and closes the sequence.
 * Every action is idempotent (unique notification keys and atomic DB claims).
 */
export class DoseEscalationService {
  constructor({
    medicationRepo,
    taskRepo = null,
    caregiverRepo,
    notificationRepo,
    notificationService = null,
    emergencyRepo = null,
    emailService,
    twilioVoice = null,
    now = () => new Date(),
  }) {
    this.medicationRepo = medicationRepo;
    this.taskRepo = taskRepo;
    this.caregiverRepo = caregiverRepo;
    this.notificationRepo = notificationRepo;
    this.notificationService = notificationService;
    this.emergencyRepo = emergencyRepo;
    this.email = emailService;
    this.twilioVoice = twilioVoice;
    this.now = now;
  }

  async sweep() {
    const now = this.now();
    // Automatically complete expired fixed-duration prescriptions and stop future reminders
    if (typeof this.medicationRepo.completeExpiredMedications === 'function') {
      const completedMeds = await this.medicationRepo.completeExpiredMedications(now).catch(() => []);
      for (const med of completedMeds) {
        const label = [med.name, med.dose].filter(Boolean).join(' ');
        const created = await this.notificationRepo?.createNotification?.({
          memberId: med.patientId,
          category: 'medication_reminder',
          priority: 'normal',
          title: `Prescription completed: ${label}`,
          body: `Your prescribed medicine course for ${label} is complete. Reminders have stopped automatically.`,
          sourceType: 'clinical_record',
          sourceRefId: med.id,
          idempotencyKey: `course:${med.id}:completed`,
          metadata: { phase: 'course_completed', medicationId: med.id, medicationName: label },
        }).catch(() => null);
        if (created) await this.notificationService?.enqueue?.(created.id).catch(() => { });
      }
    }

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
    const intervalMins = Math.max(15, Number(protocol.repeatEveryMinutes) || 30);
    const maxFollowups = Math.min(3, Math.max(1, Number(protocol.maxReminders) || 3));
    const isCritical = Boolean(dose.metadata?.isCritical || dose.missedDose?.criticalMed);
    const defaultCutoff = isCritical ? (DEFAULT_MISSED_DOSE.criticalNotifyAfterMinutes ?? 30) : DEFAULT_MISSED_DOSE.notifyCaregiverAfterMinutes;
    const sosCutoff = Math.max(30, Number(protocol.notifyCaregiverAfterMinutes) || defaultCutoff);
    const stopAt = Math.min(sosCutoff, Number(protocol.repeatForMinutes) || sosCutoff);
    if (minutesOverdue < 0 || minutesOverdue >= stopAt) return false;

    const slot = Math.floor(minutesOverdue / intervalMins);
    if (slot > maxFollowups) return false;

    if (typeof this.notificationRepo?.getPreferenceForCategory === 'function') {
      const pref = await this.notificationRepo.getPreferenceForCategory(dose.memberId, 'medication_reminder').catch(() => null);
      if (pref && pref.is_enabled === false) return false;
    }

    const scheduledTime = localTime(dose.dueAt, dose.timezone || 'UTC');
    const medSubtitle = dose.subtitle ? ` (${dose.subtitle})` : '';
    const title = slot === 0
      ?`💊 Time to take your medicine: ${dose.title}.`
      : `💊 Gentle follow-up (${slot}/${maxFollowups}): ${dose.title}`;
    const body = slot === 0
      ?`Scheduled at ${scheduledTime}${medSubtitle}. Mark as Taken, Remind Me Later, or Skip.`
      : `Gentle follow-up reminder: take ${dose.title} (scheduled ${scheduledTime}, ${minutesOverdue}m overdue). Mark as Taken, Remind Me Later, or Skip.`;

    const created = await this.notificationRepo.createNotification({
      memberId: dose.memberId,
      category: 'medication_reminder',
      priority: 'high',
      title,
      body,
      sourceType: 'care_task',
      sourceRefId: dose.id,
      actionLabel: 'Mark as Taken',
      idempotencyKey: `dose:${dose.id}:remind:${slot}`,
      metadata: {
        taskKind: 'medication',
        doseId: dose.id,
        medication: dose.title,
        scheduledTime,
        reminderNumber: slot,
        maxReminders: maxFollowups,
        minutesOverdue,
        actions: ['Mark as Taken', 'Remind Me Later', 'Skip'],
      },
    });
    if (created) {
      await this.notificationService?.enqueue?.(created.id).catch(() => { });
    }
    return Boolean(created);
  }

  /**
   * Sends at most 2 concise meal reminders to the patient:
   * - Reminder 1 at +60 minutes (1 hour past scheduled meal time)
   * - Reminder 2 at +120 minutes (2 hours past scheduled meal time)
   * Never mentions guardian alerts in patient-facing copy.
   */
  async #remindMeal(meal, minutesOverdue) {
    if (minutesOverdue < 60 || minutesOverdue >= 240) return false;
    const slot = minutesOverdue >= 120 ? 2 : 1;

    const created = await this.notificationRepo.createNotification({
      memberId: meal.memberId,
      category: 'nutrition_reminder',
      priority: 'normal',
      title: `Reminder: ${meal.title}`,
      body: slot === 1
        ? `It's been 1 hour since ${meal.title}. Tap to log your meal when ready.`
        : `Second reminder: ${meal.title} is still unlogged (2 hours past schedule).`,
      sourceType: 'care_task',
      sourceRefId: meal.id,
      actionLabel: 'Mark Meal Done',
      idempotencyKey: `meal:${meal.id}:remind:${slot}`,
      metadata: { taskKind: 'meal', mealType: meal.metadata?.mealType, minutesOverdue, reminderNumber: slot },
    });
    if (created) {
      await this.notificationService?.enqueue?.(created.id).catch(() => {});
    }
    return Boolean(created);
  }

  async #resolveEmailRecipients(memberId, preferredContactId = null) {
    const [guardians, contacts] = await Promise.all([
      this.caregiverRepo.listGuardians(memberId),
      this.caregiverRepo.listContacts(memberId),
    ]);

    const byEmail = new Map();

    // All enrolled CloseOne Guardians who accept email or phone alerts
    for (const g of guardians) {
      if (g.email || g.phone) {
        const key = (g.email || g.phone).toLowerCase();
        byEmail.set(key, g);
      }
    }

    // Also include explicit caregiverContactId or legacy caregiver contact if not already included
    const explicit = contacts.find((c) => c.id === preferredContactId && (c.email || c.phone))
      ?? contacts.find((c) => c.role === 'caregiver' && (c.email || c.phone));
    if (explicit) {
      const key = (explicit.email || explicit.phone).toLowerCase();
      if (!byEmail.has(key)) byEmail.set(key, explicit);
    }

    return [...byEmail.values()];
  }

  async #alertGuardiansForDose(dose, protocol, minutesOverdue, now) {
    if (protocol.notifyCaregiverAfterMinutes == null && protocol.criticalNotifyAfterMinutes == null) return false;
    const isCritical = Boolean(dose.metadata?.isCritical || dose.missedDose?.criticalMed);
    const defaultCutoff = isCritical ? (DEFAULT_MISSED_DOSE.criticalNotifyAfterMinutes ?? 30) : DEFAULT_MISSED_DOSE.notifyCaregiverAfterMinutes;
    const rawThreshold = isCritical
      ? (dose.metadata?.notifyAfterMinutes ?? protocol.criticalNotifyAfterMinutes ?? 30)
      : (dose.metadata?.notifyAfterMinutes ?? protocol.notifyCaregiverAfterMinutes ?? defaultCutoff);
    const thresholdMins = Math.max(30, Number(rawThreshold) || defaultCutoff);
    if (minutesOverdue < thresholdMins) return false;
    if (!(await this.medicationRepo.claimCaregiverAlert(dose.id, now))) return false;

    const [recipients, accounts] = await Promise.all([
      this.#resolveEmailRecipients(dose.memberId, protocol.caregiverContactId),
      this.caregiverRepo.listGuardianAccounts
        ? this.caregiverRepo.listGuardianAccounts(dose.memberId).catch(() => [])
        : Promise.resolve([]),
    ]);
    if (recipients.length === 0 && accounts.length === 0) {
      logger.warn('[escalation] no guardian/caregiver to SOS-alert', { memberId: dose.memberId, doseId: dose.id });
      await this.medicationRepo.releaseCaregiverAlert(dose.id);
      return false;
    }

    const scheduledTime = localTime(dose.dueAt, dose.timezone || 'UTC');
    const outcomes = [];
    let anySuccess = false;
    let lastErr = null;

    for (const recipient of recipients) {
      if (recipient.email) {
        try {
          const emailRes = await this.email.sendMissedDoseToCaregiver(recipient.email, {
            recipientName: recipient.name,
            patientName: dose.fullName,
            medication: dose.title,
            scheduledTime,
            minutesOverdue,
            idempotencyKey: `missed_dose:${dose.id}:${recipient.email.toLowerCase()}`,
          });
          const status = emailRes?.status === 'skipped_unverified'
            ? 'skipped_unverified'
            : emailRes?.status === 'skipped_duplicate'
              ? 'skipped_duplicate'
              : 'sent';
          if (status === 'sent') anySuccess = true;
          outcomes.push({ guardianId: recipient.id, channel: 'email', status });
        } catch (err) {
          lastErr = err;
          outcomes.push({ guardianId: recipient.id, channel: 'email', status: 'failed' });
        }
      }
      if (recipient.phone && this.twilioVoice) {
        try {
          const callRes = await this.twilioVoice.placeEmergencyCall({
            to: recipient.phone,
            recipientName: recipient.name,
            patientName: dose.fullName,
            reason: `${dose.fullName} missed their ${scheduledTime} dose of ${dose.title} (${minutesOverdue} minutes overdue)`,
            details: 'The dose was not marked taken in FitSure.',
          });
          if (callRes?.called) anySuccess = true;
          outcomes.push({
            guardianId: recipient.id,
            channel: 'call',
            phone: recipient.phone,
            status: callRes?.called ? 'called' : (callRes?.status || 'not_configured'),
            callSid: callRes?.callSid ?? null,
          });
        } catch (err) {
          outcomes.push({ guardianId: recipient.id, channel: 'call', phone: recipient.phone, status: 'failed' });
        }
      }
    }

    const callTargets = recipients
      .filter((r) => r.phone)
      .map((r) => ({ name: r.name, phone: normalizePhoneE164(r.phone) || r.phone }));

    if (this.notificationRepo && accounts.length > 0) {
      const spokenMessage = `Alert for ${dose.fullName}. ${dose.title} scheduled at ${scheduledTime} was NOT taken and is now ${minutesOverdue} minutes overdue.`;
      for (const acc of accounts) {
        const gNotif = await this.notificationRepo.createNotification({
          memberId: acc.guardianMemberId,
          category: 'emergency_protocol',
          priority: 'critical',
          title: `⚠️ ${dose.fullName} has not taken ${dose.title}`,
          body: `${dose.fullName} missed their ${scheduledTime} dose of ${dose.title} (${minutesOverdue}m overdue). Call ${dose.fullName}, or tap SOS for Ambulance / Doctor.`,
          actionLabel: 'Call / SOS',
          deepLink: 'medibot://guardian/sos',
          sourceType: 'guardian_sos_missed_dose',
          sourceRefId: dose.id,
          idempotencyKey: `guardian_sos_${dose.id}_${acc.guardianMemberId}`,
          metadata: {
            type: 'guardian_sos_missed_dose',
            patientId: dose.memberId,
            patientName: dose.fullName,
            doseId: dose.id,
            medication: dose.title,
            scheduledTime,
            minutesOverdue,
            status: 'missed_dose_sos',
            spokenMessage,
            callTargets,
          },
        }).catch(() => null);
        if (gNotif) {
          anySuccess = true;
          outcomes.push({ guardianId: acc.guardianMemberId, channel: 'push', status: 'sent' });
          await this.notificationService?.enqueue?.(gNotif.id).catch(() => { });
        }
      }
    }

    if (!anySuccess) {
      await this.medicationRepo.releaseCaregiverAlert(dose.id);
      if (lastErr) throw lastErr;
      return false;
    }

    // Record SOS escalation notification for patient & emergency log (idempotent per dose)
    if (this.notificationRepo) {
      const pNotif = await this.notificationRepo.createNotification({
        memberId: dose.memberId,
        category: 'emergency_protocol',
        priority: 'critical',
        title: `🚨 SOS Alert Sent for Missed ${dose.title}`,
        body: `Your ${scheduledTime} dose of ${dose.title} was not marked taken within ${thresholdMins} minutes. Emergency alert sent to your guardian.`,
        actionLabel: 'Mark as taken',
        sourceType: 'care_task',
        sourceRefId: dose.id,
        idempotencyKey: `dose:${dose.id}:patient_sos`,
        metadata: {
          type: 'dose_sos_escalation',
          doseId: dose.id,
          medication: dose.title,
          scheduledTime,
          minutesOverdue,
          status: 'missed_dose_sos',
        },
      }).catch(() => null);
      if (pNotif) await this.notificationService?.enqueue?.(pNotif.id).catch(() => { });
    }
    if (this.emergencyRepo?.createEvent) {
      const ev = await this.emergencyRepo.createEvent(dose.memberId, {
        kind: 'caregiver_alert',
        symptom: 'missed_medication',
        vitals: {
          doseId: dose.id,
          medication: dose.title,
          scheduledTime,
          minutesOverdue,
          status: 'missed_dose_sos',
        },
      }).catch(() => null);
      if (ev && this.emergencyRepo.setNotified) {
        await this.emergencyRepo.setNotified(ev.id, outcomes).catch(() => { });
      }
    }

    await this.#logGuardianHistory(dose.memberId, 'missed_medication', `SOS: ${dose.title} scheduled ${scheduledTime} missed (${minutesOverdue}m overdue)`, outcomes, now);
    return true;
  }

  async #alertGuardiansForMeal(meal, minutesOverdue, now) {
    const triggerCfg = meal.guardianTriggers?.missed_meal;
    if (triggerCfg?.enabled === false) return false;
    const afterMinutes = triggerCfg?.threshold ?? DEFAULT_MISSED_MEAL.notifyGuardianAfterMinutes;
    if (afterMinutes == null || minutesOverdue < afterMinutes) return false;

    if (!(await this.medicationRepo.claimCaregiverAlert(meal.id, now))) return false;

    const [recipients, accounts] = await Promise.all([
      this.#resolveEmailRecipients(meal.memberId),
      this.caregiverRepo.listGuardianAccounts
        ? this.caregiverRepo.listGuardianAccounts(meal.memberId).catch(() => [])
        : Promise.resolve([]),
    ]);
    if (recipients.length === 0 && accounts.length === 0) {
      logger.warn('[escalation] no guardian/caregiver to alert for missed meal', { memberId: meal.memberId, mealTaskId: meal.id });
      await this.medicationRepo.releaseCaregiverAlert(meal.id);
      return false;
    }

    const scheduledTime = localTime(meal.dueAt, meal.timezone || 'UTC');
    const outcomes = [];
    let anySuccess = false;
    let lastErr = null;

    for (const recipient of recipients) {
      try {
        const emailRes = await this.email.sendMissedMealToCaregiver(recipient.email, {
          recipientName: recipient.name,
          patientName: meal.fullName,
          mealName: meal.title,
          scheduledTime,
          minutesOverdue,
          idempotencyKey: `missed_meal:${meal.id}:${recipient.email.toLowerCase()}`,
        });
        const status = emailRes?.status === 'skipped_unverified'
          ? 'skipped_unverified'
          : emailRes?.status === 'skipped_duplicate'
            ? 'skipped_duplicate'
            : 'sent';
        if (status === 'sent') anySuccess = true;
        outcomes.push({ guardianId: recipient.id, channel: 'email', status });
      } catch (err) {
        lastErr = err;
        outcomes.push({ guardianId: recipient.id, channel: 'email', status: 'failed' });
      }
    }

    if (this.notificationRepo && accounts.length > 0) {
      for (const acc of accounts) {
        const gNotif = await this.notificationRepo.createNotification({
          memberId: acc.guardianMemberId,
          category: 'nutrition_reminder',
          priority: 'high',
          title: `🍽️ ${meal.fullName} has not taken ${meal.title}`,
          body: `${meal.fullName} missed ${meal.title} (${scheduledTime} · ${minutesOverdue}m overdue). Tap to check today's summary or call.`,
          actionLabel: 'Check on Patient',
          deepLink: 'medibot://guardian/dashboard',
          sourceType: 'guardian_missed_meal',
          sourceRefId: meal.id,
          idempotencyKey: `guardian_missed_meal_${meal.id}_${acc.guardianMemberId}`,
          metadata: {
            type: 'guardian_missed_meal',
            patientId: meal.memberId,
            patientName: meal.fullName,
            mealTaskId: meal.id,
            mealName: meal.title,
            scheduledTime,
            minutesOverdue,
          },
        }).catch(() => null);
        if (gNotif) {
          anySuccess = true;
          outcomes.push({ guardianId: acc.guardianMemberId, channel: 'push', status: 'sent' });
          await this.notificationService?.enqueue?.(gNotif.id).catch(() => {});
        }
      }
    }

    if (!anySuccess) {
      await this.medicationRepo.releaseCaregiverAlert(meal.id);
      if (lastErr) throw lastErr;
      return false;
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
