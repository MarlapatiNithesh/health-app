import { ApplicationError } from '../../errors/application-error.js';
import { DEFAULT_MISSED_MEAL, DEFAULT_SLEEP_SCHEDULE, ML_PER_GLASS } from '../../constants/vitals.js';
import { medicationDto } from '../../domain/medication.js';
import { localDate } from '../../util/time.js';

// Starting points shown until the member changes them. Flagged `isDefault` so the app can say so.
export const DEFAULT_MEAL_WINDOWS = Object.freeze({
  breakfast: { start: '08:00', end: '09:30', reminderMinutesBefore: 15 },
  lunch: { start: '12:30', end: '14:00', reminderMinutesBefore: 15 },
  dinner: { start: '19:30', end: '21:00', reminderMinutesBefore: 15 },
});
export const DEFAULT_FASTING_START = '21:30';
export const DEFAULT_HYDRATION = Object.freeze({ enabled: true, everyMinutes: 90, from: '09:00', to: '19:00' });
export const DEFAULT_GLUCOSE_ALARM = Object.freeze({ enabled: true, highAbove: 160, lowBelow: 55, overrideSilent: true });

const toMinutes = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const minutesNow = (at, timeZone) => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
  return toMinutes(parts);
};
const invalid = (field, message) => new ApplicationError('Validation failed', 422, 'validation_error', [{ field, message }]);

export class AlarmService {
  constructor({ alarmRepo, caregiverRepo, medicationRepo, vitalsRepo, nutritionRepo, settingsService, now = () => new Date() }) {
    this.repo = alarmRepo;
    this.caregiverRepo = caregiverRepo;
    this.medicationRepo = medicationRepo;
    this.vitalsRepo = vitalsRepo;
    this.nutritionRepo = nutritionRepo;
    this.settings = settingsService;
    this.now = now;
  }

  async get(memberId) {
    const { timeZone, settings } = await this.settings.load(memberId);
    const at = this.now();
    const date = localDate(timeZone, at);
    const [stored, meds, totals, nutritionTarget, contacts] = await Promise.all([
      this.repo.getAlarmSettings(memberId),
      this.medicationRepo.listMedications(memberId, at),
      this.vitalsRepo.getDayTotalsForMetrics(memberId, date, ['hydration']),
      this.nutritionRepo.getWaterTargetGlasses(memberId),
      this.caregiverRepo.findContactName(memberId, settings.missedDose.caregiverContactId),
    ]);

    const { fastingStartsAt: savedFasting, ...savedWindows } = stored?.mealWindows ?? {};
    const mealWindows = { ...DEFAULT_MEAL_WINDOWS, ...savedWindows };
    const tones = stored?.medicationTones ?? {};
    const medicationAlarms = meds.map(medicationDto).flatMap((med) => med.schedule.map((slot) => ({
      medicationId: med.id, label: med.label, time: slot.time, note: slot.note ?? null,
      tone: tones[med.id]?.tone ?? 'gentle', haptic: tones[med.id]?.haptic ?? true,
    }))).sort((a, b) => a.time.localeCompare(b.time));

    const fastingStartsAt = savedFasting ?? DEFAULT_FASTING_START;
    const nowMin = minutesNow(at, timeZone);
    const nextUp = this.#nextUp(nowMin, medicationAlarms, mealWindows);
    const hydration = { ...DEFAULT_HYDRATION, ...(stored?.hydration ?? {}) };
    const caregiver = contacts;

    const sleepSchedule = { ...DEFAULT_SLEEP_SCHEDULE, fastingStartsAt, ...(stored?.sleepSchedule ?? {}) };
    const preReminderMinutes = stored?.preReminderMinutes ?? 15;
    const missedMealTrigger = stored?.guardianTriggers?.missed_meal;

    return {
      smartChimes: stored?.smartChimes ?? true,
      nextUp,
      medicationAlarms,
      mealWindows: Object.fromEntries(Object.entries(mealWindows).map(([k, w]) => [k, { ...w, isDefault: !savedWindows[k] }])),
      fasting: {
        startsAt: sleepSchedule.fastingStartsAt || fastingStartsAt,
        startsInMinutes: (toMinutes(sleepSchedule.fastingStartsAt || fastingStartsAt) - nowMin + 1440) % 1440,
        isDefault: !savedFasting && !stored?.sleepSchedule?.fastingStartsAt,
      },
      sleepSchedule: { ...sleepSchedule, isDefault: !stored?.sleepSchedule || Object.keys(stored.sleepSchedule).length === 0 },
      preReminderMinutes,
      hydration: {
        ...hydration, glassesToday: Math.round(((totals.hydration ?? 0) / ML_PER_GLASS) * 10) / 10,
        targetGlasses: nutritionTarget ?? 8, isDefault: !stored?.hydration,
      },
      glucoseAlarm: { ...DEFAULT_GLUCOSE_ALARM, ...(stored?.glucoseAlarm ?? {}), isDefault: !stored?.glucoseAlarm },
      escalation: {
        enabled: settings.missedDose.enabled && settings.missedDose.notifyCaregiverAfterMinutes != null,
        afterMinutes: settings.missedDose.notifyCaregiverAfterMinutes,
        caregiver: caregiver && { id: caregiver.id, name: caregiver.name },
      },
      missedMealEscalation: {
        enabled: missedMealTrigger?.enabled ?? DEFAULT_MISSED_MEAL.enabled,
        afterMinutes: missedMealTrigger?.threshold ?? DEFAULT_MISSED_MEAL.notifyGuardianAfterMinutes,
      },
      timeZone,
    };
  }

