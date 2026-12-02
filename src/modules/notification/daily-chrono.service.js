import { logger } from '../../logger.js';
import { DEFAULT_MISSED_DOSE, DEFAULT_SLEEP_SCHEDULE, ML_PER_GLASS } from '../../constants/vitals.js';
import { DEFAULT_HYDRATION, DEFAULT_MEAL_WINDOWS } from '../alarm/alarm.service.js';
import { localDate, localTime, toMinutes } from '../../util/time.js';

/**
 * Systematic Daily Chrono Scheduler (60s sweep):
 * 1. Materializes today's medication doses and meal tasks (breakfast/lunch/dinner) in member timezone.
 * 2. Dispatches T-15m pre-reminders for upcoming medicines and meals.
 * 3. Dispatches Sleep & Fasting Guard notifications at fastingStartsAt (21:30) and bedtime (22:30).
 * 4. Dispatches waking-hour hydration pacing reminders until daily water target is met.
 */
export class DailyChronoService {
  constructor({
    pool,
    medicationRepo,
    taskRepo,
    vitalsRepo,
    nutritionRepo,
    notificationRepo,
    nutritionService = null,
    notificationService = null,
    now = () => new Date(),
  }) {
    this.pool = pool;
    this.medicationRepo = medicationRepo;
    this.taskRepo = taskRepo;
    this.vitalsRepo = vitalsRepo;
    this.nutritionRepo = nutritionRepo;
    this.notificationRepo = notificationRepo;
    this.nutritionService = nutritionService;
    this.notificationService = notificationService;
    this.now = now;
  }

  async sweep() {
    const now = this.now();
    const { rows: members } = await this.pool.query(
      `SELECT m.id,
              COALESCE(NULLIF(m.timezone, ''), 'Asia/Kolkata') AS timezone,
              m.care_settings AS "careSettings",
              a.smart_chimes AS "smartChimes",
              a.meal_windows AS "mealWindows",
              a.hydration,
              a.sleep_schedule AS "sleepSchedule",
              a.pre_reminder_minutes AS "preReminderMinutes"
         FROM members m
         LEFT JOIN alarm_settings a ON a.member_id = m.id
        WHERE m.status = 'active'
        LIMIT 300`,
    );

    const stats = { members: members.length, preReminders: 0, sleepAlerts: 0, hydrationAlerts: 0, failures: 0 };

    for (const member of members) {
      try {
        const res = await this.processMember(member, now);
        stats.preReminders += res.preReminders;
        stats.sleepAlerts += res.sleepAlerts;
        stats.hydrationAlerts += res.hydrationAlerts;
      } catch (err) {
        stats.failures += 1;
        logger.error('[DailyChrono] member sweep failed', { memberId: member.id, err: err.message });
      }
    }

    return stats;
  }

