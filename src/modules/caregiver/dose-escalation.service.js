import { logger } from '../../logger.js';
import { DEFAULT_MISSED_DOSE } from '../../constants/vitals.js';
import { localTime } from '../../util/time.js';

const MAX_AGE_MINUTES = 360;
const BATCH = 500;

/**
 * Executes each member's "if a dose is missed" protocol: repeat reminders every
 * N minutes for a while, then tell the caregiver. Every action is idempotent
 * (unique notification keys and an atomic claim), so overlapping sweeps or
 * several app instances never double-send.
 */
export class DoseEscalationService {
  constructor({ medicationRepo, caregiverRepo, notificationRepo, emailService, now = () => new Date() }) {
    this.medicationRepo = medicationRepo;
    this.caregiverRepo = caregiverRepo;
    this.notificationRepo = notificationRepo;
    this.email = emailService;
    this.now = now;
  }

  async sweep() {
    const now = this.now();
    const doses = await this.medicationRepo.listOverdueDoses(now, { maxAgeMinutes: MAX_AGE_MINUTES, limit: BATCH });
    const stats = { scanned: doses.length, reminders: 0, caregiverAlerts: 0, failures: 0 };

    for (const dose of doses) {
      try {
        const snoozedUntil = dose.metadata?.snoozedUntil ? new Date(dose.metadata.snoozedUntil) : null;
        if (snoozedUntil && snoozedUntil > now) continue;

        const protocol = { ...DEFAULT_MISSED_DOSE, ...(dose.missedDose ?? {}) };
        const minutesOverdue = Math.floor((now.getTime() - new Date(dose.dueAt).getTime()) / 60_000);

        if (await this.#remind(dose, protocol, minutesOverdue)) stats.reminders += 1;
        if (await this.#alertCaregiver(dose, protocol, minutesOverdue, now)) stats.caregiverAlerts += 1;
      } catch (err) {
        stats.failures += 1;
        logger.error('[escalation] dose failed', { err: err.message, doseId: dose.id });
      }
    }
    return stats;
  }

  // Only the current slot is sent, so a worker that was down does not replay a backlog.
  async #remind(dose, protocol, minutesOverdue) {
    const slot = Math.floor(minutesOverdue / protocol.repeatEveryMinutes);
    const lastSlot = Math.floor(protocol.repeatForMinutes / protocol.repeatEveryMinutes);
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
    });
    return Boolean(created);
  }

  async #alertCaregiver(dose, protocol, minutesOverdue, now) {
    if (protocol.notifyCaregiverAfterMinutes == null || minutesOverdue < protocol.notifyCaregiverAfterMinutes) return false;
    if (!(await this.medicationRepo.claimCaregiverAlert(dose.id, now))) return false;

    const contacts = await this.caregiverRepo.listContacts(dose.memberId);
    const caregiver = contacts.find((c) => c.id === protocol.caregiverContactId && c.email)
      ?? contacts.find((c) => c.role === 'caregiver' && c.email);
    if (!caregiver) {
      logger.warn('[escalation] no caregiver with an email to alert', { memberId: dose.memberId, doseId: dose.id });
      return false;
    }

    try {
      await this.email.sendMissedDoseToCaregiver(caregiver.email, {
        recipientName: caregiver.name,
        patientName: dose.fullName,
        medication: dose.title,
        scheduledTime: localTime(dose.dueAt, dose.timezone || 'UTC'),
        minutesOverdue,
      });
      if (this.notificationRepo && this.caregiverRepo.listGuardianAccounts) {
        const accounts = await this.caregiverRepo.listGuardianAccounts(dose.memberId).catch(() => []);
        const when = localTime(dose.dueAt, dose.timezone || 'UTC');
        for (const acc of accounts) {
          await this.notificationRepo.createNotification({
            memberId: acc.guardianMemberId,
            category: 'medication_reminder',
            priority: 'high',
            title: `⏰ Missed Dose Alert: ${dose.fullName}`,
            body: `${dose.fullName} missed their ${when} dose of ${dose.title} (${minutesOverdue}m overdue).`,
            actionLabel: 'Check In',
            sourceType: 'guardian_missed_dose',
            sourceRefId: dose.memberId,
            idempotencyKey: `guardian_missed_${dose.id}_${acc.guardianMemberId}`,
            metadata: { type: 'guardian_missed_dose', patientId: dose.memberId, patientName: dose.fullName, doseId: dose.id, medication: dose.title },
          }).catch(() => {});
        }
      }
      return true;
    } catch (err) {
      // Release the claim so the next sweep retries instead of silently dropping the alert.
      await this.medicationRepo.releaseCaregiverAlert(dose.id);
      throw err;
    }
  }
}
