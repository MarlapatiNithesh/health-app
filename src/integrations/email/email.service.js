import { BrevoUtil } from './brevo.client.js';
import { EmailTemplates } from './email.templates.js';
import { BrevoParams } from './brevo.params.js';
import { logger } from '../../logger.js';

/**
 * FitSure transactional email facade.
 *
 * Enforces verified-only recipient delivery and atomic idempotency deduplication
 * when backed by Postgres (`pool` + `requireVerifiedRecipient`), preventing duplicate
 * or unverified notification/alert emails.
 */
export class EmailService {
  constructor({
    brevo = null,
    pool = null,
    requireVerifiedRecipient = false,
    apiKey = null,
    senderEmail = 'no-reply@fitsure.health',
    senderName = 'FitSure',
    baseUrl = 'https://api.brevo.com/v3',
    smtpHost = 'smtp-relay.brevo.com',
    smtpPort = 587,
    smtpUser = null,
    smtpPass = null,
    appUrl = 'http://localhost:4000',
    supportEmail = 'support@fitsure.health',
  } = {}) {
    this.brevo = brevo ?? new BrevoUtil({ apiKey, senderEmail, senderName, baseUrl, smtpHost, smtpPort, smtpUser, smtpPass });
    this.pool = pool;
    this.requireVerifiedRecipient = Boolean(requireVerifiedRecipient);
    this.appUrl = appUrl.replace(/\/+$/, '');
    this.appName = senderName;
    this.supportEmail = supportEmail;
    this.#sentIdempotencyKeys = new Set();
  }

  #sentIdempotencyKeys;

