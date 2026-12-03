import { logger } from '../../logger.js';
import { normalizePhoneE164 } from '../../util/phone.js';

function escapeXml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Automated outbound emergency voice calling via Twilio Programmable Voice API.
 * Places an automated spoken call to a guardian or care contact when a patient
 * triggers Emergency SOS or misses a critical dose past the escalation window.
 */
export class TwilioVoiceService {
  constructor({
    accountSid = process.env.TWILIO_ACCOUNT_SID ?? null,
    authToken = process.env.TWILIO_AUTH_TOKEN ?? null,
    fromNumber = process.env.TWILIO_FROM_NUMBER ?? process.env.TWILIO_CALLER_ID ?? null,
    enabled = process.env.TWILIO_VOICE_ENABLED !== 'false',
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.accountSid = accountSid || null;
    this.authToken = authToken || null;
    this.fromNumber = fromNumber ? normalizePhoneE164(fromNumber) || fromNumber : null;
    this.enabled = Boolean(enabled);
    this.fetch = fetchImpl;
  }

  get configured() {
    return Boolean(this.enabled && this.accountSid && this.authToken && this.fromNumber);
  }

  buildSpokenAlert({ recipientName, patientName, reason, details = '' }) {
    const greeting = recipientName ? `Hello ${recipientName}.` : 'Hello.';
    const safePatient = patientName || 'your family member';
    const body = details
      ? `${reason}. ${details}`
      : reason || `An urgent emergency alert was triggered for ${safePatient}.`;
    return `${greeting} This is an urgent FitSure health alert for ${safePatient}. ${body} Please check on ${safePatient} immediately or open the FitSure app.`;
  }

  async placeEmergencyCall({ to, recipientName = null, patientName = null, reason = '', details = '', twimlMessage = null }) {
    const cleanTo = normalizePhoneE164(to);
    if (!cleanTo) {
      return { called: false, status: 'no_phone', to: to ?? null };
    }
    const spoken = twimlMessage || this.buildSpokenAlert({ recipientName, patientName, reason, details });
    if (!this.enabled || !this.accountSid || !this.authToken) {
      return { called: false, status: 'not_configured', to: cleanTo, twimlMessage: spoken };
    }
    if (!this.fromNumber) {
      logger.info('[twilio:voice] call queued for device dialer (TWILIO_FROM_NUMBER unset)', { to: cleanTo });
      return { called: false, status: 'needs_from_number', to: cleanTo, twimlMessage: spoken };
    }

    const safeSpeech = escapeXml(spoken);
    const twiml = `<Response><Say voice="Polly.Aditi" language="en-IN">${safeSpeech}</Say><Pause length="1"/><Say voice="Polly.Aditi" language="en-IN">${safeSpeech}</Say></Response>`;
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.accountSid)}/Calls.json`;
    const body = new URLSearchParams({
      To: cleanTo,
      From: this.fromNumber,
      Twiml: twiml,
    });
    const auth = Buffer.from(`${this.accountSid}:${this.authToken}`).toString('base64');

    try {
      const res = await this.fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(8000),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        logger.warn('[twilio:voice] call request failed', { to: cleanTo, status: res.status, message: json.message });
        return {
          called: false,
          status: 'failed',
          to: cleanTo,
          error: json.message || `HTTP ${res.status}`,
          twimlMessage: spoken,
        };
      }
      logger.info('[twilio:voice] emergency call placed', { to: cleanTo, sid: json.sid });
      return {
        called: true,
        status: 'called',
        to: cleanTo,
        callSid: json.sid ?? null,
        twimlMessage: spoken,
      };
    } catch (err) {
      logger.warn('[twilio:voice] call error', { to: cleanTo, err: err.message });
      return {
        called: false,
        status: 'failed',
        to: cleanTo,
        error: err.message,
        twimlMessage: spoken,
      };
    }
  }
}
