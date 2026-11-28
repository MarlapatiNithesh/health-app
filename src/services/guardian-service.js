import { ApplicationError } from '../errors/application-error.js';
import { MAX_GUARDIANS } from '../repositories/alarm-repository.js';
import { ML_PER_GLASS } from '../constants/vitals.js';
import { withTransaction } from '../database/pool.js';
import { TRIGGER_KEYS } from '../validation/nutrition-schemas.js';
import { firstName, localDate, localTime } from '../util/time.js';

// What each automatic alert watches. `threshold` is the number the member can change.
export const TRIGGER_DEFINITIONS = Object.freeze({
  biometric_vitals: { title: 'Biometric Vitals', unit: 'mmHg systolic', threshold: 160, text: (t) => `Systolic BP above ${t}, or a very high or low glucose reading` },
  missed_medication: { title: 'Missed Medication', unit: 'minutes', threshold: 30, text: (t) => `Dose overdue by more than ${t} minutes` },
  dehydration: { title: 'Severe Dehydration', unit: 'glasses', threshold: 4, text: (t) => `Fewer than ${t} glasses logged by 17:00` },
  excess_sugar: { title: 'Excessive Sugar Intake', unit: 'g added sugar', threshold: 25, text: (t) => `More than ${t} g of sugar logged today` },
  inactivity: { title: 'Inactivity / Sedentary', unit: 'hours', threshold: 4, text: (t) => `No movement recorded for ${t} hours` },
});

const notFound = () => new ApplicationError('Guardian not found', 404, 'not_found');
const SOURCE_TAIL = ['heart_rate', 'blood_pressure_systolic', 'blood_pressure_diastolic', 'blood_glucose'];

export class GuardianService {
  constructor({ alarmRepo, careRepo, vitalsRepo, nutritionRepo, shareRepo, settingsService, now = () => new Date() }) {
    this.repo = alarmRepo;
    this.careRepo = careRepo;
    this.vitalsRepo = vitalsRepo;
    this.nutritionRepo = nutritionRepo;
    this.shareRepo = shareRepo;
    this.settings = settingsService;
    this.now = now;
  }

