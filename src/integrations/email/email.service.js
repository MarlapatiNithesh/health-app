import { BrevoUtil } from './brevo.client.js';
import { EmailTemplates } from './email.templates.js';
import { BrevoParams } from './brevo.params.js';

/**
 * FitSure transactional email facade.
 *
 * Mirrors the gamespicnic-api approach: a thin service that builds the Brevo
 * template params and delegates delivery to BrevoUtil (remote template IDs).
 * The templates are authored in the Brevo dashboard, branded "FitSure".
 */
export class EmailService {
  constructor({
    brevo = null,
    apiKey = null,
    senderEmail = 'no-reply@fitsure.health',
    senderName = 'FitSure',
    baseUrl = 'https://api.brevo.com/v3',
    appUrl = 'http://localhost:4000',
    supportEmail = 'support@fitsure.health',
  } = {}) {
    this.brevo = brevo ?? new BrevoUtil({ apiKey, senderEmail, senderName, baseUrl });
    this.appUrl = appUrl.replace(/\/+$/, '');
    this.appName = senderName;
    this.supportEmail = supportEmail;
  }

  #base(username) {
    return {
      [BrevoParams.USERNAME]: username || 'there',
      [BrevoParams.APP_NAME]: this.appName,
      [BrevoParams.SUPPORT_EMAIL]: this.supportEmail,
    };
  }

  async sendVerificationEmail(to, token, name = null) {
    const link = `${this.appUrl}/verify-email?token=${encodeURIComponent(token)}`;
    return this.brevo.sendEmail(to, EmailTemplates.VERIFY_EMAIL, {
      ...this.#base(name),
      [BrevoParams.VERIFY_EMAIL_URL]: link,
    });
  }

  async sendPasswordResetEmail(to, code, name = null) {
    return this.brevo.sendEmail(to, EmailTemplates.RESET_PASSWORD, {
      ...this.#base(name),
      [BrevoParams.RESET_CODE]: code,
    });
  }

  async sendPasswordChangedEmail(to, name = null) {
    return this.brevo.sendEmail(to, EmailTemplates.PASSWORD_CHANGED, this.#base(name));
  }

  async sendSummaryShare(to, { recipientName, patientName, token, sharedItems, expiresInDays }) {
    return this.brevo.sendEmail(to, EmailTemplates.SHARE_SUMMARY, {
      ...this.#base(recipientName),
      [BrevoParams.RECIPIENT_NAME]: recipientName,
      [BrevoParams.PATIENT_NAME]: patientName,
      [BrevoParams.SHARE_URL]: `${this.appUrl}/shared/${token}`,
      [BrevoParams.SHARED_ITEMS]: sharedItems,
      [BrevoParams.EXPIRES_IN_DAYS]: expiresInDays,
    });
  }

  async sendRecordsSummary(to, { recipientName, patientName, url, period, expiresInDays = 1 }) {
    return this.brevo.sendEmail(to, EmailTemplates.SHARE_SUMMARY, {
      ...this.#base(recipientName),
      [BrevoParams.RECIPIENT_NAME]: recipientName,
      [BrevoParams.PATIENT_NAME]: patientName,
      [BrevoParams.SHARE_URL]: url,
      [BrevoParams.SHARED_ITEMS]: `Health records summary, ${period}`,
      [BrevoParams.EXPIRES_IN_DAYS]: expiresInDays,
    });
  }

  async sendEmergencyAlert(to, { recipientName, patientName, symptom, mapsUrl, vitalsSummary, medicalSummary, occurredAt }) {
    return this.brevo.sendEmail(to, EmailTemplates.EMERGENCY_ALERT, {
      ...this.#base(recipientName),
      [BrevoParams.RECIPIENT_NAME]: recipientName,
      [BrevoParams.PATIENT_NAME]: patientName,
      [BrevoParams.SYMPTOM]: symptom,
      [BrevoParams.MAPS_URL]: mapsUrl ?? '',
      [BrevoParams.VITALS_SUMMARY]: vitalsSummary,
      [BrevoParams.MEDICAL_SUMMARY]: medicalSummary,
      [BrevoParams.OCCURRED_AT]: occurredAt,
    });
  }

  async sendMissedDoseToCaregiver(to, { recipientName, patientName, medication, scheduledTime, minutesOverdue }) {
    return this.brevo.sendEmail(to, EmailTemplates.MISSED_DOSE_CAREGIVER, {
      ...this.#base(recipientName),
      [BrevoParams.RECIPIENT_NAME]: recipientName,
      [BrevoParams.PATIENT_NAME]: patientName,
      [BrevoParams.MEDICATION_NAME]: medication,
      [BrevoParams.SCHEDULED_TIME]: scheduledTime,
      [BrevoParams.MINUTES_OVERDUE]: minutesOverdue,
    });
  }

  async sendMissedMealToCaregiver(to, { recipientName, patientName, mealName, scheduledTime, minutesOverdue }) {
    return this.sendEmergencyAlert(to, {
      recipientName,
      patientName,
      symptom: `Missed Meal: ${mealName}`,
      mapsUrl: '',
      vitalsSummary: `${patientName} has not logged ${mealName} (scheduled at ${scheduledTime}, ${minutesOverdue} minutes overdue). Please check in with them.`,
      medicalSummary: `Scheduled meal time: ${scheduledTime} (${minutesOverdue} minutes ago)`,
      occurredAt: scheduledTime,
    });
  }
}
