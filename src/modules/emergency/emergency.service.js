import { ApplicationError } from '../../errors/application-error.js';
import { logger } from '../../logger.js';
import { resolveProtocols } from '../../domain/care-settings.js';
import { sentenceJoin } from '../../util/text.js';
import { firstName, localDate, relativeDayLabel } from '../../util/time.js';

const VITAL_METRICS = ['blood_pressure_systolic', 'blood_pressure_diastolic', 'blood_glucose'];
const WATCH_METRICS = ['resting_heart_rate', 'spo2'];

function ageInYears(dob, now, timeZone) {
  if (!dob) return null;
  const [y, m, d] = localDate(timeZone, new Date(dob)).split('-').map(Number);
  const [ny, nm, nd] = localDate(timeZone, now).split('-').map(Number);
  return ny - y - (nm < m || (nm === m && nd < d) ? 1 : 0);
}

const contactLabel = (contact) => (contact.role === 'caregiver' ? `${contact.name} (caregiver)` : contact.name);

export class EmergencyService {
  constructor({ emergencyRepo, settingsService, caregiverRepo, medicationRepo, recordsRepo, vitalsRepo, emailService, twilioVoice = null, notificationRepo = null, notificationService = null, now = () => new Date() }) {
    this.emergencyRepo = emergencyRepo;
    this.settings = settingsService;
    this.caregiverRepo = caregiverRepo;
    this.medicationRepo = medicationRepo;
    this.recordsRepo = recordsRepo;
    this.vitalsRepo = vitalsRepo;
    this.email = emailService;
    this.twilioVoice = twilioVoice;
    this.notificationRepo = notificationRepo;
    this.notificationService = notificationService;
    this.now = now;
  }

  /** Everything the SOS screen shows, in one call: protocols, medical ID, who can be alerted. */
  async getOverview(memberId) {
    const { member, settings, timeZone, conditions } = await this.settings.load(memberId);
    const now = this.now();
    const [contacts, medications, allergies] = await Promise.all([
      this.caregiverRepo.listContacts(memberId),
      this.medicationRepo.listMedications(memberId, now),
      this.recordsRepo.listActiveAllergies(memberId),
    ]);
    const doctor = contacts.find((c) => c.role === 'doctor') ?? null;
    const first = firstName(member.fullName);
    const age = ageInYears(member.dob, now, timeZone);
    const conditionNames = conditions.map((c) => c.name);

    return {
      call: {
        number: settings.emergencyNumber,
        label: 'Call emergency services',
        hint: 'for chest pain, fainting, trouble breathing',
      },
      protocols: resolveProtocols(settings, doctor?.name ?? null),
      medicalId: {
        patient: {
          name: member.fullName,
          firstName: first,
          age,
          ageLabel: age != null ? `${age} yrs` : null,
          bloodGroup: member.bloodGroup ?? null,
          summary: [first, sentenceJoin(conditionNames)].filter(Boolean).join(' · '),
        },
        conditions: conditionNames,
        medications: [...new Set(medications.map((m) => m.name))],
        allergies: allergies.map((a) => a.name),
        contacts: contacts
          .filter((c) => c.role !== 'other')
          .sort((a, b) => (a.role === b.role ? 0 : a.role === 'caregiver' ? -1 : 1))
          .map((c) => ({ id: c.id, name: c.name, role: c.role, label: contactLabel(c) })),
      },
      alertTargets: contacts
        .filter((c) => c.role === 'caregiver' || c.role === 'doctor')
        .map((c) => ({ id: c.id, name: c.name, role: c.role, phone: c.phone ?? null, canEmail: Boolean(c.email) })),
    };
  }