  async #triggers(memberId) {
    const stored = (await this.repo.getAlarmSettings(memberId))?.guardianTriggers ?? {};
    return TRIGGER_KEYS.map((key) => {
      const def = TRIGGER_DEFINITIONS[key];
      const threshold = stored[key]?.threshold ?? def.threshold;
      return { key, title: def.title, description: def.text(threshold), enabled: stored[key]?.enabled ?? true, threshold, unit: def.unit };
    });
  }

  async get(memberId) {
    const [guardians, triggers] = await Promise.all([this.repo.listGuardians(memberId), this.#triggers(memberId)]);
    return {
      guardians,
      slots: { used: guardians.length, max: MAX_GUARDIANS },
      armed: guardians.length > 0,
      triggers,
      activeTriggerCount: triggers.filter((t) => t.enabled).length,
    };
  }

  async enrol(memberId, body) {
    if (body.contactId) {
      const [contact] = await this.shareRepo.getContactsByIds(memberId, [body.contactId]);
      if (!contact) throw new ApplicationError('Contact not found', 404, 'not_found');
      if (!contact.email && !contact.phone) throw new ApplicationError('The contact needs a phone number or email to be a guardian', 422, 'invalid_input');
    }
    const result = await withTransaction(this.repo.pool, (client) => this.repo.enrolGuardian(memberId, body, client));
    if (result.full) throw new ApplicationError(`You can have up to ${MAX_GUARDIANS} guardians`, 409, 'guardian_limit');
    if (!result.guardian) throw new ApplicationError('Contact not found', 404, 'not_found');
    return { guardian: result.guardian };
  }

  async update(memberId, id, patch) {
    const guardian = await this.repo.updateGuardian(memberId, id, patch);
    if (!guardian) throw notFound();
    return { guardian };
  }

  async remove(memberId, id) {
    if (!(await this.repo.unenrolGuardian(memberId, id))) throw notFound();
    return { id, removed: true };
  }

  async listAlerts(memberId, limit = 20) {
    return { items: await this.repo.listGuardianAlerts(memberId, limit) };
  }

  async setTriggers(memberId, patch) {
    const stored = (await this.repo.getAlarmSettings(memberId))?.guardianTriggers ?? {};
    const next = { ...stored };
    for (const [key, value] of Object.entries(patch)) next[key] = { ...(stored[key] ?? {}), ...value };
    await this.repo.saveAlarmSettings(memberId, { guardianTriggers: next });
    return { triggers: await this.#triggers(memberId) };
  }

  /** Which enabled triggers are breached right now, from the member's own data. */
  async getStatus(memberId) {
    const { timeZone } = await this.settings.load(memberId);
    const at = this.now();
    const date = localDate(timeZone, at);
    await this.careRepo.ensureDoses(memberId, date, date, timeZone);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(at));
    const [triggers, latest, totals, meals, tasks, lastMove] = await Promise.all([
      this.#triggers(memberId),
      this.vitalsRepo.getLatest(memberId, SOURCE_TAIL, { source: 'any' }),
      this.vitalsRepo.getDayTotalsForMetrics(memberId, date, ['hydration']),
      this.nutritionRepo.listMealsForDate(memberId, date),
      this.careRepo.listTasksForDate(memberId, date),
      this.repo.pool.query(
        `SELECT max(recorded_at) AS at FROM timeseries WHERE member_id = $1 AND metric_type = 'steps' AND value > 0 AND recorded_at > $2`,
        [memberId, new Date(at.getTime() - 24 * 3_600_000)]),
    ]);
    const by = Object.fromEntries(triggers.map((t) => [t.key, t]));
    const breached = [];
    const flag = (key, detail) => by[key].enabled && breached.push({ key, title: by[key].title, detail });

    const sys = latest.get('blood_pressure_systolic'); const glucose = latest.get('blood_glucose');
    if (sys && sys.value >= by.biometric_vitals.threshold && at - new Date(sys.recordedAt) < 6 * 3_600_000) flag('biometric_vitals', `Blood pressure ${sys.value} systolic`);
    if (glucose?.unit === 'mg/dL' && (glucose.value < 55 || glucose.value >= 300) && at - new Date(glucose.recordedAt) < 6 * 3_600_000) flag('biometric_vitals', `Glucose ${glucose.value} mg/dL`);

    const overdue = tasks.filter((t) => t.kind === 'medication' && ['pending', 'upcoming'].includes(t.status) && t.dueAt
      && (at - new Date(t.dueAt)) / 60_000 > by.missed_medication.threshold);
    for (const task of overdue) flag('missed_medication', `${task.title} overdue by ${Math.round((at - new Date(task.dueAt)) / 60_000)} minutes`);

    const glasses = (totals.hydration ?? 0) / ML_PER_GLASS;
    if (hour >= 17 && glasses < by.dehydration.threshold) flag('dehydration', `${Math.round(glasses * 10) / 10} glasses logged`);

    const sugar = meals.reduce((sum, meal) => sum + meal.sugarG, 0);
    if (sugar > by.excess_sugar.threshold) flag('excess_sugar', `${Math.round(sugar)} g of sugar logged today`);

    const moved = lastMove.rows[0]?.at ? new Date(lastMove.rows[0].at) : null;
    if (moved && (at - moved) / 3_600_000 >= by.inactivity.threshold) flag('inactivity', `No movement since ${localTime(moved, timeZone)}`);

    return { checkedAt: at, breached, ok: breached.length === 0 };
  }

  /** The message a guardian would receive, written from the member's real data. */
  async preview(memberId) {
    const { timeZone, member } = await this.settings.load(memberId);
    const at = this.now();
    const date = localDate(timeZone, at);
    await this.careRepo.ensureDoses(memberId, date, date, timeZone);
    const [tasks, latest] = await Promise.all([
      this.careRepo.listTasksForDate(memberId, date),
      this.vitalsRepo.getLatest(memberId, SOURCE_TAIL, { source: 'any' }),
    ]);
    const dose = tasks.filter((t) => t.kind === 'medication' && t.dueAt && ['pending', 'upcoming'].includes(t.status) && new Date(t.dueAt) <= at)
      .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt))[0]
      ?? tasks.filter((t) => t.kind === 'medication' && t.dueAt).sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt))[0] ?? null;

    const vitals = [];
    const hr = latest.get('heart_rate'); const sys = latest.get('blood_pressure_systolic'); const dia = latest.get('blood_pressure_diastolic');
    if (hr) vitals.push(`HR ${Math.round(hr.value)} bpm`);
    if (sys && dia) vitals.push(`BP ${Math.round(sys.value)}/${Math.round(dia.value)}`);
    const name = firstName(member.fullName);
    const overdue = dose && at > new Date(dose.dueAt) ? Math.round((at - new Date(dose.dueAt)) / 60_000) : null;
    const headline = dose
      ? `${name}'s ${localTime(new Date(dose.dueAt), timeZone)} ${dose.title} ${overdue ? `is overdue by ${overdue}m` : 'is scheduled'}.`
      : `${name} has no medication scheduled today.`;
    return {
      simulation: true,
      title: 'FitSure SafeLink Alert',
      message: vitals.length ? `${headline} Vitals: ${vitals.join(', ')}.` : headline,
      actions: ['1-Tap Call', 'Acknowledge'],
    };
  }
}