  async processMember(member, now = this.now()) {
    const tz = member.timezone || 'Asia/Kolkata';
    const today = localDate(tz, now);
    const currentClock = localTime(now, tz);
    const nowMin = toMinutes(currentClock);
    const out = { preReminders: 0, sleepAlerts: 0, hydrationAlerts: 0 };

    // Merge defaults with saved alarm settings
    const { fastingStartsAt: savedFasting, ...savedMealWindows } = member.mealWindows ?? {};
    const mealWindows = { ...DEFAULT_MEAL_WINDOWS, ...savedMealWindows };
    const sleep = {
      ...DEFAULT_SLEEP_SCHEDULE,
      ...(savedFasting ? { fastingStartsAt: savedFasting } : {}),
      ...(member.sleepSchedule ?? {}),
    };
    const hydration = { ...DEFAULT_HYDRATION, ...(member.hydration ?? {}) };
    const preMins = member.preReminderMinutes ?? DEFAULT_MISSED_DOSE.preReminderMinutes;

    // 1. Ensure today's doses & meal tasks exist in DB
    await this.medicationRepo.ensureDoses(member.id, today, today, tz);
    await this.taskRepo.ensureMealTasks(member.id, today, tz, mealWindows);

    // 2. Medication T-15m pre-reminders
    if (preMins > 0) {
      const doses = await this.medicationRepo.listDoses(member.id, today);
      for (const dose of doses) {
        if (dose.status !== 'pending' || !dose.dueAt) continue;
        const snoozedUntil = dose.metadata?.snoozedUntil ? new Date(dose.metadata.snoozedUntil) : null;
        if (snoozedUntil && snoozedUntil > now) continue;

        const minsUntil = (new Date(dose.dueAt).getTime() - now.getTime()) / 60_000;
        if (minsUntil > 0 && minsUntil <= preMins) {
          const created = await this.notificationRepo.createNotification({
            memberId: member.id,
            category: 'medication_reminder',
            priority: 'normal',
            title: `Upcoming in ${Math.max(1, Math.ceil(minsUntil))}m: ${dose.title}`,
            body: dose.subtitle
              ? `${dose.subtitle} · Scheduled at ${localTime(dose.dueAt, tz)}`
              : `Scheduled at ${localTime(dose.dueAt, tz)} — keep water ready.`,
            sourceType: 'care_task',
            sourceRefId: dose.id,
            idempotencyKey: `dose:${dose.id}:pre`,
            metadata: { phase: 'pre_reminder', taskKind: 'medication', preReminderMinutes: preMins },
          });
          if (created) out.preReminders += 1;
        }
      }
    }

    // 3. Meal T-15m pre-reminders & not-taken meal patient alerts (with daily nutrition shortfall & disease pick)
    const dietDay = this.nutritionService ? await this.nutritionService.getDay(member.id, today).catch(() => null) : null;
    const dp = dietDay?.dietPlan;
    const targetKcal = dietDay?.energy?.targetKcal;
    const leftKcal = dp?.shortfall?.caloriesLeft;
    const leftPro = dp?.shortfall?.proteinLeftG;
    const safePick = dp?.recommendedFoods?.[0] ? ` Try: ${dp.recommendedFoods[0]}.` : '';
    const dietCue = targetKcal && leftKcal != null
      ? ` Still need ${leftKcal} kcal${leftPro != null ? ` & ${leftPro}g protein` : ''} today.${safePick}`
      : safePick;

    const pendingMeals = await this.taskRepo.listPendingMealsForDate(member.id, today);
    for (const meal of pendingMeals) {
      if (!meal.dueAt) continue;
      const snoozedUntil = meal.metadata?.snoozedUntil ? new Date(meal.metadata.snoozedUntil) : null;
      if (snoozedUntil && snoozedUntil > now) continue;

      const mealType = meal.metadata?.mealType || 'meal';
      const mealTitle = mealType === 'snack' ? 'Evening Snack' : meal.title;
      const slotPlan = dp?.mealSchedule?.find((s) => s.mealType === mealType);
      const slotCue = slotPlan?.targetCalories
        ? ` Target ~${slotPlan.targetCalories} kcal (${slotPlan.macroTargets?.proteinG ?? 0}g protein).`
        : '';

      const mealPreMins = meal.metadata?.reminderMinutesBefore ?? preMins;
      const minsUntil = (new Date(meal.dueAt).getTime() - now.getTime()) / 60_000;
      const minsOverdue = -minsUntil;

      if (mealPreMins > 0 && minsUntil > 0 && minsUntil <= mealPreMins) {
        const created = await this.notificationRepo.createNotification({
          memberId: member.id,
          category: 'nutrition_reminder',
          priority: 'normal',
          title: `Upcoming ${mealTitle} in ${Math.max(1, Math.ceil(minsUntil))}m`,
          body: `Scheduled at ${localTime(meal.dueAt, tz)}.${slotCue}${dietCue || ' Prepare a balanced meal.'}`,
          actionLabel: 'Log Meal',
          deepLink: 'health://goals/nutrition',
          sourceType: 'care_task',
          sourceRefId: meal.id,
          idempotencyKey: `meal:${meal.id}:pre`,
          metadata: { phase: 'pre_reminder', taskKind: 'meal', mealType },
        });
        if (created) {
          out.preReminders += 1;
          await this.notificationService?.enqueue?.(created.id).catch(() => {});
        }
      } else if (minsOverdue >= 30 && minsOverdue <= 240) {
        const slot = Math.floor(minsOverdue / 30);
        const created = await this.notificationRepo.createNotification({
          memberId: member.id,
          category: 'nutrition_reminder',
          priority: 'high',
          title: `🍽️ ${mealTitle} not logged yet${slot > 1 ? ` (Reminder #${slot})` : ''}`,
          body: `You haven't logged ${mealTitle} (${Math.round(minsOverdue)}m past ${localTime(meal.dueAt, tz)}).${slotCue}${dietCue || ' Log what you ate to stop 30-min reminders.'}`,
          actionLabel: 'Log Meal',
          deepLink: 'health://goals/nutrition',
          sourceType: 'care_task',
          sourceRefId: meal.id,
          idempotencyKey: `meal:${meal.id}:missed_30m:${slot}`,
          metadata: { phase: 'patient_missed_meal', taskKind: 'meal', mealType, repeatSlot: slot },
        });
        if (created) {
          out.preReminders += 1;
          await this.notificationService?.enqueue?.(created.id).catch(() => {});
        }
      }
    }

    // 3b. Daily nutrition targets/shortfall + disease-specific food rules
    if (this.notificationService?.evaluateDiseaseDietAlerts) {
      await this.notificationService.evaluateDiseaseDietAlerts(member.id, now).catch(() => {});
    }

    // 4. Sleep & Fasting Schedule
    if (sleep.enabled !== false && nowMin !== null) {
      const fastingMin = toMinutes(sleep.fastingStartsAt);
      const bedtimeMin = toMinutes(sleep.bedtime);

      if (fastingMin !== null && nowMin >= fastingMin && nowMin <= fastingMin + 5) {
        const created = await this.notificationRepo.createNotification({
          memberId: member.id,
          category: 'sleep_guard',
          priority: 'normal',
          title: '🌙 Fasting & Rest Window Started',
          body: `Eating window closed at ${sleep.fastingStartsAt}. Non-urgent hydration/step prompts are paused until ${sleep.wakeTime}.`,
          sourceType: 'sleep_guard',
          idempotencyKey: `sleep:fasting:${member.id}:${today}`,
          metadata: { tier: 4, stream: 'stream4_sleep_guard', phase: 'fasting_start' },
        });
        if (created) out.sleepAlerts += 1;
      }

      if (bedtimeMin !== null && nowMin >= bedtimeMin && nowMin <= bedtimeMin + 5) {
        const created = await this.notificationRepo.createNotification({
          memberId: member.id,
          category: 'sleep_guard',
          priority: 'low',
          title: '🛌 Time to Wind Down for Sleep',
          body: `Bedtime (${sleep.bedtime}) reached. Aim for 7–8 hours of restorative sleep until ${sleep.wakeTime}.`,
          sourceType: 'sleep_guard',
          idempotencyKey: `sleep:bedtime:${member.id}:${today}`,
          metadata: { tier: 4, stream: 'stream4_sleep_guard', phase: 'bedtime' },
        });
        if (created) out.sleepAlerts += 1;
      }
    }

    // 5. Hydration Pacing (Waking hours only, suppressed past fastingStartsAt)
    if (hydration.enabled && nowMin !== null) {
      const fromMin = toMinutes(hydration.from);
      const toMin = toMinutes(hydration.to);
      const fastingMin = toMinutes(sleep.fastingStartsAt);
      const effectiveEnd = fastingMin != null && toMin != null ? Math.min(toMin, fastingMin) : toMin;

      if (fromMin != null && effectiveEnd != null && nowMin >= fromMin && nowMin < effectiveEnd) {
        const interval = Math.max(30, Number(hydration.everyMinutes) || 90);
        const elapsed = nowMin - fromMin;
        const slot = Math.floor(elapsed / interval);
        // Fire only inside the first 5 minutes of each interval slot
        if (elapsed % interval <= 5) {
          const [totals, targetGlasses] = await Promise.all([
            this.vitalsRepo.getDayTotalsForMetrics(member.id, today, ['hydration']),
            this.nutritionRepo.getWaterTargetGlasses(member.id),
          ]);
          const glasses = (totals.hydration ?? 0) / ML_PER_GLASS;
          const target = targetGlasses ?? 8;
          if (glasses < target) {
            const created = await this.notificationRepo.createNotification({
              memberId: member.id,
              category: 'hydration_reminder',
              priority: 'normal',
              title: '💧 Time for a Glass of Water',
              body: `${Math.round(glasses * 10) / 10} of ${target} glasses logged today. Stay hydrated!`,
              actionLabel: 'Log Water',
              deepLink: 'health://goals/water',
              sourceType: 'hydration_pacing',
              idempotencyKey: `hydration:${member.id}:${today}:${slot}`,
              metadata: { tier: 2, stream: 'stream2_circadian', glasses, target },
            });
            if (created) out.hydrationAlerts += 1;
          }
        }
      }
    }

    return out;
  }
}