  #nextUp(nowMin, medicationAlarms, mealWindows) {
    const candidates = [
      ...medicationAlarms.map((a) => ({ kind: 'medication', title: a.label, subtitle: a.note, time: a.time })),
      ...Object.entries(mealWindows).map(([key, w]) => ({ kind: 'meal', title: `${key[0].toUpperCase()}${key.slice(1)} window`, subtitle: null, time: w.start })),
    ].map((c) => ({ ...c, inMinutes: toMinutes(c.time) - nowMin })).filter((c) => c.inMinutes >= 0);
    candidates.sort((a, b) => a.inMinutes - b.inMinutes);
    return candidates[0] ?? null;
  }

  async update(memberId, body) {
    const stored = (await this.repo.getAlarmSettings(memberId)) ?? {};
    const sections = {};
    if (body.smartChimes !== undefined) sections.smartChimes = body.smartChimes;

    if (body.medicationTones) {
      const ids = Object.keys(body.medicationTones);
      const owned = new Set((await this.medicationRepo.getMedicationsByIds(memberId, ids)).map((m) => m.id));
      const stranger = ids.find((id) => !owned.has(id));
      if (stranger) throw new ApplicationError('Medication not found', 404, 'not_found');
      sections.medicationTones = { ...(stored.medicationTones ?? {}), ...body.medicationTones };
    }

    if (body.mealWindows || body.fastingStartsAt) {
      const windows = { ...(stored.mealWindows ?? {}), ...(body.mealWindows ?? {}) };
      if (body.fastingStartsAt) windows.fastingStartsAt = body.fastingStartsAt;
      for (const [key, w] of Object.entries(body.mealWindows ?? {})) {
        if (toMinutes(w.end) <= toMinutes(w.start)) throw invalid(`mealWindows.${key}.end`, 'The window must end after it starts');
      }
      sections.mealWindows = windows;
    }

    if (body.hydration) {
      const merged = { ...DEFAULT_HYDRATION, ...(stored.hydration ?? {}), ...body.hydration };
      if (toMinutes(merged.to) <= toMinutes(merged.from)) throw invalid('hydration.to', 'Must be later than the start time');
      sections.hydration = { ...(stored.hydration ?? {}), ...body.hydration };
    }

    if (body.glucoseAlarm) {
      const merged = { ...DEFAULT_GLUCOSE_ALARM, ...(stored.glucoseAlarm ?? {}), ...body.glucoseAlarm };
      if (merged.lowBelow >= merged.highAbove) throw invalid('glucoseAlarm.lowBelow', 'Must be lower than the high limit');
      sections.glucoseAlarm = { ...(stored.glucoseAlarm ?? {}), ...body.glucoseAlarm };
    }

    if (body.sleepSchedule) {
      sections.sleepSchedule = { ...(stored.sleepSchedule ?? {}), ...body.sleepSchedule };
      if (body.sleepSchedule.fastingStartsAt) {
        sections.mealWindows = { ...(sections.mealWindows ?? stored.mealWindows ?? {}), fastingStartsAt: body.sleepSchedule.fastingStartsAt };
      }
    }

    if (body.preReminderMinutes !== undefined) {
      sections.preReminderMinutes = body.preReminderMinutes;
    }

    if (body.missedMealEscalation) {
      const existingTriggers = stored.guardianTriggers ?? {};
      sections.guardianTriggers = {
        ...existingTriggers,
        missed_meal: {
          enabled: body.missedMealEscalation.enabled ?? existingTriggers.missed_meal?.enabled ?? true,
          threshold: body.missedMealEscalation.afterMinutes ?? existingTriggers.missed_meal?.threshold ?? DEFAULT_MISSED_MEAL.notifyGuardianAfterMinutes,
        },
      };
    }

    if (Object.keys(sections).length) await this.repo.saveAlarmSettings(memberId, sections);

    if (body.escalation) {
      const { enabled, afterMinutes, caregiverContactId } = body.escalation;
      const missedDose = {};
      if (enabled === false) missedDose.notifyCaregiverAfterMinutes = null;
      else if (afterMinutes !== undefined) missedDose.notifyCaregiverAfterMinutes = afterMinutes;
      if (caregiverContactId !== undefined) missedDose.caregiverContactId = caregiverContactId;
      await this.settings.update(memberId, { missedDose });
    }
    return this.get(memberId);
  }
}
