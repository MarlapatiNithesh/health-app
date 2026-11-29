import { ApplicationError } from '../../errors/application-error.js';
import { addDays, localDate } from '../../util/time.js';

const round1 = (value) => (value == null ? null : Math.round(value * 10) / 10);
const ageOn = (dob, today) => {
  if (!dob) return null;
  const [y, m, d] = dob.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
};
const bmiOf = (kg, cm) => (kg && cm ? round1(kg / ((cm / 100) ** 2)) : null);
const memberCode = (id) => `FIT-${id.slice(0, 8).toUpperCase()}`;

/** Profile hub, identity details, history entries and the physician dossier. */
export class IdentityService {
  constructor({ identityRepo, recordsRepo, medicationRepo, caregiverRepo, deviceRepo, settingsService, now = () => new Date() }) {
    this.repo = identityRepo;
    this.records = recordsRepo;
    this.medicationRepo = medicationRepo;
    this.caregiverRepo = caregiverRepo;
    this.deviceRepo = deviceRepo;
    this.settings = settingsService;
    this.now = now;
  }

  async #base(memberId) {
    const { timeZone } = await this.settings.load(memberId);
    const at = this.now();
    return { timeZone, at, today: localDate(timeZone, at) };
  }

  async #hba1c(memberId) {
    const [latest, previous] = await this.records.getLabHistory(memberId, 'HbA1c', 2);
    if (!latest || latest.value_num == null) return null;
    return {
      value: latest.value_num, unit: latest.unit, at: latest.start_at,
      previous: previous?.value_num ?? null, previousAt: previous?.start_at ?? null,
    };
  }

  async #adherence(memberId, today, at, days) {
    const { taken, total } = await this.medicationRepo.getAdherence(memberId, addDays(today, -days), at);
    return total > 0 ? { percent: Math.round((taken / total) * 100), taken, total, days } : null;
  }

  async getHub(memberId) {
    const { today, at } = await this.#base(memberId);
    const [core, identity, allergies, contacts, devices, guardians, vitals, hba1c, adherence] = await Promise.all([
      this.repo.getPatientCore(memberId), this.repo.getIdentity(memberId), this.records.listActiveAllergies(memberId),
      this.caregiverRepo.listContacts(memberId), this.deviceRepo.countConnectedDevices(memberId), this.caregiverRepo.listGuardians(memberId),
      this.repo.getVitalAverages(memberId, addDays(today, -30), today), this.#hba1c(memberId), this.#adherence(memberId, today, at, 30),
    ]);
    if (!core) throw new ApplicationError('User not found', 404, 'user_not_found');
    const paperDoctors = await this.repo.listPaperDoctors(memberId);
    const saved = contacts.filter((c) => c.role === 'doctor').map((d) => ({ id: d.id, name: d.name, specialty: d.specialty }));
    const known = new Set(saved.map((d) => String(d.name).toLowerCase().replace(/^dr\.?\s+/, '')));
    const doctors = [...saved, ...paperDoctors.filter((d) => !known.has(d.name.toLowerCase())).map((d) => ({ id: `paper-${d.name}`, name: `Dr ${d.name}`, specialty: d.clinic ?? null }))];
    return {
      identity: {
        name: core.fullName, memberCode: memberCode(memberId), mrn: core.mrn ?? null, enrolledAt: core.enrolledAt,
        tier: core.tier, bloodGroup: core.bloodGroup, heightCm: core.heightCm, weightKg: core.weightKg,
        age: ageOn(core.dob, today), dob: core.dob, bmi: bmiOf(core.weightKg, core.heightCm),
      },
      telemetry30Day: {
        averageBloodPressure: vitals.bpReadings ? { systolic: Math.round(vitals.systolic), diastolic: Math.round(vitals.diastolic) } : null,
        hba1c, adherence,
      },
      cards: {
        allergyAlert: { count: allergies.length, items: allergies.map((a) => a.name), organDonor: identity?.organDonor ?? null },
        careTeam: { count: contacts.length, doctors },
        devices: { connected: devices },
        records: { available: true },
        insurance: identity?.insuranceProvider ? {
          provider: identity.insuranceProvider, plan: identity.insurancePlan, group: identity.insuranceGroup, copay: identity.copayAmount,
        } : null,
        guardian: guardians[0] ? { name: guardians[0].name, relationship: guardians[0].relationship } : null,
      },
      medicalId: {
        legalName: core.fullName, dob: core.dob, age: ageOn(core.dob, today), bloodGroup: core.bloodGroup,
        organDonor: identity?.organDonor ?? null, residence: identity?.residence ?? null,
        criticalAllergies: allergies.map((a) => ({ name: a.name, severity: a.severity })),
      },
    };
  }

  async getDisplayName(memberId) {
    return (await this.repo.getPatientCore(memberId))?.fullName ?? 'FitSure member';
  }

  async saveIdentity(memberId, body) {
    const identity = await this.repo.saveIdentity(memberId, body);
    return { identity };
  }

  async listHistory(memberId, kind) {
    return { items: await this.repo.listHistory(memberId, kind ?? null) };
  }

  async addHistory(memberId, body) {
    const { today } = await this.#base(memberId);
    if (body.occurredOn && body.occurredOn > today) throw new ApplicationError('The date cannot be in the future', 422, 'invalid_input');
    return { entry: await this.repo.addHistory(memberId, body) };
  }

  async removeHistory(memberId, id) {
    if (!(await this.repo.removeHistory(memberId, id))) throw new ApplicationError('Entry not found', 404, 'not_found');
    return { id, deleted: true };
  }

  /** The doctor's view. Findings come from rules over the member's own data, not from an AI model. */
  async getDossier(memberId, detail = 'clinical') {
    const { today, at } = await this.#base(memberId);
    const [core, identity, allergies, conditions, meds, contacts, history, vitals, hba1c, adherence] = await Promise.all([
      this.repo.getPatientCore(memberId), this.repo.getIdentity(memberId), this.records.listActiveAllergies(memberId),
      this.records.listActiveConditions(memberId), this.medicationRepo.listMedications(memberId, at), this.caregiverRepo.listContacts(memberId),
      this.repo.listHistory(memberId), this.repo.getVitalAverages(memberId, addDays(today, -30), today),
      this.#hba1c(memberId), this.#adherence(memberId, today, at, 90),
    ]);
    if (!core) throw new ApplicationError('User not found', 404, 'user_not_found');
    const doctor = contacts.find((c) => c.role === 'doctor') ?? null;
    const bp = vitals.bpReadings ? { systolic: Math.round(vitals.systolic), diastolic: Math.round(vitals.diastolic), readings: vitals.bpReadings } : null;

    const findings = [];
    const hasHtn = conditions.some((c) => /hypertens|high blood pressure/i.test(c.name));
    if (bp && hasHtn) {
      const controlled = bp.systolic < 130 && bp.diastolic < 80;
      findings.push({
        title: 'Blood pressure',
        text: `30-day mean ${bp.systolic}/${bp.diastolic} mmHg from ${bp.readings} readings: ${controlled ? 'at target (<130/80)' : 'above the 130/80 target'}.`,
      });
    }
    if (hba1c?.previous != null) {
      const diff = round1(hba1c.value - hba1c.previous);
      findings.push({ title: 'HbA1c', text: `${hba1c.value}${hba1c.unit ?? '%'}, ${diff === 0 ? 'unchanged' : `${diff < 0 ? 'down' : 'up'} ${Math.abs(diff)}`} from ${hba1c.previous}.` });
    } else if (hba1c) findings.push({ title: 'HbA1c', text: `${hba1c.value}${hba1c.unit ?? '%'} (one result on file).` });
    if (adherence) findings.push({ title: 'Medication adherence', text: `${adherence.percent}% of ${adherence.total} scheduled doses taken over ${adherence.days} days.` });

    const social = identity?.social ?? {};
    const byKind = (kind) => history.filter((h) => h.kind === kind);
    return {
      detail,
      patient: {
        name: core.fullName, memberCode: memberCode(memberId), mrn: core.mrn ?? null, age: ageOn(core.dob, today), sex: core.gender,
        bloodGroup: core.bloodGroup, bmi: bmiOf(core.weightKg, core.heightCm),
        primaryDoctor: doctor && { name: doctor.name, specialty: doctor.specialty },
      },
      allergies: allergies.map((a) => ({ name: a.name, severity: a.severity })),
      conditions: conditions.map((c) => ({ name: c.name, since: c.startAt, severity: c.severity })),
      medications: meds.map((m) => ({ name: m.name, dose: m.dose, frequency: m.frequency })),
      vitals30Day: { bloodPressure: bp, hba1c },
      adherence90Day: adherence,
      synthesis: { source: 'rules', note: 'Generated from the data above, not by an AI model.', findings },
      ...(detail === 'clinical' ? {
        history: {
          surgical: byKind('surgical'), family: byKind('family'), immunizations: byKind('immunization'),
          social: { tobacco: social.tobacco ?? null, alcoholUnitsPerWeek: social.alcoholUnitsPerWeek ?? null, occupation: social.occupation ?? null, sleepHoursAverage: social.sleepHoursAverage ?? null },
        },
      } : {}),
    };
  }
}
