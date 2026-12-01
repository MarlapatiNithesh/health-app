import { logger } from '../../logger.js';

export const ALERT_COOLDOWN_MS = 6 * 3_600_000;
const BATCH = 200;

/**
 * Background sweep: for every member with guardians, alerts them by email when a trigger is breached.
 * Missed medication is left to the dose-escalation worker so a guardian is not told twice.
 * Each member+trigger is claimed atomically, so two server instances never send the same alert.
 */
export class GuardianAlertService {
  constructor({ caregiverRepo, memberRepo, guardianService, emailService, notificationRepo = null, notificationService = null, now = () => new Date() }) {
    this.repo = caregiverRepo;
    this.members = memberRepo;
    this.guardians = guardianService;
    this.email = emailService;
    this.notificationRepo = notificationRepo;
    this.notificationService = notificationService;
    this.now = now;
  }

  async sweep() {
    const stats = { reminders: 0, caregiverAlerts: 0, failures: 0, members: 0 };
    let after = null;
    for (;;) {
      const ids = await this.repo.listMemberIdsWithGuardians(BATCH, after);
      if (ids.length === 0) break;
      for (const memberId of ids) {
        stats.members += 1;
        try {
          stats.caregiverAlerts += await this.#checkMember(memberId);
        } catch (err) {
          stats.failures += 1;
          logger.error('[GuardianAlerts] member check failed', { memberId, err: err.message });
        }
      }
      after = ids.at(-1);
      if (ids.length < BATCH) break;
    }
    return stats;
  }

  /** Check one member right now (a dose was just taken, or a caregiver was just added) so a caregiver hears at once, not at the next sweep. */
  async checkMember(memberId) {
    try { return await this.#checkMember(memberId); } catch (err) {
      logger.error('[GuardianAlerts] immediate check failed', { memberId, err: err.message });
      return 0;
    }
  }

  async #checkMember(memberId) {
    const status = await this.guardians.getStatus(memberId);
    const breaches = status.breached.filter((b) => b.key !== 'missed_medication' && b.key !== 'missed_meal');
    if (breaches.length === 0) return 0;

    const [guardians, member] = await Promise.all([this.repo.listGuardians(memberId), this.members.getMemberName(memberId)]);
    const patientName = member ?? 'A FitSure member';
    const reachable = guardians.filter((g) => g.email && g.alertChannels.includes('email'));
    if (reachable.length === 0) return 0; // nobody to tell yet: do not use up the cool-down
    let sent = 0;

    for (const breach of breaches) {
      const claim = await this.repo.claimGuardianAlert(memberId, breach.subject ? `${breach.key}:${breach.subject}` : breach.key, breach.detail, this.now(), ALERT_COOLDOWN_MS);
      if (!claim) continue;
      const outcomes = [];
      for (const guardian of reachable) {
        try {
          const result = await this.email.sendEmergencyAlert(guardian.email, {
            recipientName: guardian.name, patientName, symptom: `Safety alert: ${breach.title}`, mapsUrl: null,
            vitalsSummary: breach.detail, medicalSummary: '', occurredAt: 'Just now',
          });
          outcomes.push({ guardianId: guardian.id, channel: 'email', status: result?.delivered ? 'sent' : 'not_configured' });
        } catch (err) {
          outcomes.push({ guardianId: guardian.id, channel: 'email', status: 'failed' });
          logger.error('[GuardianAlerts] email failed', { memberId, err: err.message });
        }
      }
      if (outcomes.length > 0 && outcomes.every((o) => o.status === 'failed')) {
        await this.repo.releaseGuardianAlert(claim); // nothing got through: allow a retry on the next sweep
      } else {
        await this.repo.recordGuardianAlertRecipients(claim, outcomes);
        sent += outcomes.filter((o) => o.status === 'sent').length;
      }

      // Sync an in-app notification to any guardian who holds a FitSure account
      if (this.notificationRepo && this.repo.listGuardianAccounts) {
        try {
          const accounts = await this.repo.listGuardianAccounts(memberId);
          const day = this.now().toISOString().slice(0, 10);
          for (const acc of accounts) {
            const created = await this.notificationRepo.createNotification({
              memberId: acc.guardianMemberId,
              category: breach.key === 'low_medicine' ? 'medication_reminder' : 'safety_alert',
              priority: breach.key === 'biometric_vitals' ? 'critical' : 'high',
              title: breach.key === 'low_medicine'
                ? `💊 Refill Needed for ${patientName}`
                : `🛡️ ${patientName}: ${breach.plainTitle || breach.title}`,
              body: `${patientName}: ${breach.detail}`,
              actionLabel: breach.key === 'low_medicine' ? 'Order Refill' : 'View Alert',
              sourceType: 'guardian_alert',
              sourceRefId: memberId,
              idempotencyKey: `guardian_alert_${acc.guardianMemberId}_${memberId}_${breach.subject ? `${breach.key}:${breach.subject}` : breach.key}_${day}`,
              metadata: {
                type: breach.key === 'low_medicine' ? 'guardian_refill' : 'guardian_alert',
                patientId: memberId,
                patientName,
                triggerKey: breach.key,
              },
            });
            if (created) await this.notificationService?.enqueue?.(created.id).catch(() => {});
          }
        } catch (err) {
          logger.warn('[GuardianAlerts] in-app guardian sync failed', { memberId, err: err.message });
        }
      }
    }
    return sent;
  }
}
