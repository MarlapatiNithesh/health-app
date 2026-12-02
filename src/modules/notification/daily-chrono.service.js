import { logger } from '../../logger.js';
import { DEFAULT_MISSED_DOSE, DEFAULT_SLEEP_SCHEDULE, ML_PER_GLASS } from '../../constants/vitals.js';
import { STOCK_STATUS, diffDaysYmd, evaluatePrescription } from '../../domain/medication.js';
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

    // 1. Auto-complete expired fixed prescriptions, then ensure today's doses & meal tasks exist in DB
    if (typeof this.medicationRepo.completeExpiredMedications === 'function') {
      const completedMeds = await this.medicationRepo.completeExpiredMedications(now, member.id).catch(() => []);
      for (const med of completedMeds) {
        const label = [med.name, med.dose].filter(Boolean).join(' ');
        const created = await this.notificationRepo.createNotification({
          memberId: member.id,
          category: 'medication_reminder',
          priority: 'normal',
          title: `Prescription completed: ${label}`,
          body: `Your prescribed medicine course for ${label} is complete. Reminders have stopped automatically.`,
          sourceType: 'clinical_record',
          sourceRefId: med.id,
          idempotencyKey: `course:${med.id}:completed`,
          metadata: { phase: 'course_completed', medicationId: med.id, medicationName: label },
        }).catch(() => null);
        if (created) {
          out.preReminders += 1;
          await this.notificationService?.enqueue?.(created.id).catch(() => {});
        }
      }
    }
    await this.medicationRepo.ensureDoses(member.id, today, today, tz);
    await this.taskRepo.ensureMealTasks(member.id, today, tz, mealWindows);

    // 2. Medication T-15m pre-reminders & scheduled-time trigger
    const medPref = typeof this.notificationRepo?.getPreferenceForCategory === 'function'
      ? await this.notificationRepo.getPreferenceForCategory(member.id, 'medication_reminder').catch(() => null)
      : null;
    const medNotifsEnabled = medPref?.is_enabled !== false;

    if (medNotifsEnabled) {
      const doses = await this.medicationRepo.listDoses(member.id, today);
      for (const dose of doses) {
        if (dose.status !== 'pending' || !dose.dueAt) continue;
        const snoozedUntil = dose.metadata?.snoozedUntil ? new Date(dose.metadata.snoozedUntil) : null;
        if (snoozedUntil && snoozedUntil > now) continue;

        const minsUntil = (new Date(dose.dueAt).getTime() - now.getTime()) / 60_000;
        if (preMins > 0 && minsUntil > 0 && minsUntil <= preMins) {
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
            metadata: { phase: 'pre_reminder', taskKind: 'medication', doseId: dose.id, preReminderMinutes: preMins },
          });
          if (created) out.preReminders += 1;
        }
      }

      // 2b. Prescription duration ending tomorrow, insufficient supply, and unconfirmed-duration prompts
      if (typeof this.medicationRepo.listMedications === 'function') {
        const [activeMeds, doseCounts] = await Promise.all([
          this.medicationRepo.listMedications(member.id, now).catch(() => []),
          typeof this.medicationRepo.getDoseCountsByMedication === 'function'
            ? this.medicationRepo.getDoseCountsByMedication(member.id, now, today).catch(() => new Map())
            : new Map(),
        ]);
        for (const med of activeMeds) {
          const counts = doseCounts.get(med.id) ?? null;
          const baseEval = evaluatePrescription(med, { takenDosesCount: counts?.taken ?? 0, timeZone: tz, now });
          let remainingDoses = baseEval.remainingScheduledDoses;
          if (counts && baseEval.courseType === 'fixed' && baseEval.endsOn) {
            const daysAfterToday = Math.max(0, diffDaysYmd(today, baseEval.endsOn) ?? 0);
            remainingDoses = Number(counts.todayPending ?? 0) + daysAfterToday * (med.details?.schedule?.length || 0);
          }
          const ev = evaluatePrescription(med, {
            remainingScheduledDoses: remainingDoses,
            takenDosesCount: counts?.taken ?? 0,
            timeZone: tz,
            now,
          });
          const label = [med.name, med.dose].filter(Boolean).join(' ');

          if (ev.endsTomorrow && !ev.continuationDecision && ev.continuationPrompt) {
            const created = await this.notificationRepo.createNotification({
              memberId: member.id,
              category: 'medication_reminder',
              priority: 'high',
              title: `Your medicine course ends tomorrow: ${label}`,
              body: ev.continuationPrompt.message,
              actionLabel: 'Review Course',
              sourceType: 'clinical_record',
              sourceRefId: med.id,
              idempotencyKey: `course:${med.id}:ending_tomorrow:${today}`,
              metadata: {
                phase: 'course_ending_tomorrow',
                medicationId: med.id,
                medicationName: label,
                options: ev.continuationPrompt.options,
              },
            }).catch(() => null);
            if (created) {
              out.preReminders += 1;
              await this.notificationService?.enqueue?.(created.id).catch(() => {});
            }
          }

          if (ev.stockStatus === STOCK_STATUS.INSUFFICIENT_FOR_COURSE) {
            const created = await this.notificationRepo.createNotification({
              memberId: member.id,
              category: 'medication_reminder',
              priority: 'high',
              title: `Insufficient medicine quantity: ${label}`,
              body: `Your supply (${ev.availableQuantity} ${med.details?.supply?.unit || 'units'}) may not cover the remaining ${ev.requiredRemainingQuantity} prescribed doses. Please check your remaining medicine.`,
              actionLabel: 'Check Supply',
              sourceType: 'clinical_record',
              sourceRefId: med.id,
              idempotencyKey: `course:${med.id}:insufficient:${today}`,
              metadata: {
                phase: 'insufficient_supply',
                medicationId: med.id,
                medicationName: label,
                availableQuantity: ev.availableQuantity,
                requiredRemainingQuantity: ev.requiredRemainingQuantity,
              },
            }).catch(() => null);
            if (created) {
              out.preReminders += 1;
              await this.notificationService?.enqueue?.(created.id).catch(() => {});
            }
          }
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