  async createAlert(memberId, input) {
    const { member, timeZone, conditions } = await this.settings.load(memberId);
    const now = this.now();
    const contacts = await this.caregiverRepo.listContacts(memberId);

    let targets;
    if (input.contactIds) {
      const chosen = new Map(contacts.map((c) => [c.id, c]));
      targets = input.contactIds.map((id) => {
        const contact = chosen.get(id);
        if (!contact) throw new ApplicationError('Contact not found', 404, 'not_found');
        return contact;
      });
    } else if (input.kind === 'caregiver_alert') {
      targets = contacts.filter((c) => c.role === 'caregiver');
    } else {
      targets = contacts.filter((c) => c.role === 'caregiver' || c.role === 'doctor');
    }

    const vitals = await this.#vitalsSnapshot(memberId, now, timeZone);
    // Persist first: the record must exist even if every email fails.
    const event = await this.emergencyRepo.createEvent(memberId, {
      kind: input.kind,
      symptom: input.symptom,
      location: input.location,
      vitals: vitals.data,
    });

    const medicalSummary = [
      conditions.map((c) => c.name).join(', ') || null,
      member.bloodGroup ? `Blood group ${member.bloodGroup}` : null,
    ].filter(Boolean).join('. ');
    const mapsUrl = input.location ? `https://www.google.com/maps?q=${input.location.lat},${input.location.lng}` : null;
    const symptomLabel = input.symptom ? input.symptom.replaceAll('_', ' ') : 'Emergency SOS';

    const notified = (await Promise.all(targets.map(async (contact) => {
      const deliveries = [];
      const emailBase = { contactId: contact.id, name: contact.name, role: contact.role, channel: 'email' };
      if (!contact.email) {
        deliveries.push({ ...emailBase, status: 'no_email' });
      } else {
        try {
          const result = await this.email.sendEmergencyAlert(contact.email, {
            recipientName: contact.name,
            patientName: member.fullName,
            symptom: symptomLabel,
            mapsUrl,
            vitalsSummary: vitals.summary,
            medicalSummary,
            occurredAt: relativeDayLabel(now, now, timeZone),
            idempotencyKey: `emergency:${event.id}:${contact.id}:${contact.email.toLowerCase()}`,
          });
          const status = result?.status === 'skipped_unverified'
            ? 'skipped_unverified'
            : result?.status === 'skipped_duplicate'
              ? 'skipped_duplicate'
              : result?.delivered
                ? 'sent'
                : 'not_configured';
          deliveries.push({ ...emailBase, status });
        } catch (err) {
          logger.error('[emergency] alert email failed', { err: err.message, eventId: event.id });
          deliveries.push({ ...emailBase, status: 'failed' });
        }
      }

      if (contact.phone) {
        const callBase = { contactId: contact.id, name: contact.name, role: contact.role, channel: 'call', phone: contact.phone };
        try {
          const callRes = this.twilioVoice
            ? await this.twilioVoice.placeEmergencyCall({
              to: contact.phone,
              recipientName: contact.name,
              patientName: member.fullName,
              reason: `${member.fullName} triggered an emergency alert (${symptomLabel})`,
              details: vitals.summary !== 'No recent readings' ? `Latest vitals: ${vitals.summary}.` : 'Immediate attention requested.',
            })
            : { called: false, status: 'not_configured', to: contact.phone };
          deliveries.push({
            ...callBase,
            status: callRes?.called ? 'called' : (callRes?.status || 'not_configured'),
            callSid: callRes?.callSid ?? null,
          });
        } catch (err) {
          logger.warn('[emergency] voice call failed', { err: err.message, contactId: contact.id });
          deliveries.push({ ...callBase, status: 'failed' });
        }
      }

      return deliveries;
    }))).flat();

    const callTargets = targets
      .filter((c) => c.phone)
      .map((c) => ({ contactId: c.id, name: c.name, role: c.role, phone: c.phone }));
    const autoDialPhone = callTargets.find((c) => c.role === 'caregiver')?.phone || callTargets[0]?.phone || null;
    const spokenMessage = `Emergency alert sent for ${member.fullName}: ${symptomLabel}. ${vitals.summary !== 'No recent readings' ? `Vitals: ${vitals.summary}. ` : ''}${callTargets.length ? `Notified and calling ${callTargets.map((c) => c.name).join(', ')}.` : 'No guardian phone number saved yet.'}`;

    const saved = await this.emergencyRepo.setNotified(event.id, notified);
    if (this.notificationRepo && this.caregiverRepo.listGuardianAccounts) {
      const accounts = await this.caregiverRepo.listGuardianAccounts(memberId).catch(() => []);
      for (const acc of accounts) {
        const n = await this.notificationRepo.createNotification({
          memberId: acc.guardianMemberId,
          category: 'emergency_protocol',
          priority: 'critical',
          title: `🚨 Emergency Alert from ${member.fullName}`,
          body: `${member.fullName} triggered ${symptomLabel}. ${vitals.summary}.`,
          actionLabel: autoDialPhone ? 'Call Patient / SOS' : 'View Emergency',
          sourceType: 'guardian_sos',
          sourceRefId: memberId,
          idempotencyKey: `guardian_sos_${event.id}_${acc.guardianMemberId}`,
          metadata: {
            type: 'guardian_sos',
            patientId: memberId,
            patientName: member.fullName,
            mapsUrl,
            eventId: event.id,
            spokenMessage,
            callTargets,
            autoDialPhone,
          },
        }).catch(() => null);
        if (n) this.notificationService?.enqueue?.(n.id).catch(() => {});
      }
    }
    logger.warn('[emergency] alert raised', { memberId, eventId: event.id, kind: input.kind, recipients: notified.length });

    return {
      event: {
        id: saved.id,
        kind: saved.kind,
        symptom: saved.symptom,
        location: saved.location,
        createdAt: saved.createdAt,
      },
      notified,
      callTargets,
      autoDialPhone,
      spokenMessage,
      reachedAnyone: notified.some((n) => n.status === 'sent' || n.status === 'called'),
      warning: targets.length === 0 ? 'no_contacts' : null,
    };
  }

