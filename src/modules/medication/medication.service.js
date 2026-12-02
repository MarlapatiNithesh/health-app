import { randomUUID } from 'node:crypto';
import { ApplicationError, notFound } from '../../errors/application-error.js';
import { logger } from '../../logger.js';
import { REFILL_ALERT_DAYS } from '../../constants/care.js';
import { missedDoseRules } from '../../domain/care-settings.js';
import { daysLeftPhrase, doseDto, medicationDto, supplyInfo } from '../../domain/medication.js';
import {
  addDays,
  dayOfMonth,
  friendlyDayLabel,
  localDate,
  weekdayName,
} from '../../util/time.js';

// the last moment of a calendar date in the member's own time zone
function endOfLocalDay(date, timeZone) {
  const guess = new Date(`${date}T23:59:59Z`);
  const local = new Date(guess.toLocaleString('en-US', { timeZone }));
  return new Date(guess.getTime() + (guess.getTime() - local.getTime()));
}

/** Medicines: today's doses, taking and snoozing, supply and refills, adherence and history. */
export class MedicationService {
  constructor({
    medicationRepo,
    memberRepo,
    caregiverRepo,
    appointmentService,
    clinicalService,
    settingsService,
    notificationRepo = null,
    taskRepo = null,
    nutritionRepo = null,
    packLookup = null,
    now = () => new Date(),
  }) {
    this.packLookup = packLookup;
    this.packTried = new Map(); // medicine id -> when the AI was last asked, so a failure is not retried on every load
    this.settings = settingsService;
    this.medicationRepo = medicationRepo;
    this.memberRepo = memberRepo;
    this.caregiverRepo = caregiverRepo;
    this.appointmentService = appointmentService;
    this.clinicalService = clinicalService;
    this.notificationRepo = notificationRepo;
    this.taskRepo = taskRepo;
    this.nutritionRepo = nutritionRepo;
    this.now = now;
  }

