import { ApplicationError } from '../errors/application-error.js';

export const DEFAULT_PREFS = Object.freeze({
  biometricLock: true,
  realTimeSync: true,
  glucoseAlerts: 'push_haptic',
  autoDispatch: true,
  medicationChimes: true,
  morningBriefing: { enabled: false, time: '07:30' },
  microNudges: true,
});

const fhirCoding = (system, code, display) => ({ coding: [{ system, code, display }], text: display });
const LOINC = 'http://loinc.org';

/** Settings & Security screen, preferences, and the FHIR R4 export. */
export class SettingsService {
  constructor({ identityRepo, alarmRepo, vitalsRepo, recordsRepo, careRepo, memberRepo, pool, appVersion = '1.0.0', now = () => new Date() }) {
    this.identity = identityRepo;
    this.alarms = alarmRepo;
    this.vitals = vitalsRepo;
    this.records = recordsRepo;
    this.careRepo = careRepo;
    this.members = memberRepo;
    this.pool = pool;
    this.appVersion = appVersion;
    this.now = now;
  }

  async get(memberId) {
    const [core, stored, devices, syncedAt, consent] = await Promise.all([
      this.identity.getPatientCore(memberId), this.identity.getIdentity(memberId),
      this.alarms.countConnectedDevices(memberId), this.vitals.getLastSyncAt(memberId),
      this.pool.query('SELECT health_consent_version AS v, terms_accepted_at AS t FROM members WHERE id = $1', [memberId]),
    ]);
    if (!core) throw new ApplicationError('User not found', 404, 'user_not_found');
    const prefs = { ...DEFAULT_PREFS, ...(stored?.preferences ?? {}) };
    return {
      account: { name: core.fullName, email: core.email, tier: core.tier, memberCode: `FIT-${memberId.slice(0, 8).toUpperCase()}` },
      sync: { connectedDevices: devices, lastSyncAt: syncedAt, realTime: prefs.realTimeSync },
      alerts: { glucoseAlerts: prefs.glucoseAlerts, autoDispatch: prefs.autoDispatch },
      security: {
        biometricLock: prefs.biometricLock,
        twoFactor: { available: false, enabled: false },
        passkey: { available: false, enabled: false },
      },
      notifications: { medicationChimes: prefs.medicationChimes, morningBriefing: prefs.morningBriefing, microNudges: prefs.microNudges },
      data: { exports: ['fhir'], termsAcceptedAt: consent.rows[0]?.t ?? null, consentVersion: consent.rows[0]?.v ?? null },
      app: { version: this.appVersion },
      preferences: prefs,
    };
  }

  async updatePrefs(memberId, patch) {
    const stored = (await this.identity.getIdentity(memberId))?.preferences ?? {};
    const next = { ...patch };
    if (patch.morningBriefing) next.morningBriefing = { ...DEFAULT_PREFS.morningBriefing, ...(stored.morningBriefing ?? {}), ...patch.morningBriefing };
    await this.identity.saveIdentity(memberId, { preferences: next });
    return this.get(memberId);
  }

  /** A FHIR R4 "collection" Bundle of everything the member has recorded: the export they are entitled to take with them. */
  async exportFhir(memberId) {
    const at = this.now();
    const [core, conditions, allergies, meds, labs, readings] = await Promise.all([
      this.identity.getPatientCore(memberId), this.records.listActiveConditions(memberId), this.records.listActiveAllergies(memberId),
      this.careRepo.listMedications(memberId, at),
      this.pool.query(
        `SELECT id, name, code, value_num, value_text, unit, start_at FROM clinical_records
          WHERE patient_id = $1 AND record_type = 'lab_result' AND deleted_at IS NULL ORDER BY start_at DESC LIMIT 500`, [memberId]),
      this.pool.query(
        `SELECT metric_type, value, unit, recorded_at FROM timeseries
          WHERE member_id = $1 AND metric_type IN ('blood_glucose','blood_pressure_systolic','blood_pressure_diastolic','heart_rate','weight','spo2')
            AND recorded_at > $2 ORDER BY recorded_at DESC LIMIT 1000`, [memberId, new Date(at.getTime() - 90 * 86_400_000)]),
    ]);
    if (!core) throw new ApplicationError('User not found', 404, 'user_not_found');
    const subject = { reference: `Patient/${memberId}` };
    const [given, ...rest] = (core.fullName ?? '').split(' ');
    const loincFor = { blood_glucose: ['2339-0', 'Glucose'], blood_pressure_systolic: ['8480-6', 'Systolic blood pressure'], blood_pressure_diastolic: ['8462-4', 'Diastolic blood pressure'], heart_rate: ['8867-4', 'Heart rate'], weight: ['29463-7', 'Body weight'], spo2: ['59408-5', 'Oxygen saturation'] };

    const entries = [
      { resourceType: 'Patient', id: memberId, name: [{ family: rest.join(' ') || undefined, given: [given] }], gender: core.gender === 'prefer_not_to_say' ? 'unknown' : core.gender ?? 'unknown', birthDate: core.dob ?? undefined, telecom: [{ system: 'email', value: core.email }] },
      ...conditions.map((c) => ({ resourceType: 'Condition', id: c.id, subject, code: { text: c.name }, clinicalStatus: fhirCoding('http://terminology.hl7.org/CodeSystem/condition-clinical', 'active', 'Active'), onsetDateTime: c.startAt })),
      ...allergies.map((a) => ({ resourceType: 'AllergyIntolerance', id: a.id, patient: subject, code: { text: a.name }, ...(a.severity && ['mild', 'moderate', 'severe'].includes(a.severity) ? { reaction: [{ manifestation: [{ text: a.name }], severity: a.severity }] } : {}) })),
      ...meds.map((m) => ({ resourceType: 'MedicationStatement', id: m.id, status: 'active', subject, medicationCodeableConcept: { text: m.name }, dosage: [{ text: [m.dose, m.frequency].filter(Boolean).join(' ') }], effectiveDateTime: m.startAt })),
      ...labs.rows.map((l) => ({
        resourceType: 'Observation', id: l.id, status: 'final', category: [fhirCoding('http://terminology.hl7.org/CodeSystem/observation-category', 'laboratory', 'Laboratory')],
        code: l.code ? fhirCoding(LOINC, l.code, l.name) : { text: l.name }, subject, effectiveDateTime: l.start_at,
        ...(l.value_num != null ? { valueQuantity: { value: l.value_num, unit: l.unit ?? undefined } } : { valueString: l.value_text ?? undefined }),
      })),
      ...readings.rows.map((r, i) => ({
        resourceType: 'Observation', id: `vital-${i}`, status: 'final', category: [fhirCoding('http://terminology.hl7.org/CodeSystem/observation-category', 'vital-signs', 'Vital Signs')],
        code: fhirCoding(LOINC, loincFor[r.metric_type][0], loincFor[r.metric_type][1]), subject, effectiveDateTime: r.recorded_at, valueQuantity: { value: r.value, unit: r.unit },
      })),
    ];
    return {
      resourceType: 'Bundle', type: 'collection', timestamp: at.toISOString(),
      total: entries.length, entry: entries.map((resource) => ({ fullUrl: `urn:uuid:${resource.id}`, resource })),
    };
  }
}
