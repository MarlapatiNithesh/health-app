import { randomUUID } from 'node:crypto';
import { ApplicationError } from '../../errors/application-error.js';
import { logger } from '../../logger.js';
import { DEFAULT_REMINDER_MINUTES, REFILL_ALERT_DAYS } from '../../constants/care.js';
import { missedDoseRules } from '../../domain/care-settings.js';
import { daysLeftPhrase, doseDto, medicationDto, supplyInfo } from '../../domain/medication.js';
import {
  addDays,
  dayOfMonth,
  friendlyDayLabel,
  localDate,
  localTime,
  monthName,
  monthShortUpper,
  reminderLabel,
  weekdayName,
} from '../../util/time.js';

const notFound = (what) => new ApplicationError(`${what} not found`, 404, 'not_found');

export class CareService {
  constructor({
    careRepo,
    memberRepo,
    shareRepo,
    clinicalService,
    settingsService,
    notificationRepo = null,
    now = () => new Date(),
  }) {
    this.settings = settingsService;
    this.careRepo = careRepo;
    this.memberRepo = memberRepo;
    this.shareRepo = shareRepo;
    this.clinicalService = clinicalService;
    this.notificationRepo = notificationRepo;
    this.now = now;
  }

  async #context(memberId) {
    const member = await this.memberRepo.getHomeContext(memberId);
    if (!member) throw new ApplicationError('User not found', 404, 'user_not_found');
    return { timeZone: member.timezone || 'UTC' };
  }

  async ensureDoses(memberId, fromDate, toDate, timeZone) {
    await this.careRepo.ensureDoses(memberId, fromDate, toDate, timeZone);
  }

  /* ── care plan ─────────────────────────────────────────────────── */

  async getCarePlan(memberId) {
    const [{ timeZone, settings }, contacts] = await Promise.all([
      this.settings.load(memberId),
      this.shareRepo.listContacts(memberId),
    ]);
    const now = this.now();
    const today = localDate(timeZone, now);
    await this.careRepo.ensureDoses(memberId, today, today, timeZone);

    const [doses, medications, requested, appointments] = await Promise.all([
      this.careRepo.listDoses(memberId, today),
      this.careRepo.listMedications(memberId, now),
      this.careRepo.listOpenRefillMedicationIds(memberId),
      this.#listAppointments(memberId, timeZone, now, { scope: 'upcoming', limit: 10 }),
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
    await this.careRepo.ensureDoses(memberId, from, today, timeZone);
    const tasks = await this.careRepo.listDoseHistory(memberId, from, today);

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
      this.careRepo.listMedications(memberId, now),
      this.careRepo.listOpenRefillMedicationIds(memberId),
      this.#listAppointments(memberId, timeZone, now, { scope: 'upcoming', limit: 1 }),
    ]);
    return this.#refillAlerts(medications, requested, appointments[0] ?? null, timeZone, now);
  }

  #refillAlerts(medications, requested, nextAppointment, timeZone, now) {
    return medications
      .map((med) => ({ med, supply: supplyInfo(med.details) }))
      .filter(({ supply }) => supply.daysLeft != null && supply.daysLeft <= REFILL_ALERT_DAYS)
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
    if (!(await this.careRepo.getDose(memberId, doseId))) throw notFound('Dose');

    const when = takenAt ?? now;
    if (when.getTime() > now.getTime() + 60_000) {
      throw new ApplicationError('A dose cannot be marked taken in the future', 422, 'taken_in_future');
    }

    const { dose, transitioned } = await this.careRepo.takeDose(memberId, doseId, when);
    if (transitioned) await this.careRepo.suppressDoseReminders(memberId, doseId);
    const current = dose ?? await this.careRepo.getDose(memberId, doseId);

    const today = localDate(timeZone, now);
    const [todays, alerts] = await Promise.all([
      this.careRepo.listDoses(memberId, today),
      this.getRefillAlerts(memberId, timeZone),
    ]);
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
    const existing = await this.careRepo.getDose(memberId, doseId);
    if (!existing) throw notFound('Dose');

    const until = new Date(now.getTime() + minutes * 60_000);
    const dose = await this.careRepo.snoozeDose(memberId, doseId, until);
    if (!dose) throw new ApplicationError('Only a pending dose can be snoozed', 409, 'dose_not_pending');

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
    if (!(await this.careRepo.getDose(memberId, doseId))) throw notFound('Dose');
    const dose = await this.careRepo.skipDose(memberId, doseId);
    if (!dose) throw new ApplicationError('Only a pending dose can be skipped', 409, 'dose_not_pending');
    await this.careRepo.suppressDoseReminders(memberId, doseId);
    return { dose: doseDto(dose, { timeZone, now }) };
  }

  /* ── medications ───────────────────────────────────────────────── */

  async listMedications(memberId) {
    const now = this.now();
    const [medications, requested] = await Promise.all([
      this.careRepo.listMedications(memberId, now),
      this.careRepo.listOpenRefillMedicationIds(memberId),
    ]);
    const mapped = medications.map((med) => medicationDto(med, { refillRequested: requested.has(med.id) }));
    return { items: mapped, medications: mapped };
  }

  async createMedication(memberId, input) {
    const { schedule, supply, purpose, startedAt, ...base } = input;
    const details = Object.fromEntries(
      Object.entries({ schedule, supply, purpose }).filter(([, value]) => value !== undefined),
    );
    const record = await this.clinicalService.addMedication(memberId, {
      ...base,
      startedAt: startedAt?.toISOString(),
      details,
    });
    return { medication: medicationDto({ ...record, startAt: record.startAt, details }) };
  }

  async updateMedication(memberId, medicationId, patch) {
    const { timeZone } = await this.#context(memberId);
    const existing = await this.careRepo.getMedication(memberId, medicationId);
    if (!existing) throw notFound('Medication');

    const next = {};
    if (patch.schedule) next.schedule = patch.schedule;
    if (patch.supply) next.supply = { ...(existing.details?.supply ?? {}), ...patch.supply };
    if (patch.purpose) next.purpose = patch.purpose;

    const updated = await this.careRepo.mergeMedicationDetails(memberId, medicationId, next);
    const today = localDate(timeZone, this.now());

    if (patch.schedule) {
      await this.careRepo.resetPendingDoses(memberId, medicationId, today);
      await this.careRepo.ensureDoses(memberId, today, today, timeZone);
    }
    if (next.supply) {
      const { daysLeft } = supplyInfo(updated.details);
      if (daysLeft == null || daysLeft > REFILL_ALERT_DAYS) {
        await this.careRepo.clearRefillRequest(memberId, medicationId);
      }
    }
    const requested = await this.careRepo.listOpenRefillMedicationIds(memberId);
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

    const med = await this.careRepo.getMedication(memberId, medicationId);
    if (!med) throw notFound('Medication');

    await this.careRepo.ensureDoses(memberId, fromDate, today, timeZone);

    const [rows, allMeds, requested] = await Promise.all([
      this.careRepo.listMedicationDosesInRange(memberId, medicationId, fromDate, today),
      this.careRepo.listMedications(memberId, now),
      this.careRepo.listOpenRefillMedicationIds(memberId),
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
    const existing = await this.careRepo.getMedication(memberId, medicationId);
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
    await this.careRepo.mergeMedicationDetails(memberId, medicationId, { sideEffects: nextSideEffects });
    return { medicationId, item: entry, sideEffects: nextSideEffects };
  }

  // Today's "Reorder 1-tap" can cover several medications; one set-based insert.
  async requestRefills(memberId, medicationIds) {
    const { timeZone } = await this.#context(memberId);
    const medications = await this.careRepo.getMedicationsByIds(memberId, medicationIds);
    if (medications.length !== medicationIds.length) throw notFound('Medication');

    const created = await this.careRepo.createRefillRequests(
      memberId, medications, localDate(timeZone, this.now()),
    );
    const requestedAt = await this.careRepo.getRefillRequestTimes(memberId, medicationIds);
    return {
      items: medicationIds.map((id) => ({
        medicationId: id,
        requested: true,
        alreadyRequested: !created.has(id),
        requestedAt: requestedAt.get(id) ?? null,
      })),
    };
  }

  /* ── appointments ──────────────────────────────────────────────── */

  async listAppointments(memberId, { scope, limit }) {
    const { timeZone } = await this.#context(memberId);
    const items = await this.#listAppointments(memberId, timeZone, this.now(), { scope, limit });
    return { scope, items };
  }

  async getNextAppointment(memberId, timeZone) {
    const [next] = await this.#listAppointments(memberId, timeZone, this.now(), { scope: 'upcoming', limit: 1 });
    return next ?? null;
  }

  async createAppointment(memberId, input) {
    const { timeZone } = await this.#context(memberId);
    const now = this.now();
    const today = localDate(timeZone, now);
    const booked = Boolean(input.startsAt);

    if (booked && input.startsAt.getTime() <= now.getTime()) {
      throw new ApplicationError('Appointment must be in the future', 422, 'appointment_in_past');
    }
    if (!booked && input.dueBy < today) {
      throw new ApplicationError('The due date cannot be in the past', 422, 'due_by_in_past');
    }
    const contact = input.contactId ? await this.#requireContact(memberId, input.contactId) : null;
    const title = input.title ?? contact?.name;
    if (!title) {
      throw new ApplicationError('Validation failed', 422, 'validation_error',
        [{ field: 'title', message: 'Provide a title or choose a contact' }]);
    }

    const task = await this.careRepo.createAppointment(memberId, {
      title,
      subtitle: input.subtitle ?? contact?.specialty ?? null,
      forDate: booked ? localDate(timeZone, input.startsAt) : input.dueBy,
      startsAt: input.startsAt ?? null,
      metadata: {
        contactId: contact?.id ?? null,
        location: input.location ?? null,
        reminders: booked ? input.reminders : [],
        unbooked: !booked,
        dueBy: booked ? null : input.dueBy,
      },
    });
    if (booked) await this.#scheduleReminders(memberId, task, timeZone, now);
    return { appointment: (await this.#appointmentDtos(memberId, [task], timeZone, now))[0] };
  }

  async updateAppointment(memberId, appointmentId, patch) {
    const { timeZone } = await this.#context(memberId);
    const now = this.now();
    const today = localDate(timeZone, now);
    const existing = await this.careRepo.getAppointment(memberId, appointmentId);
    if (!existing) throw notFound('Appointment');
    const wasUnbooked = !existing.dueAt;

    if (patch.dueBy && !wasUnbooked) {
      throw new ApplicationError('A booked appointment cannot go back to "not booked"', 422, 'already_booked');
    }
    if (patch.dueBy && patch.dueBy < today) {
      throw new ApplicationError('The due date cannot be in the past', 422, 'due_by_in_past');
    }
    if (patch.startsAt && patch.startsAt.getTime() <= now.getTime()) {
      throw new ApplicationError('Appointment must be in the future', 422, 'appointment_in_past');
    }
    if (patch.contactId) await this.#requireContact(memberId, patch.contactId);

    const metadata = {};
    if (patch.contactId) metadata.contactId = patch.contactId;
    if (patch.location) metadata.location = patch.location;
    if (patch.reminders) metadata.reminders = patch.reminders;
    if (patch.dueBy) metadata.dueBy = patch.dueBy;
    if (wasUnbooked && patch.startsAt) {
      // Booking a "not booked yet" item turns it into a normal appointment.
      Object.assign(metadata, { unbooked: false, dueBy: null, reminders: patch.reminders ?? DEFAULT_REMINDER_MINUTES });
    }

    const task = await this.careRepo.updateAppointment(memberId, appointmentId, {
      title: patch.title,
      subtitle: patch.subtitle,
      startsAt: patch.startsAt,
      forDate: patch.startsAt ? localDate(timeZone, patch.startsAt) : (patch.dueBy ?? null),
      metadata,
    });
    if (!task) throw new ApplicationError('This appointment can no longer be changed', 409, 'appointment_not_editable');

    if (task.dueAt && (patch.startsAt || patch.reminders)) {
      await this.careRepo.suppressAppointmentReminders(memberId, appointmentId);
      await this.#scheduleReminders(memberId, task, timeZone, now);
    }
    return { appointment: (await this.#appointmentDtos(memberId, [task], timeZone, now))[0] };
  }

  async cancelAppointment(memberId, appointmentId) {
    const cancelled = await this.careRepo.cancelAppointment(memberId, appointmentId);
    if (!cancelled) {
      const existing = await this.careRepo.getAppointment(memberId, appointmentId);
      if (!existing) throw notFound('Appointment');
      // Cancelling twice (double tap, retry) is harmless; only a completed visit cannot be cancelled.
      if (existing.status === 'skipped') return { id: appointmentId, status: 'cancelled' };
      throw new ApplicationError('This appointment is already closed', 409, 'appointment_not_editable');
    }
    await this.careRepo.suppressAppointmentReminders(memberId, appointmentId);
    return { id: appointmentId, status: 'cancelled' };
  }

  async #listAppointments(memberId, timeZone, now, { scope, limit }) {
    const tasks = await this.careRepo.listAppointments(memberId, { scope, limit, now });
    return this.#appointmentDtos(memberId, tasks, timeZone, now);
  }

  async #appointmentDtos(memberId, tasks, timeZone, now) {
    const contactIds = [...new Set(tasks.map((t) => t.metadata?.contactId).filter(Boolean))];
    const contacts = new Map(
      (await this.shareRepo.getContactsByIds(memberId, contactIds)).map((c) => [c.id, c]),
    );

    return tasks.map((task) => {
      const booked = Boolean(task.dueAt);
      const startsAt = booked ? new Date(task.dueAt) : null;
      const dueByDay = new Date(`${task.forDate}T12:00:00Z`);
      const reminders = (task.metadata?.reminders ?? []).map((minutes) => ({
        minutesBefore: minutes,
        label: reminderLabel(minutes),
      }));
      const reminderSummary = reminders.length ? `Reminders: ${reminders.map((r) => r.label).join(', ')}` : null;
      const contact = contacts.get(task.metadata?.contactId) ?? null;

      let status = 'cancelled';
      if (task.status === 'done') status = 'completed';
      else if (task.status === 'upcoming') status = booked && startsAt < now ? 'past' : 'upcoming';

      return {
        id: task.id,
        title: task.title,
        subtitle: task.subtitle ?? null,
        displayTitle: task.subtitle ? `${task.title} · ${task.subtitle}` : task.title,
        booked,
        startsAt,
        date: booked ? localDate(timeZone, startsAt) : null,
        dueBy: booked ? null : task.forDate,
        month: booked ? monthShortUpper(startsAt, timeZone) : monthShortUpper(dueByDay, 'UTC'),
        day: booked ? dayOfMonth(startsAt, timeZone) : null,
        weekday: booked ? weekdayName(startsAt, timeZone) : null,
        time: booked ? localTime(startsAt, timeZone) : null,
        detail: booked
          ? [localTime(startsAt, timeZone), reminderSummary].filter(Boolean).join(' · ')
          : `Due by ${monthName(dueByDay, 'UTC')} · not booked yet`,
        location: task.metadata?.location ?? null,
        contact: contact
          ? { id: contact.id, name: contact.name, role: contact.role, specialty: contact.specialty }
          : null,
        reminders,
        reminderSummary,
        status,
      };
    });
  }

  async #scheduleReminders(memberId, task, timeZone, now) {
    if (!task.dueAt) return;
    const startsAt = new Date(task.dueAt);
    const label = task.subtitle ? `${task.title} · ${task.subtitle}` : task.title;
    for (const minutes of task.metadata?.reminders ?? []) {
      const scheduledAt = new Date(startsAt.getTime() - minutes * 60_000);
      if (scheduledAt <= now) continue;
      await this.#notify(memberId, {
        category: 'appointment_reminder',
        priority: 'normal',
        title: 'Upcoming appointment',
        body: `${label} · ${weekdayName(startsAt, timeZone)} ${localTime(startsAt, timeZone)}`,
        scheduledAt,
        expiresAt: startsAt,
        sourceType: 'appointment',
        sourceRefId: task.id,
        idempotencyKey: `appt:${task.id}:${minutes}:${startsAt.getTime()}`,
      });
    }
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

  /* ── care team ─────────────────────────────────────────────────── */

  async #requireContact(memberId, contactId) {
    const [contact] = await this.shareRepo.getContactsByIds(memberId, [contactId]);
    if (!contact) throw notFound('Contact');
    return contact;
  }

  async listContacts(memberId) {
    return { items: await this.shareRepo.listContacts(memberId) };
  }

  async createContact(memberId, input) {
    return { contact: await this.shareRepo.createContact(memberId, input) };
  }

  async deleteContact(memberId, contactId) {
    if (!(await this.shareRepo.deleteContact(memberId, contactId))) throw notFound('Contact');
    return { id: contactId, deleted: true };
  }
}