  async #context(memberId) {
    const member = await this.memberRepo.getHomeContext(memberId);
    if (!member) throw new ApplicationError('User not found', 404, 'user_not_found');
    return { timeZone: member.timezone || 'UTC' };
  }

  async ensureDoses(memberId, fromDate, toDate, timeZone) {
    await this.medicationRepo.ensureDoses(memberId, fromDate, toDate, timeZone);
  }

  /* ── care plan ─────────────────────────────────────────────────── */

  async getCarePlan(memberId) {
    const [{ timeZone, settings }, contacts] = await Promise.all([
      this.settings.load(memberId),
      this.caregiverRepo.listContacts(memberId),
    ]);
    const now = this.now();
    const today = localDate(timeZone, now);
    await this.medicationRepo.ensureDoses(memberId, today, today, timeZone);

    const [doses, medications, requested, appointments] = await Promise.all([
      this.medicationRepo.listDoses(memberId, today),
      this.medicationRepo.listMedications(memberId, now),
      this.medicationRepo.listOpenRefillMedicationIds(memberId),
      this.appointmentService.listUpcoming(memberId, timeZone, now, { scope: 'upcoming', limit: 10 }),
    ]);

    const items = doses.map((dose) => doseDto(dose, { timeZone, now }));
    const alerts = this.#refillAlerts(medications, requested, appointments[0] ?? null, timeZone, now);

    return {
      date: today,
      refillAlert: alerts[0] ?? null,
      refillAlerts: alerts,
      medication: {
        taken: items.filter((item) => item.status === 'taken').length,
        total: items.length,
        items,
      },
      appointments: { items: appointments },
      missedDoseProtocol: this.#missedDoseProtocol(settings, contacts),
    };
  }

  #missedDoseProtocol(settings, contacts) {
    const wanted = settings.missedDose.caregiverContactId;
    const caregiver = contacts.find((c) => c.id === wanted)
      ?? contacts.find((c) => c.role === 'caregiver') ?? null;
    return {
      title: 'If a dose is missed',
      enabled: settings.missedDose.enabled,
      rules: missedDoseRules(settings, caregiver?.name ?? null),
      settings: { ...settings.missedDose, caregiverContactId: caregiver?.id ?? null },
    };
  }

  // Used by the Today dashboard so both screens agree on what needs a refill.
  /** Dose-by-dose history for the last `days` days, grouped by day, with plain status words. */
  async getDoseHistory(memberId, { days }) {
    const { timeZone } = await this.#context(memberId);
    const now = this.now();
    const today = localDate(timeZone, now);
    const from = addDays(today, -(days - 1));
    await this.medicationRepo.ensureDoses(memberId, from, today, timeZone);
    const tasks = await this.medicationRepo.listDoseHistory(memberId, from, today);

    const LABELS = { taken: 'Taken', missed: 'Missed', skipped: 'Skipped', snoozed: 'Remind me later', due: 'Due now', upcoming: 'Coming up' };
    const byDay = new Map();
    for (const task of tasks) {
      const dose = doseDto(task, { timeZone, now });
      // A dose from an earlier day that was never taken or skipped counts as missed.
      const status = task.forDate < today && !['taken', 'skipped'].includes(dose.status) ? 'missed' : dose.status;
      if (!byDay.has(task.forDate)) byDay.set(task.forDate, []);
      byDay.get(task.forDate).push({
        id: task.id,
        name: dose.name,
        note: dose.note,
        time: dose.time,
        status,
        statusLabel: status === 'taken' && dose.takenTime ? `Taken at ${dose.takenTime}` : LABELS[status],
      });
    }

    const dayList = [...byDay.entries()].map(([date, items]) => {
      const counted = items.filter((i) => !['upcoming', 'due', 'snoozed'].includes(i.status) || date < today);
      return {
        date,
        label: friendlyDayLabel(date, today),
        taken: items.filter((i) => i.status === 'taken').length,
        total: items.length,
        allTaken: items.length > 0 && items.every((i) => i.status === 'taken'),
        items,
        counted: counted.length,
      };
    });
    const closed = dayList.flatMap((d) => d.items).filter((i) => ['taken', 'missed', 'skipped'].includes(i.status));
    const taken = closed.filter((i) => i.status === 'taken').length;
    return {
      windowDays: days,
      summary: {
        taken,
        missed: closed.filter((i) => i.status === 'missed').length,
        total: closed.length,
        percent: closed.length > 0 ? Math.round((taken / closed.length) * 100) : null,
      },
      days: dayList.map(({ counted, ...day }) => day),
    };
  }

  async getRefillAlerts(memberId, timeZone) {
    const now = this.now();
    const [medications, requested, appointments] = await Promise.all([
      this.medicationRepo.listMedications(memberId, now),
      this.medicationRepo.listOpenRefillMedicationIds(memberId),
      this.appointmentService.listUpcoming(memberId, timeZone, now, { scope: 'upcoming', limit: 1 }),
    ]);
    return this.#refillAlerts(medications, requested, appointments[0] ?? null, timeZone, now);
  }

  #refillAlerts(medications, requested, nextAppointment, timeZone, now) {
    return medications
      .map((med) => ({ med, supply: supplyInfo(med.details) }))
      .filter(({ med, supply }) => {
        if (med.details?.noCount || supply.daysLeft == null || supply.daysLeft > REFILL_ALERT_DAYS) return false;
        // a short course that ends before the tablets run out never needs a refill
        const courseDaysLeft = med.endAt ? Math.ceil((new Date(med.endAt) - now) / 86_400_000) : null;
        return !(courseDaysLeft != null && supply.daysLeft >= courseDaysLeft);
      })
      .sort((a, b) => a.supply.daysLeft - b.supply.daysLeft)
      .map(({ med, supply }) => {
        const isRequested = requested.has(med.id);
        const runsOutAt = new Date(now.getTime() + supply.daysLeft * 86_400_000);
        const visitFirst = nextAppointment && new Date(nextAppointment.startsAt) < runsOutAt;
        let message = 'Request a refill before it runs out.';
        if (isRequested) message = 'Refill requested.';
        else if (visitFirst) message = `Request a refill before ${weekdayName(nextAppointment.startsAt, timeZone)}'s visit.`;
        return {
          medicationId: med.id,
          name: med.name,
          dose: med.dose ?? null,
          daysLeft: supply.daysLeft,
          title: `${med.name} runs out ${daysLeftPhrase(supply.daysLeft)}`,
          message,
          requested: isRequested,
          actionLabel: 'Refill',
        };
      });
  }

  /* ── doses ─────────────────────────────────────────────────────── */

  async takeDose(memberId, doseId, { takenAt = null } = {}) {
    const { timeZone } = await this.#context(memberId);
    const now = this.now();
    if (!(await this.medicationRepo.getDose(memberId, doseId))) throw notFound('Dose');

    const when = takenAt ?? now;
    if (when.getTime() > now.getTime() + 60_000) {
      throw new ApplicationError('A dose cannot be marked taken in the future', 422, 'taken_in_future');
    }

    const { dose, transitioned } = await this.medicationRepo.takeDose(memberId, doseId, when);
    await this.medicationRepo.suppressDoseReminders(memberId, doseId);
    const current = dose ?? await this.medicationRepo.getDose(memberId, doseId);

    const today = localDate(timeZone, now);
    const [todays, alerts] = await Promise.all([
      this.medicationRepo.listDoses(memberId, today),
      this.getRefillAlerts(memberId, timeZone),
    ]);
    // the tablets just went down: if they are now low, the caregiver is told straight away (in the background)
    if (transitioned && alerts.length > 0) Promise.resolve(this.onLowStock?.(memberId)).catch(() => {});
    return {
      dose: doseDto(current, { timeZone, now }),
      transitioned,
      medication: {
        taken: todays.filter((row) => row.status === 'done').length,
        total: todays.length,
      },
      refillAlert: alerts[0] ?? null,
    };
  }

  async snoozeDose(memberId, doseId, { minutes }) {
    const { timeZone } = await this.#context(memberId);
    const now = this.now();
    const existing = await this.medicationRepo.getDose(memberId, doseId);
    if (!existing) throw notFound('Dose');

    const until = new Date(now.getTime() + minutes * 60_000);
    const dose = await this.medicationRepo.snoozeDose(memberId, doseId, until);
    if (!dose) throw new ApplicationError('Only a pending dose can be snoozed', 409, 'dose_not_pending');

    await this.medicationRepo.suppressDoseReminders(memberId, doseId);
    await this.#notify(memberId, {
      category: 'medication_reminder',
      priority: 'high',
      title: `Time for ${dose.title}`,
      body: dose.subtitle ?? 'Your snoozed dose is due.',
      scheduledAt: until,
      expiresAt: new Date(until.getTime() + 6 * 3_600_000),
      sourceType: 'care_task',
      sourceRefId: dose.id,
      idempotencyKey: `dose:${dose.id}:snooze:${until.getTime()}`,
      actionLabel: 'Mark as taken',
    });
    return { dose: doseDto(dose, { timeZone, now }) };
  }

  async skipDose(memberId, doseId) {
    const { timeZone } = await this.#context(memberId);
    const now = this.now();
    if (!(await this.medicationRepo.getDose(memberId, doseId))) throw notFound('Dose');
    const dose = await this.medicationRepo.skipDose(memberId, doseId);
    if (!dose) throw new ApplicationError('Only a pending dose can be skipped', 409, 'dose_not_pending');
    await this.medicationRepo.suppressDoseReminders(memberId, doseId);
    return { dose: doseDto(dose, { timeZone, now }) };
  }

  /* ── scheduled meals ───────────────────────────────────────────── */

  async completeMeal(memberId, taskId, { completedAt = null } = {}) {
    if (!this.taskRepo) throw notFound('Meal');
    const now = this.now();
    const when = completedAt ?? now;
    const existing = await this.taskRepo.getTask(memberId, taskId);
    if (!existing || existing.kind !== 'meal') throw notFound('Meal');

    const mealTask = await this.taskRepo.completeMealTask(memberId, taskId, when);
    if (this.nutritionRepo) {
      const mealType = String(existing.metadata?.mealType || existing.title || 'meal').toLowerCase();
      const loggedToday = await this.nutritionRepo.listMealsForDate(memberId, existing.forDate);
      const already = loggedToday.some((m) => String(m.mealType || '').toLowerCase() === mealType);
      if (!already) {
        await this.nutritionRepo.createMeal(memberId, {
          mealType: ['breakfast', 'lunch', 'dinner', 'snack'].includes(mealType) ? mealType : 'other',
          title: existing.title || 'Scheduled Meal',
          loggedAt: when,
          forDate: existing.forDate,
          source: 'manual',
          calories: 350,
        }).catch(() => {});
      }
    }
    return { meal: mealTask };
  }

  async snoozeMeal(memberId, taskId, { minutes = 15 } = {}) {
    if (!this.taskRepo) throw notFound('Meal');
    const now = this.now();
    const existing = await this.taskRepo.getTask(memberId, taskId);
    if (!existing || existing.kind !== 'meal') throw notFound('Meal');
    const until = new Date(now.getTime() + minutes * 60_000);
    const mealTask = await this.taskRepo.snoozeMealTask(memberId, taskId, until);
    if (!mealTask) throw new ApplicationError('Only a pending meal can be snoozed', 409, 'meal_not_pending');

    await this.#notify(memberId, {
      category: 'nutrition_reminder',
      priority: 'high',
      title: `Time for ${mealTask.title}`,
      body: mealTask.subtitle ?? 'Your snoozed meal reminder is due.',
      scheduledAt: until,
      expiresAt: new Date(until.getTime() + 6 * 3_600_000),
      sourceType: 'care_task',
      sourceRefId: mealTask.id,
      idempotencyKey: `meal:${mealTask.id}:snooze:${until.getTime()}`,
      actionLabel: 'Mark Meal Done',
      metadata: { taskKind: 'meal', mealType: mealTask.metadata?.mealType },
    });
    return { meal: mealTask };
  }

  async skipMeal(memberId, taskId) {
    if (!this.taskRepo) throw notFound('Meal');
    const existing = await this.taskRepo.getTask(memberId, taskId);
    if (!existing || existing.kind !== 'meal') throw notFound('Meal');
    const mealTask = await this.taskRepo.skipMealTask(memberId, taskId);
    if (!mealTask) throw new ApplicationError('Only a pending meal can be skipped', 409, 'meal_not_pending');
    return { meal: mealTask };
  }

  /* ── medications ───────────────────────────────────────────────── */

  async listMedications(memberId) {
    const now = this.now();
    const [medications, requested] = await Promise.all([
      this.medicationRepo.listMedications(memberId, now),
      this.medicationRepo.listOpenRefillMedicationIds(memberId),
    ]);
    // medicines that were saved without a tablet count get the usual pack size from the AI, once
    const missing = medications.filter((m) => !m.details?.noCount && !m.details?.supply?.remaining && m.details?.supply?.remaining !== 0
      && !(this.packTried.get(m.id) > Date.now() - 600_000)).slice(0, 6);
    if (this.packLookup && missing.length) {
      await Promise.all(missing.map(async (m) => {
        this.packTried.set(m.id, Date.now());
        try {
          const supply = await this.#estimatedSupply(m.name, m.dose);
          if (supply) m.details = (await this.medicationRepo.mergeMedicationDetails(memberId, m.id, { supply }))?.details ?? { ...m.details, supply };
        } catch { /* the count stays unknown; it is tried again later */ }
      }));
    }
    const mapped = medications.map((med) => medicationDto(med, { refillRequested: requested.has(med.id), now }));
    return { items: mapped, medications: mapped };
  }

  // A medicine saved with no tablet count: ask the AI for the usual pack size so the person never has to type it
  async #estimatedSupply(name, dose, form = 'tablet') {
    if (!this.packLookup) return undefined;
    const found = await this.packLookup(name, dose ?? '', form);
    return found?.count ? { remaining: found.count, perDose: 1, unit: form, estimated: true } : undefined;
  }

  async createMedication(memberId, input, { skipSupplyLookup = false } = {}) {
    const { schedule, purpose, startedAt, endsOn, ...base } = input;
    let { supply } = input;
    if (supply === undefined && !skipSupplyLookup) supply = await this.#estimatedSupply(input.name, input.dose);
    const details = Object.fromEntries(
      Object.entries({ schedule, supply, purpose }).filter(([, value]) => value !== undefined),
    );
    const record = await this.clinicalService.addMedication(memberId, {
      ...base,
      startedAt: startedAt?.toISOString(),
      details,
    });
    if (endsOn) await this.medicationRepo.setMedicationEnd(memberId, record.id, endOfLocalDay(endsOn, (await this.#context(memberId)).timeZone));
    const dto = medicationDto({ ...record, startAt: record.startAt, details });
    if (dto.tracksStock && dto.supply?.daysLeft != null && dto.supply.daysLeft <= REFILL_ALERT_DAYS) {
      Promise.resolve(this.onLowStock?.(memberId)).catch(() => {});
    }
    return { medication: dto };
  }

  /** "I do not take this (any more)": the medicine leaves every list, its coming doses are removed, the history stays. */
  async stopMedication(memberId, medicationId) {
    const { timeZone } = await this.#context(memberId);
    const existing = await this.medicationRepo.getMedication(memberId, medicationId);
    if (!existing) throw notFound('Medication');
    await this.medicationRepo.setMedicationEnd(memberId, medicationId, this.now(), { stopped: true });
    await this.medicationRepo.removeOpenDoses(memberId, medicationId, localDate(timeZone, this.now()));
    await this.medicationRepo.clearRefillRequest(memberId, medicationId);
    return { stopped: true, id: medicationId };
  }

  async updateMedication(memberId, medicationId, patch) {
    const { timeZone } = await this.#context(memberId);
    const existing = await this.medicationRepo.getMedication(memberId, medicationId);
    if (!existing) throw notFound('Medication');

    const next = {};
    if (patch.schedule) next.schedule = patch.schedule;
    if (patch.supply) next.supply = { ...(existing.details?.supply ?? {}), ...patch.supply };
    if (patch.purpose) next.purpose = patch.purpose;
    if (patch.endsOn) await this.medicationRepo.setMedicationEnd(memberId, medicationId, endOfLocalDay(patch.endsOn, timeZone));

    const updated = await this.medicationRepo.mergeMedicationDetails(memberId, medicationId, next);
    const today = localDate(timeZone, this.now());

    if (patch.schedule) {
      await this.medicationRepo.resetPendingDoses(memberId, medicationId, today);
      await this.medicationRepo.ensureDoses(memberId, today, today, timeZone);
    }
    if (next.supply) {
      const { daysLeft } = supplyInfo(updated.details);
      if (daysLeft == null || daysLeft > REFILL_ALERT_DAYS) {
        await this.medicationRepo.clearRefillRequest(memberId, medicationId);
      } else {
        Promise.resolve(this.onLowStock?.(memberId)).catch(() => {});
      }
    }
    const requested = await this.medicationRepo.listOpenRefillMedicationIds(memberId);
    return { medication: medicationDto(updated, { refillRequested: requested.has(medicationId) }) };
  }

  async requestRefill(memberId, medicationId) {
    const { items } = await this.requestRefills(memberId, [medicationId]);
    return items[0];
  }

  async getMedicationAdherence(memberId, medicationId, { days = 30 } = {}) {
    const { timeZone } = await this.#context(memberId);
    const now = this.now();
    const today = localDate(timeZone, now);
    const windowDays = Math.max(7, Math.min(90, Number(days) || 30));
    const fromDate = addDays(today, -(windowDays - 1));

    const med = await this.medicationRepo.getMedication(memberId, medicationId);
    if (!med) throw notFound('Medication');

    await this.medicationRepo.ensureDoses(memberId, fromDate, today, timeZone);

    const [rows, allMeds, requested] = await Promise.all([
      this.medicationRepo.listMedicationDosesInRange(memberId, medicationId, fromDate, today),
      this.medicationRepo.listMedications(memberId, now),
      this.medicationRepo.listOpenRefillMedicationIds(memberId),
    ]);

    const byDate = new Map();
    for (const row of rows) {
      if (!byDate.has(row.forDate)) byDate.set(row.forDate, []);
      byDate.get(row.forDate).push(row);
    }

    const calendarDays = [];
    for (let i = 0; i < windowDays; i += 1) {
      const date = addDays(fromDate, i);
      const dayRows = byDate.get(date) || [];
      const total = dayRows.length;
      const taken = dayRows.filter((r) => r.status === 'done').length;
      const skipped = dayRows.filter((r) => r.status === 'skipped').length;
      const pending = dayRows.filter((r) => r.status === 'pending').length;
      const overdue = dayRows.filter((r) => r.status === 'pending' && new Date(r.dueAt) <= now).length;

      let status = 'unscheduled';
      if (total > 0) {
        if (taken === total) status = 'taken';
        else if (date === today && overdue === 0 && pending > 0) status = 'today';
        else if (date === today && taken > 0) status = 'today';
        else if (overdue > 0 || skipped > 0 || date < today) status = taken > 0 ? 'partial' : 'missed';
        else status = 'upcoming';
      }

      calendarDays.push({
        date,
        dayOfMonth: Number(date.slice(8, 10)),
        weekday: weekdayName(new Date(`${date}T12:00:00Z`), 'UTC').slice(0, 3),
        isToday: date === today,
        status,
        takenCount: taken,
        totalCount: total,
        doses: dayRows.map((d) => doseDto(d, { timeZone, now })),
      });
    }

    const pastOrDue = rows.filter((r) => r.status === 'done' || r.status === 'skipped' || new Date(r.dueAt) <= now);
    const takenTotal = pastOrDue.filter((r) => r.status === 'done').length;
    const missedTotal = pastOrDue.filter((r) => r.status !== 'done').length;
    const monthlyRate = pastOrDue.length ? Math.round((takenTotal / pastOrDue.length) * 100) : null;

    let currentStreak = 0;
    for (let i = calendarDays.length - 1; i >= 0; i -= 1) {
      const d = calendarDays[i];
      if (d.status === 'taken') {
        currentStreak += 1;
      } else if (d.isToday && (d.status === 'today' || d.status === 'unscheduled')) {
        continue;
      } else if (d.status === 'unscheduled' && currentStreak === 0) {
        continue;
      } else {
        break;
      }
    }

    return {
      medication: medicationDto(med, { refillRequested: requested.has(med.id) }),
      otherMedications: allMeds.filter((m) => m.id !== med.id).map((m) => m.name),
      sideEffects: Array.isArray(med.details?.sideEffects) ? med.details.sideEffects : [],
      summary: {
        days: windowDays,
        monthlyRate,
        currentStreak,
        missedCount: missedTotal,
        takenDays: calendarDays.filter((d) => d.status === 'taken').length,
        missedDays: calendarDays.filter((d) => d.status === 'missed').length,
        todayCount: calendarDays.filter((d) => d.isToday).length,
      },
      days: calendarDays,
    };
  }

  async logMedicationSideEffect(memberId, medicationId, input) {
    const existing = await this.medicationRepo.getMedication(memberId, medicationId);
    if (!existing) throw notFound('Medication');

    const prev = Array.isArray(existing.details?.sideEffects) ? existing.details.sideEffects : [];
    const entry = {
      id: randomUUID(),
      symptom: input.symptom,
      severity: input.severity || 'mild',
      resolved: Boolean(input.resolved),
      note: input.note ?? null,
      reportedAt: this.now().toISOString(),
    };
    const nextSideEffects = [entry, ...prev].slice(0, 30);
    await this.medicationRepo.mergeMedicationDetails(memberId, medicationId, { sideEffects: nextSideEffects });
    return { medicationId, item: entry, sideEffects: nextSideEffects };
  }

  // Today's "Reorder 1-tap" can cover several medications; one set-based insert.
  async requestRefills(memberId, medicationIds) {
    const { timeZone } = await this.#context(memberId);
    const medications = await this.medicationRepo.getMedicationsByIds(memberId, medicationIds);
    if (medications.length !== medicationIds.length) throw notFound('Medication');

    const created = await this.medicationRepo.createRefillRequests(
      memberId, medications, localDate(timeZone, this.now()),
    );
    const requestedAt = await this.medicationRepo.getRefillRequestTimes(memberId, medicationIds);
    if (created.size > 0) Promise.resolve(this.onRefillRequested?.(memberId, medications)).catch(() => {});
    return {
      items: medicationIds.map((id) => ({
        medicationId: id,
        requested: true,
        alreadyRequested: !created.has(id),
        requestedAt: requestedAt.get(id) ?? null,
      })),
    };
  }


  // Reminders are best-effort: a notification hiccup must never fail the request.
  async #notify(memberId, payload) {
    if (!this.notificationRepo) return;
    try {
      await this.notificationRepo.createNotification({ memberId, ...payload });
    } catch (err) {
      logger.warn('[care] notification scheduling failed', { err: err.message, category: payload.category });
    }
  }


}