  async listAlerts(memberId, { limit }) {
    const rows = await this.emergencyRepo.listEvents(memberId, limit);
    return {
      items: rows.map((row) => ({
        id: row.id, kind: row.kind, symptom: row.symptom, location: row.location,
        notified: row.notified, createdAt: row.createdAt,
      })),
    };
  }

  async #vitalsSnapshot(memberId, now, timeZone) {
    const [manual, watch] = await Promise.all([
      this.vitalsRepo.getLatest(memberId, VITAL_METRICS, { source: 'manual' }),
      this.vitalsRepo.getLatest(memberId, WATCH_METRICS, { source: 'watch' }),
    ]);
    const data = {};
    const parts = [];
    const sys = manual.get('blood_pressure_systolic');
    const dia = manual.get('blood_pressure_diastolic');
    if (sys && dia) {
      data.bloodPressure = { systolic: sys.value, diastolic: dia.value, recordedAt: sys.recordedAt };
      parts.push(`BP ${Math.round(sys.value)}/${Math.round(dia.value)} mmHg (${relativeDayLabel(sys.recordedAt, now, timeZone)})`);
    }
    const glucose = manual.get('blood_glucose');
    if (glucose) {
      data.glucose = { value: glucose.value, unit: 'mg/dL', recordedAt: glucose.recordedAt };
      parts.push(`glucose ${Math.round(glucose.value)} mg/dL (${relativeDayLabel(glucose.recordedAt, now, timeZone)})`);
    }
    const hr = watch.get('resting_heart_rate');
    if (hr) { data.restingHeartRate = hr.value; parts.push(`resting HR ${Math.round(hr.value)} bpm`); }
    const spo2 = watch.get('spo2');
    if (spo2) { data.spo2 = spo2.value; parts.push(`SpO2 ${Math.round(spo2.value)} %`); }
    return { data, summary: parts.length ? parts.join(', ') : 'No recent readings' };
  }
}
