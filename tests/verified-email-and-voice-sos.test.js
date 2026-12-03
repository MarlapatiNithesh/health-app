import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createTestEnv } from './helpers/harness.js';
import { EmailService } from '../src/integrations/email/email.service.js';
import { TwilioVoiceService } from '../src/integrations/voice/twilio-call.client.js';
import { AuthRepository } from '../src/modules/auth/auth.repository.js';
import { EmergencyService } from '../src/modules/emergency/emergency.service.js';

describe('Verified non-duplicate emails, automated guardian calls & real-time SSE', () => {
  let env;
  let patient;
  before(async () => {
    env = await createTestEnv({ clock: '10:00' });
    patient = await env.createUser({ name: 'Test Patient' });
  });
  after(async () => {
    await env.close();
  });

  it('skips unverified recipient emails, propagates member verification to guardian_links/care_contacts, and prevents duplicate sends', async () => {
    const sentCalls = [];
    const fakeBrevo = {
      async sendEmail(to, template, params) {
        sentCalls.push({ to, template: template?.name, params });
        return { delivered: true, messageId: `msg_${sentCalls.length}` };
      },
    };
    const emailSvc = new EmailService({
      brevo: fakeBrevo,
      pool: env.pool,
      requireVerifiedRecipient: true,
    });

    const guardianUser = await env.createUser({ name: 'Verified Guardian' });
    const gCreate = await env.api('POST', '/me/guardians', patient.token, {
      name: 'Guardian One',
      email: guardianUser.email,
      phone: '+919876543210',
      accessLevel: 'clinical',
      alertChannels: ['email', 'push'],
    });
    assert.equal(gCreate.status, 201);

    // Guardian is unverified initially -> alert email must be skipped
    const skipped = await emailSvc.sendEmergencyAlert(guardianUser.email, {
      recipientName: 'Guardian One',
      patientName: 'Test Patient',
      symptom: 'Emergency SOS',
      mapsUrl: '',
      vitalsSummary: 'BP 140/90',
      medicalSummary: '',
      occurredAt: 'Today',
      idempotencyKey: `sos_unverified_${Date.now()}`,
    });
    assert.equal(skipped.delivered, false);
    assert.equal(skipped.status, 'skipped_unverified');
    assert.equal(sentCalls.length, 0);

    // Mark member email verified via AuthRepository -> propagates to care_contacts / guardian_links
    const authRepo = new AuthRepository(env.pool);
    await authRepo.markEmailVerified(guardianUser.id);
    const { rows: ccRows } = await env.pool.query(
      'SELECT email_verified FROM care_contacts WHERE lower(email) = lower($1)',
      [guardianUser.email],
    );
    const { rows: glRows } = await env.pool.query(
      'SELECT email_verified FROM guardian_links WHERE lower(invite_email) = lower($1)',
      [guardianUser.email],
    );
    assert.equal(ccRows[0]?.email_verified, true);
    assert.equal(glRows[0]?.email_verified, true);

    // Verified recipient succeeds once, and duplicate idempotencyKey is skipped cleanly
    const dedupeKey = `sos_verified_${Date.now()}`;
    const first = await emailSvc.sendEmergencyAlert(guardianUser.email, {
      recipientName: 'Guardian One',
      patientName: 'Test Patient',
      symptom: 'Emergency SOS',
      mapsUrl: '',
      vitalsSummary: 'BP 140/90',
      medicalSummary: '',
      occurredAt: 'Today',
      idempotencyKey: dedupeKey,
    });
    assert.equal(first.delivered, true);
    assert.equal(sentCalls.length, 1);

    const dup = await emailSvc.sendEmergencyAlert(guardianUser.email, {
      recipientName: 'Guardian One',
      patientName: 'Test Patient',
      symptom: 'Emergency SOS',
      mapsUrl: '',
      vitalsSummary: 'BP 140/90',
      medicalSummary: '',
      occurredAt: 'Today',
      idempotencyKey: dedupeKey,
    });
    assert.equal(dup.delivered, false);
    assert.equal(dup.status, 'skipped_duplicate');
    assert.equal(sentCalls.length, 1);
  });

  it('places automated Twilio guardian call with spoken TwiML during EmergencyService SOS', async () => {
    const twilioRequests = [];
    const twilioVoice = new TwilioVoiceService({
      accountSid: 'ACtest123',
      authToken: 'authSecret',
      fromNumber: '+15550001111',
      fetchImpl: async (url, init) => {
        twilioRequests.push({ url, body: init.body });
        return new Response(JSON.stringify({ sid: 'CA_TEST_999' }), { status: 201 });
      },
    });

    const svc = new EmergencyService({
      emergencyRepo: {
        createEvent: async (_m, e) => ({ id: '00000000-0000-4000-8000-000000000123', ...e, createdAt: new Date() }),
        setNotified: async (id, notified) => ({ id, kind: 'sos', symptom: 'low_blood_sugar', location: null, notified, createdAt: new Date() }),
      },
      settingsService: { load: async () => ({ member: { fullName: 'Nithesh', bloodGroup: 'A+' }, timeZone: 'Asia/Kolkata', conditions: [] }) },
      caregiverRepo: { listContacts: async () => [{ id: 'c1', name: 'CloseOne', role: 'caregiver', email: null, phone: '+919876543210' }] },
      medicationRepo: { listMedications: async () => [] },
      recordsRepo: { listActiveAllergies: async () => [] },
      vitalsRepo: { getLatest: async () => new Map() },
      emailService: env.mail,
      twilioVoice,
    });

    const res = await svc.createAlert(patient.id, { kind: 'sos', symptom: 'low_blood_sugar' });
    assert.equal(res.reachedAnyone, true);
    assert.equal(res.autoDialPhone, '+919876543210');
    assert.match(res.spokenMessage, /CloseOne/);
    assert.equal(twilioRequests.length, 1);
    assert.match(twilioRequests[0].url, /\/Accounts\/ACtest123\/Calls\.json$/);
    assert.match(decodeURIComponent(twilioRequests[0].body), /<Say/);
  });

  it('streams live emergency notifications to guardian over GET /notifications/stream SSE in real time', async () => {
    const guardianAcc = await env.createUser({ name: 'Live Stream Guardian' });
    const gRes = await env.api('POST', '/me/guardians', patient.token, {
      name: 'Stream Guardian',
      email: guardianAcc.email,
      phone: '+919876500001',
      accessLevel: 'clinical',
      alertChannels: ['email', 'push'],
    });
    assert.equal(gRes.status, 201);

    const url = new URL(`${env.base}/notifications/stream`);
    const received = await new Promise((resolve, reject) => {
      const req = http.get({
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        headers: { Authorization: `Bearer ${guardianAcc.token}` },
      }, (res) => {
        let buf = '';
        res.on('data', async (chunk) => {
          buf += chunk.toString('utf8');
          if (buf.includes('event: connected') && !req._triggered) {
            req._triggered = true;
            await env.api('POST', '/me/emergency/alerts', patient.token, {
              kind: 'sos',
              symptom: 'chest_pain',
            });
          }
          if (buf.includes('event: notification') && buf.includes('Emergency Alert')) {
            req.destroy();
            resolve(buf);
          }
        });
        res.on('error', (err) => {
          if (err.code !== 'ECONNRESET') reject(err);
        });
      });
      req.on('error', reject);
      setTimeout(() => {
        req.destroy();
        reject(new Error('SSE stream timed out before receiving guardian notification'));
      }, 10_000);
    });

    assert.match(received, /Emergency Alert/);
  });
});
