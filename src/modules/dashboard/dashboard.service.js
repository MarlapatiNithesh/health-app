import { ApplicationError } from '../../errors/application-error.js';
import { ML_PER_GLASS } from '../../constants/vitals.js';
import { evaluatePlan, planMetrics } from '../../domain/daily-plan.js';
import { doseDto } from '../../domain/medication.js';
import { addDays, localDate, weekdayShort } from '../../util/time.js';

const SUBTITLES = { diabetes: 'diabetes', hypertension: 'high blood pressure' };
const STATUS_LABELS = {
  done: 'Done', missing: 'Missing', pending: '', due: 'Due', upcoming: '', snoozed: 'Snoozed', skipped: 'Skipped',
};

const agoText = (minutes) => (minutes < 60
  ? `${minutes} minutes ago`
  : `${Math.floor(minutes / 60)} hour${Math.floor(minutes / 60) === 1 ? '' : 's'} ago`);

/**
 * Aggregates the "Today" dashboard. Doses, refill alerts and the next
 * appointment come from CareService, and plan items from the readings, so Today,
 * Care and Vitals can never disagree.
 */
export class DashboardService {
  constructor({ taskRepo, medicationRepo, medicationService, appointmentService, vitalsRepo, settingsService, now = () => new Date() }) {
    this.taskRepo = taskRepo;
    this.medicationRepo = medicationRepo;
    this.medicationService = medicationService;
    this.appointmentService = appointmentService;
    this.vitalsRepo = vitalsRepo;
    this.settings = settingsService;
    this.now = now;
  }

