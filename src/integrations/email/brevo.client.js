import net from 'node:net';
import tls from 'node:tls';
import { logger } from '../../logger.js';

/**
 * Mirrors gamespicnic-api BrevoUtil.
 *
 * Sends FitSure transactional emails through Brevo's REST API (when `apiKey`
 * is a REST v3 key) OR via Brevo STARTTLS SMTP relay (`xsmtpsib-...` / `smtpPass`).
 *
 * When no API/SMTP key is configured it degrades to "console" mode: it logs the
 * template + params (and any action URL) so flows are testable in dev without
 * a mailbox, exactly like the Java service logs on success.
 */
export class BrevoUtil {
  constructor({
    apiKey,
    senderEmail,
    senderName,
    baseUrl = 'https://api.brevo.com/v3',
    smtpHost = 'smtp-relay.brevo.com',
    smtpPort = 587,
    smtpUser = null,
    smtpPass = null,
  } = {}) {
    this.apiKey = apiKey ?? null;
    this.senderEmail = senderEmail ?? 'no-reply@fitsure.health';
    this.senderName = senderName ?? 'FitSure';
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.smtpHost = smtpHost ?? 'smtp-relay.brevo.com';
    this.smtpPort = Number(smtpPort || 587);
    this.smtpPass = smtpPass ?? (this.apiKey?.startsWith('xsmtpsib-') ? this.apiKey : null);
    this.smtpUser = smtpUser ?? this.senderEmail;
  }

  get isSmtpMode() {
    return Boolean(this.smtpPass && !this.apiKey?.startsWith('xkeysib-'));
  }

  get enabled() {
    return Boolean(this.apiKey || this.smtpPass);
  }

  async #sendViaSmtp(toEmail, template, params = {}) {
    const subjectMap = {
      VERIFY_EMAIL: 'Verify your FitSure email',
      RESET_PASSWORD: 'Your FitSure password reset code',
      PASSWORD_CHANGED: 'Your FitSure password was changed',
      WELCOME: 'Welcome to FitSure',
      SHARE_SUMMARY: `${params.PATIENT_NAME || 'A member'} shared a FitSure health summary with you`,
      EMERGENCY_ALERT: `FitSure Urgent Alert for ${params.PATIENT_NAME || 'Patient'}`,
      MISSED_DOSE_CAREGIVER: `FitSure Medication Check-in for ${params.PATIENT_NAME || 'Patient'}`,
    };
    const subject = subjectMap[template?.name] || `FitSure Notification (${template?.name || 'Update'})`;
    let bodyText;
    if (template?.name === 'VERIFY_EMAIL') {
      const codeMatch = String(params.VERIFY_EMAIL_URL || '').match(/[?&]token=([^&]+)/);
      const code = codeMatch ? decodeURIComponent(codeMatch[1]) : '';
      bodyText = [
        `Hello ${params.USERNAME || 'there'},`,
        '',
        `Use this verification code in FitSure to verify your email:`,
        code ? `Verification Code: ${code}` : null,
        '',
        params.VERIFY_EMAIL_URL ? `Or open this link: ${params.VERIFY_EMAIL_URL}` : null,
        '',
        `— FitSure`,
      ].filter((v) => v !== null).join('\r\n');
    } else if (template?.name === 'RESET_PASSWORD') {
      bodyText = [
        `Hello ${params.USERNAME || 'there'},`,
        '',
        `Your FitSure password reset code is: ${params.RESET_CODE || ''}`,
        '',
        `— FitSure`,
      ].join('\r\n');
    } else {
      const bodyLines = Object.entries(params)
        .filter(([, v]) => v != null && v !== '')
        .map(([k, v]) => `${k}: ${v}`);
      bodyText = bodyLines.join('\r\n') || 'Notification from FitSure.';
    }

    return new Promise((resolve, reject) => {
      const raw = net.connect(this.smtpPort, this.smtpHost);
      let sock = raw;
      let buf = '';
      let stage = 'greeting';
      let settled = false;
      const done = (err, res) => {
        if (settled) return;
        settled = true;
        sock.destroy();
        if (err) reject(err);
        else resolve(res);
      };
      const send = (line) => sock.write(`${line}\r\n`);
      const handleLine = (line) => {
        if (/^\d{3}-/.test(line)) return;
        if (stage === 'greeting' && line.startsWith('220')) {
          stage = 'ehlo1';
          send('EHLO fitsure.local');
        } else if (stage === 'ehlo1' && line.startsWith('250')) {
          stage = 'starttls';
          send('STARTTLS');
        } else if (stage === 'starttls' && line.startsWith('220')) {
          stage = 'ehlo2';
          raw.removeListener('data', onData);
          const tlsSock = tls.connect({ socket: raw, servername: this.smtpHost }, () => {
            sock = tlsSock;
            buf = '';
            tlsSock.on('data', onData);
            tlsSock.on('error', (err) => done(err));
            send('EHLO fitsure.local');
          });
        } else if (stage === 'ehlo2' && line.startsWith('250')) {
          stage = 'auth';
          const token = Buffer.from(`\0${this.smtpUser}\0${this.smtpPass}`).toString('base64');
          send(`AUTH PLAIN ${token}`);
        } else if (stage === 'auth') {
          if (!line.startsWith('235')) return done(new Error(`Brevo SMTP auth failed: ${line}`));
          stage = 'mail';
          send(`MAIL FROM:<${this.senderEmail}>`);
        } else if (stage === 'mail') {
          if (!line.startsWith('250')) return done(new Error(`SMTP MAIL FROM failed: ${line}`));
          stage = 'rcpt';
          send(`RCPT TO:<${toEmail}>`);
        } else if (stage === 'rcpt') {
          if (!line.startsWith('250')) return done(new Error(`SMTP RCPT TO failed: ${line}`));
          stage = 'data';
          send('DATA');
        } else if (stage === 'data') {
          if (!line.startsWith('354')) return done(new Error(`SMTP DATA failed: ${line}`));
          stage = 'body';
          const msg = [
            `From: "${this.senderName}" <${this.senderEmail}>`,
            `To: <${toEmail}>`,
            `Subject: ${subject}`,
            'MIME-Version: 1.0',
            'Content-Type: text/plain; charset=utf-8',
            '',
            bodyText,
            '.',
          ].join('\r\n');
          sock.write(`${msg}\r\n`);
        } else if (stage === 'body') {
          if (!line.startsWith('250')) return done(new Error(`SMTP send failed: ${line}`));
          stage = 'quit';
          send('QUIT');
          logger.info('[brevo:smtp] email sent', { to: toEmail, template: template?.name, reply: line });
          done(null, { delivered: true, messageId: line });
        }
      };
      const onData = (d) => {
        buf += d.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, idx).replace(/\r$/, '');
          buf = buf.slice(idx + 1);
          if (line) handleLine(line);
        }
      };
      raw.on('data', onData);
      raw.on('error', (err) => done(err));
      raw.setTimeout(8_000, () => done(new Error('Brevo SMTP timeout')));
    });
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
        : params.VERIFY_EMAIL_URL || params.RESET_CODE || params.SHARE_URL || null;
      logger.info('[brevo:dev] email not sent (no BREVO_API_KEY)', {
        to: toEmail, template: template?.name, link,
      });
      return { delivered: false, devLink: link };
    }

    if (this.isSmtpMode) {
      try {
        return await this.#sendViaSmtp(toEmail, template, params);
      } catch (err) {
        logger.error('[brevo:smtp] send error', { err: err.message, template: template?.name });
        throw err;
      }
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