  #base(username) {
    return {
      [BrevoParams.USERNAME]: username || 'there',
      [BrevoParams.APP_NAME]: this.appName,
      [BrevoParams.SUPPORT_EMAIL]: this.supportEmail,
    };
  }

  async isRecipientEmailVerified(to) {
    if (!to || typeof to !== 'string') return false;
    const normalized = to.trim().toLowerCase();
    if (!normalized) return false;
    if (!this.pool) return true;
    try {
      const { rows } = await this.pool.query(
        `SELECT (
           EXISTS (SELECT 1 FROM members WHERE lower(email) = $1 AND email_verified = TRUE)
           OR EXISTS (SELECT 1 FROM guardian_links WHERE lower(invite_email) = $1 AND email_verified = TRUE)
           OR EXISTS (SELECT 1 FROM care_contacts WHERE lower(email) = $1 AND email_verified = TRUE)
         ) AS verified`,
        [normalized],
      );
      return Boolean(rows[0]?.verified);
    } catch (err) {
      logger.warn('[email] failed verification check', { to: normalized, err: err.message });
      return false;
    }
  }

  async #deliver(to, template, params, { idempotencyKey = null, skipVerificationCheck = false } = {}) {
    const cleanTo = typeof to === 'string' ? to.trim().toLowerCase() : '';
    if (!cleanTo) return { delivered: false, status: 'no_recipient' };

    if (!skipVerificationCheck && this.pool && this.requireVerifiedRecipient) {
      const verified = await this.isRecipientEmailVerified(cleanTo);
      if (!verified) {
        logger.info('[email] skipped unverified recipient email', { to: cleanTo, template: template?.name });
        return { delivered: false, skipped: 'unverified_recipient', status: 'skipped_unverified' };
      }
    }

    let logRowId = null;
    if (idempotencyKey) {
      if (this.pool) {
        try {
          const { rows } = await this.pool.query(
            `INSERT INTO email_delivery_logs (idempotency_key, recipient_email, template, status)
             VALUES ($1, $2, $3, 'sending')
             ON CONFLICT (idempotency_key) DO NOTHING
             RETURNING id`,
            [String(idempotencyKey), cleanTo, template?.name ?? 'UNKNOWN'],
          );
          if (rows.length === 0) {
            logger.info('[email] skipped duplicate idempotencyKey', { idempotencyKey, to: cleanTo });
            return { delivered: false, skipped: 'duplicate', status: 'skipped_duplicate' };
          }
          logRowId = rows[0].id;
        } catch (err) {
          logger.warn('[email] delivery log check failed, continuing', { err: err.message });
        }
      } else {
        if (this.#sentIdempotencyKeys.has(idempotencyKey)) {
          return { delivered: false, skipped: 'duplicate', status: 'skipped_duplicate' };
        }
        this.#sentIdempotencyKeys.add(idempotencyKey);
      }
    }

    try {
      const result = await this.brevo.sendEmail(cleanTo, template, params);
      if (logRowId && this.pool) {
        const finalStatus = result?.delivered ? 'sent' : 'not_configured';
        await this.pool.query(
          `UPDATE email_delivery_logs SET status = $2, provider_message_id = $3, updated_at = NOW() WHERE id = $1`,
          [logRowId, finalStatus, result?.messageId ?? null],
        ).catch(() => {});
      }
      return result;
    } catch (err) {
      if (logRowId && this.pool) {
        // Release failed claim so transient SMTP/network issues don't permanently block retry,
        // while keeping delivered sends strictly deduplicated.
        await this.pool.query(`DELETE FROM email_delivery_logs WHERE id = $1`, [logRowId]).catch(() => {});
      } else if (idempotencyKey && !this.pool) {
        this.#sentIdempotencyKeys.delete(idempotencyKey);
      }
      throw err;
    }
  }

  async sendVerificationEmail(to, token, name = null) {
    const link = `${this.appUrl}/verify-email?token=${encodeURIComponent(token)}`;
    return this.#deliver(to, EmailTemplates.VERIFY_EMAIL, {
      ...this.#base(name),
      [BrevoParams.VERIFY_EMAIL_URL]: link,
    }, { skipVerificationCheck: true });
  }

  async sendPasswordResetEmail(to, code, name = null) {
    return this.#deliver(to, EmailTemplates.RESET_PASSWORD, {
      ...this.#base(name),
      [BrevoParams.RESET_CODE]: code,
    }, { skipVerificationCheck: true });
  }

  async sendPasswordChangedEmail(to, name = null) {
    return this.#deliver(to, EmailTemplates.PASSWORD_CHANGED, this.#base(name), { skipVerificationCheck: true });
  }

  async sendSummaryShare(to, { recipientName, patientName, token, sharedItems, expiresInDays, idempotencyKey = null }) {
    return this.#deliver(to, EmailTemplates.SHARE_SUMMARY, {
      ...this.#base(recipientName),
      [BrevoParams.RECIPIENT_NAME]: recipientName,
      [BrevoParams.PATIENT_NAME]: patientName,
      [BrevoParams.SHARE_URL]: `${this.appUrl}/shared/${token}`,
      [BrevoParams.SHARED_ITEMS]: sharedItems,
      [BrevoParams.EXPIRES_IN_DAYS]: expiresInDays,
    }, { idempotencyKey });
  }

  async sendRecordsSummary(to, { recipientName, patientName, url, period, expiresInDays = 1, idempotencyKey = null }) {
    return this.#deliver(to, EmailTemplates.SHARE_SUMMARY, {
      ...this.#base(recipientName),
      [BrevoParams.RECIPIENT_NAME]: recipientName,
      [BrevoParams.PATIENT_NAME]: patientName,
      [BrevoParams.SHARE_URL]: url,
      [BrevoParams.SHARED_ITEMS]: `Health records summary, ${period}`,
      [BrevoParams.EXPIRES_IN_DAYS]: expiresInDays,
    }, { idempotencyKey });
  }

  async sendEmergencyAlert(to, { recipientName, patientName, symptom, mapsUrl, vitalsSummary, medicalSummary, occurredAt, idempotencyKey = null }) {
    return this.#deliver(to, EmailTemplates.EMERGENCY_ALERT, {
      ...this.#base(recipientName),
      [BrevoParams.RECIPIENT_NAME]: recipientName,
      [BrevoParams.PATIENT_NAME]: patientName,
      [BrevoParams.SYMPTOM]: symptom,
      [BrevoParams.MAPS_URL]: mapsUrl ?? '',
      [BrevoParams.VITALS_SUMMARY]: vitalsSummary,
      [BrevoParams.MEDICAL_SUMMARY]: medicalSummary,
      [BrevoParams.OCCURRED_AT]: occurredAt,
    }, { idempotencyKey });
  }

  async sendMissedDoseToCaregiver(to, { recipientName, patientName, medication, scheduledTime, minutesOverdue, idempotencyKey = null }) {
    return this.#deliver(to, EmailTemplates.MISSED_DOSE_CAREGIVER, {
      ...this.#base(recipientName),
      [BrevoParams.RECIPIENT_NAME]: recipientName,
      [BrevoParams.PATIENT_NAME]: patientName,
      [BrevoParams.MEDICATION_NAME]: medication,
      [BrevoParams.SCHEDULED_TIME]: scheduledTime,
      [BrevoParams.MINUTES_OVERDUE]: minutesOverdue,
    }, { idempotencyKey });
  }

  async sendMissedMealToCaregiver(to, { recipientName, patientName, mealName, scheduledTime, minutesOverdue, idempotencyKey = null }) {
    return this.sendEmergencyAlert(to, {
      recipientName,
      patientName,
      symptom: `Missed Meal: ${mealName}`,
      mapsUrl: '',
      vitalsSummary: `${patientName} has not logged ${mealName} (scheduled at ${scheduledTime}, ${minutesOverdue} minutes overdue). Please check in with them.`,
      medicalSummary: `Scheduled meal time: ${scheduledTime} (${minutesOverdue} minutes ago)`,
      occurredAt: scheduledTime,
      idempotencyKey,
    });
  }
}