  async getToday(memberId) {
    const { timeZone, settings, conditionKeys } = await this.settings.load(memberId);
    const now = this.now();
    const date = localDate(timeZone, now);

    await this.medicationService.ensureDoses(memberId, date, date, timeZone);

    const weekStart = addDays(date, -6);
    const metrics = [...new Set([...planMetrics(settings.dailyPlan), 'active_minutes'])];
    const [
      tasks,
      readings,
      totals,
      weeklyAll,
      refillAlerts,
      nextAppointment,
      nutritionDay,
      adherence,
      heartRate,
      enabledMetrics,
    ] = await Promise.all([
      this.taskRepo.listTasksForDate(memberId, date),
      this.vitalsRepo.getPlanState(memberId, metrics, date),
      this.vitalsRepo.getDayTotalsForMetrics(memberId, date, ['steps', 'hydration', 'calories', 'distance', 'sleep', 'active_minutes']),
      this.vitalsRepo.getDailyTotalsByMetrics
        ? this.vitalsRepo.getDailyTotalsByMetrics(memberId, weekStart, date, ['steps', 'calories', 'distance', 'hydration'])
        : Promise.all([
            this.vitalsRepo.getDailyTotals(memberId, weekStart, date, 'steps'),
            this.vitalsRepo.getDailyTotals(memberId, weekStart, date, 'calories'),
            this.vitalsRepo.getDailyTotals(memberId, weekStart, date, 'distance'),
            this.vitalsRepo.getDailyTotals(memberId, weekStart, date, 'hydration'),
          ]).then(([steps, calories, distance, hydration]) => new Map([['steps', steps], ['calories', calories], ['distance', distance], ['hydration', hydration]])),
      this.medicationService.getRefillAlerts(memberId, timeZone),
      this.appointmentService.getNextAppointment(memberId, timeZone),
      this.nutritionService ? this.nutritionService.getDay(memberId, date) : null,
      this.medicationRepo.getAdherence(memberId, weekStart, now),
      this.vitalsRepo.getLatest(memberId, ['heart_rate', 'resting_heart_rate'], { source: 'any' }),
      this.vitalsRepo.getPhoneHealthAccess(memberId),
    ]);
    const weeklySteps = weeklyAll.get('steps') ?? new Map();
    const weeklyCalories = weeklyAll.get('calories') ?? new Map();
    const weeklyDistance = weeklyAll.get('distance') ?? new Map();
    const weeklyHydration = weeklyAll.get('hydration') ?? new Map();

    const doses = tasks.filter((t) => t.kind === 'medication').map((t) => doseDto(t, { timeZone, now }));
    const planItems = evaluatePlan(settings.dailyPlan, readings, { now, timeZone });
    const otherTasks = tasks.filter((t) => t.kind === 'metric_log' || t.kind === 'activity');

    const essentials = [
      ...doses.map((dose) => this.#doseItem(dose)),
      ...planItems.map((item) => this.#planItem(item)),
      ...otherTasks.map((task) => this.#storedTaskItem(task, readings)),
    ].sort((a, b) => a.sortKey.localeCompare(b.sortKey)).map(({ sortKey, ...item }) => item);

    const needsAttention = [
      ...doses.filter((d) => d.status === 'due').map((d) => this.#dueDoseAttention(d)),
      ...planItems.filter((item) => item.attention).map((item) => ({
        id: item.id,
        kind: item.kind,
        title: item.attention.title,
        subtitle: item.attention.subtitle,
        status: 'missing',
        priority: 'high',
        actionLabel: item.attention.actionLabel,
        action: item.action,
      })),
      ...otherTasks
        .filter((t) => t.priority === 'high' && ['pending', 'missing'].includes(t.status))
        .map((t) => ({
          id: t.id, kind: t.kind, title: t.title, subtitle: t.subtitle, status: t.status,
          priority: 'high', actionLabel: t.actionLabel, action: null,
        })),
    ];

    const stepsGoal = Number(settings?.goals?.steps) > 0 ? Number(settings.goals.steps) : 8000;
    const weeklyDays = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const day = addDays(date, -offset);
      const daySteps = Math.round(weeklySteps.get(day) ?? 0);
      const rawCal = Math.round(weeklyCalories.get(day) ?? 0);
      const rawDist = Math.round(weeklyDistance.get(day) ?? 0);
      // only what the phone measured: nothing is worked out from the steps
      const dayCal = rawCal;
      const dayDist = rawDist;
      weeklyDays.push({
        date: day,
        weekday: offset === 0 ? 'Today' : weekdayShort(new Date(`${day}T12:00:00Z`), 'UTC'),
        steps: daySteps,
        calories: dayCal,
        distanceMeters: dayDist,
        waterGlasses: Math.round((weeklyHydration.get(day) ?? 0) / ML_PER_GLASS),
        goalPercent: Math.min(100, Math.round((100 * daySteps) / stepsGoal)),
        isToday: offset === 0,
      });
    }
    const totalWeeklySteps = weeklyDays.reduce((sum, d) => sum + d.steps, 0);
    const activeDays = weeklyDays.filter((d) => d.steps > 0).length;
    const daysMetGoal = weeklyDays.filter((d) => d.steps >= stepsGoal).length;
    const avgWeeklySteps = activeDays > 0 ? Math.round(totalWeeklySteps / activeDays) : 0;
    const latestHr = heartRate.get('heart_rate') ?? heartRate.get('resting_heart_rate');

    const liveSteps = Math.round(totals.steps ?? 0);
    const liveActiveMins = Math.round(totals.active_minutes ?? 0);
    const calculatedCalories = Math.round(totals.calories ?? 0);
    const calculatedDistance = Math.round(totals.distance ?? 0);

    const keyLabels = conditionKeys.map((key) => SUBTITLES[key]);
    return {
      date,
      carePlan: {
        title: 'Alerts and daily goals',
        subtitle: keyLabels.length
          ? `Your essentials for living well with ${keyLabels.join(' and ')}.`
          : 'Your essentials for living well today.',
        conditions: conditionKeys,
      },
      needsAttention: {
        count: needsAttention.length,
        priority: needsAttention.length ? 'High priority' : null,
        items: needsAttention,
      },
      essentials: {
        done: essentials.filter((item) => item.status === 'done').length,
        total: essentials.length,
        items: essentials,
      },
      refill: this.#refillDto(refillAlerts),
      appointment: nextAppointment ? this.#appointmentDto(nextAppointment) : null,
      recentActivity: {
        steps: liveSteps,
        water: Math.round((totals.hydration ?? 0) / ML_PER_GLASS),
        calories: calculatedCalories,
        distanceMeters: calculatedDistance,
        sleepMinutes: Math.round(totals.sleep ?? 0),
        activeMinutes: liveActiveMins,
      },
      weeklyProgress: {
        adherencePercent: adherence.total > 0 ? Math.round((adherence.taken / adherence.total) * 100) : null,
        dosesTaken: adherence.taken,
        dosesScheduled: adherence.total,
        windowDays: 7,
        stepsGoal,
        totalSteps: totalWeeklySteps,
        avgSteps: avgWeeklySteps,
        activeDays,
        daysMetGoal,
        days: weeklyDays,
      },
      heartRate: latestHr ? { bpm: Math.round(latestHr.value), at: latestHr.recordedAt } : null,
      healthAccess: { enabledMetrics },
      nutrition: nutritionDay && {
        energy: nutritionDay.energy,
        water: nutritionDay.water,
        meals: nutritionDay.sections.map(({ mealType, calories, meals }) => ({ mealType, calories, logged: meals.length, titles: meals.map((m) => m.title) })),
      },
    };
  }

  async markTask(memberId, taskId, status) {
    const normStatus = status === 'completed' ? 'done' : status;
    if (!['done', 'skipped', 'pending', 'snoozed'].includes(normStatus)) {
      throw new ApplicationError('Invalid status', 400, 'validation_error');
    }
    const existing = await this.taskRepo.getTask(memberId, taskId);
    if (!existing) throw new ApplicationError('Task not found', 404, 'not_found');

    if (normStatus === 'snoozed' && existing.kind === 'medication') {
      await this.medicationService.snoozeDose(memberId, taskId, { minutes: 15 });
      return { id: taskId, kind: 'medication', status: 'snoozed' };
    }

    // Marking a dose taken must also draw down the medication supply.
    if (existing.kind === 'medication' && normStatus === 'done') {
      await this.medicationService.takeDose(memberId, taskId);
      return { id: taskId, kind: 'medication', status: 'done' };
    }
    const task = await this.taskRepo.markStatus(memberId, taskId, normStatus);
    return { id: task.id, kind: task.kind, status: task.status };
  }

  #doseItem(dose) {
    const status = dose.status === 'taken' ? 'done' : dose.status;
    return {
      id: dose.id,
      kind: 'medication',
      title: dose.name,
      subtitle: dose.note,
      status,
      statusLabel: status === 'upcoming' ? `At ${dose.time}` : STATUS_LABELS[status] ?? '',
      time: dose.time,
      medicationId: dose.medicationId,
      action: status === 'done' || status === 'skipped' ? null : { type: 'take_dose', doseId: dose.id },
      sortKey: dose.time,
    };
  }

  #dueDoseAttention(dose) {
    return {
      id: dose.id,
      kind: 'medication',
      isMed: true,
      title: `${dose.name} is due`,
      subtitle: `Scheduled ${dose.time} · ${agoText(dose.minutesOverdue)}`,
      status: 'pending',
      priority: 'high',
      time: dose.time,
      minutesOverdue: dose.minutesOverdue,
      medicationId: dose.medicationId,
      actionLabel: 'Take',
      action: { type: 'take_dose', doseId: dose.id },
    };
  }

  #planItem(item) {
    return {
      id: item.id,
      kind: item.kind,
      title: item.title,
      subtitle: item.subtitle,
      status: item.status,
      statusLabel: item.progress
        ? `${item.progress.current} of ${item.progress.target} ${item.progress.unit ?? ''}`.trim()
        : STATUS_LABELS[item.status] ?? '',
      progress: item.progress ?? null,
      action: item.status === 'done' ? null : item.action,
      sortKey: item.kind === 'metric_log' ? '08:30' : '12:00',
    };
  }

