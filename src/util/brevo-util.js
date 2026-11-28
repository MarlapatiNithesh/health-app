import { logger } from '../logger.js';

/**
 * Mirrors gamespicnic-api BrevoUtil.
 *
 * Sends FitSure transactional emails through Brevo's REST API using a remote
 * template ID + params map. No SMTP / SDK dependency — plain HTTPS via fetch.
 *
 * When no API key is configured it degrades to "console" mode: it logs the
 * template + params (and any action URL) so flows are testable in dev without
 * a mailbox, exactly like the Java service logs on success.
 */
export class BrevoUtil {
  constructor({ apiKey, senderEmail, senderName, baseUrl = 'https://api.brevo.com/v3' } = {}) {
    this.apiKey = apiKey ?? null;
    this.senderEmail = senderEmail ?? 'no-reply@fitsure.health';
    this.senderName = senderName ?? 'FitSure';
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  get enabled() {
    return Boolean(this.apiKey);
  }

  /**
   * @param {string} toEmail
   * @param {{ name: string, id: number }} template  from EmailTemplates
   * @param {Record<string, unknown>} params         Brevo template params
   */
  async sendEmail(toEmail, template, params = {}) {
    if (!toEmail) {
      logger.warn('[brevo] skipped send — no recipient', { template: template?.name });
      return { delivered: false, reason: 'no_recipient' };
    }

    if (!this.enabled) {
      // Dev fallback: surface the actionable link so flows can be completed.
      // These links are credentials, so never write them to logs in production.
      const link = process.env.NODE_ENV === 'production'
        ? null
        : params.VERIFY_EMAIL_URL || params.RESET_PASSWORD_URL || params.SHARE_URL || null;
      logger.info('[brevo:dev] email not sent (no BREVO_API_KEY)', {
        to: toEmail, template: template?.name, link,
      });
      return { delivered: false, devLink: link };
    }

    const payload = {
      sender: { email: this.senderEmail, name: this.senderName },
      to: [{ email: toEmail }],
      templateId: template.id,
      params,
    };

    try {
      const res = await fetch(`${this.baseUrl}/smtp/email`, {
        method: 'POST',
        headers: {
          'api-key': this.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        logger.error('[brevo] send failed', { status: res.status, template: template?.name, body });
        throw new Error(`Brevo HTTP ${res.status}`);
      }
      const data = await res.json().catch(() => ({}));
      logger.info('[brevo] email sent', { to: toEmail, template: template?.name, messageId: data.messageId });
      return { delivered: true, messageId: data.messageId };
    } catch (err) {
      logger.error('[brevo] send error', { err: err.message, template: template?.name });
      throw err;
    }
  }
}
