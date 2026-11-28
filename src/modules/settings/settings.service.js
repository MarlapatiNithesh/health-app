import { ApplicationError } from '../../errors/application-error.js';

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
  constructor({ identityRepo, deviceRepo, vitalsRepo, recordsRepo, medicationRepo, memberRepo, appVersion = '1.0.0', now = () => new Date() }) {
    this.identity = identityRepo;
    this.deviceRepo = deviceRepo;
    this.vitals = vitalsRepo;
    this.records = recordsRepo;
    this.medicationRepo = medicationRepo;
    this.members = memberRepo;
    this.appVersion = appVersion;
    this.now = now;
  }

  async get(memberId) {
    const [core, stored, devices, syncedAt, consent] = await Promise.all([
      this.identity.getPatientCore(memberId), this.identity.getIdentity(memberId),
      this.deviceRepo.countConnectedDevices(memberId), this.vitals.getLastSyncAt(memberId),
      this.identity.getConsentInfo(memberId),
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
      data: { exports: ['fhir'], termsAcceptedAt: consent?.t ?? null, consentVersion: consent?.v ?? null },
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
      this.medicationRepo.listMedications(memberId, at),
      this.records.listLabResultsForExport(memberId),
      this.vitals.listFhirReadings(memberId, new Date(at.getTime() - 90 * 86_400_000)),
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
      ...labs.map((l) => ({
        resourceType: 'Observation', id: l.id, status: 'final', category: [fhirCoding('http://terminology.hl7.org/CodeSystem/observation-category', 'laboratory', 'Laboratory')],
        code: l.code ? fhirCoding(LOINC, l.code, l.name) : { text: l.name }, subject, effectiveDateTime: l.start_at,
        ...(l.value_num != null ? { valueQuantity: { value: l.value_num, unit: l.unit ?? undefined } } : { valueString: l.value_text ?? undefined }),
      })),
      ...readings.map((r, i) => ({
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