  #storedTaskItem(task, readings) {
    const metric = task.metadata?.metric;
    const total = metric ? Math.round(readings.get(metric)?.todayTotal ?? 0) : Number(task.progressCurrent ?? 0);
    const target = task.progressTarget != null ? Number(task.progressTarget) : null;
    const done = task.status === 'done' || (target != null && total >= target);
    return {
      id: task.id,
      kind: task.kind,
      title: task.title,
      subtitle: task.subtitle,
      status: done ? 'done' : task.status === 'missing' ? 'missing' : 'pending',
      statusLabel: target != null ? `${total} of ${target} ${task.progressUnit ?? ''}`.trim() : done ? 'Done' : '',
      progress: target != null ? { current: total, target, unit: task.progressUnit } : null,
      action: null,
      sortKey: '12:30',
    };
  }

  #refillDto(alerts) {
    if (alerts.length === 0) return null;
    const label = (alert) => [alert.name, alert.dose].filter(Boolean).join(' ');
    const medicineName = `${alerts.map(label).join(' & ')} critical stock`;
    return {
      title: 'Pharmacy Refill',
      summary: `${alerts.map(label).join(' & ')} supply low`,
      medicineName,
      daysLeft: Math.min(...alerts.map((a) => a.daysLeft)),
      remaining: alerts.reduce((acc, a) => Math.min(acc, a.remaining ?? 3), 3),
      requested: alerts.every((a) => a.requested),
      actionLabel: 'Reorder 1-tap',
      items: alerts.map((a) => ({
        medicationId: a.medicationId, name: a.name, dose: a.dose, daysLeft: a.daysLeft, requested: a.requested,
      })),
    };
  }

  #appointmentDto(appointment) {
    return {
      id: appointment.id,
      doctorName: appointment.title,
      provider: appointment.title,
      specialty: appointment.subtitle || appointment.metadata?.specialty || null,
      contactId: appointment.contact?.id ?? appointment.metadata?.contactId ?? null,
      at: appointment.startsAt || appointment.dueAt,
      month: appointment.month,
      day: appointment.day,
      weekday: appointment.weekday,
      time: appointment.time || appointment.metadata?.time || null,
      timeLabel: appointment.timeLabel || [appointment.weekday, appointment.day, appointment.month].filter(Boolean).join(' ') + (appointment.time ? ` · ${appointment.time}` : ''),
      booked: appointment.booked !== false,
      actionLabel: 'Send summary',
    };
  }
}
