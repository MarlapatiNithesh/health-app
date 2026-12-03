import { REFILL_ALERT_DAYS } from '../constants/care.js';
import { addDays, localDate, localTime } from '../util/time.js';

const isPositiveNumber = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;
const isNonNegativeNumber = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export const COURSE_STATUS = Object.freeze({
  ACTIVE: 'ACTIVE',
  ENDING_SOON: 'ENDING_SOON',
  COMPLETED: 'COMPLETED',
  EXPIRED: 'EXPIRED',
  STOPPED: 'STOPPED',
});

export const STOCK_STATUS = Object.freeze({
  SUFFICIENT: 'SUFFICIENT',
  INSUFFICIENT_FOR_COURSE: 'INSUFFICIENT_FOR_COURSE',
  COURSE_ENDING_SOON: 'COURSE_ENDING_SOON',
  COURSE_COMPLETED: 'COURSE_COMPLETED',
  RUNNING_LOW: 'RUNNING_LOW',
  DURATION_UNCONFIRMED: 'DURATION_UNCONFIRMED',
  UNTRACKED: 'UNTRACKED',
});

/** Calendar day difference (b - a) between two YYYY-MM-DD strings. */
export function diffDaysYmd(fromYmd, toYmd) {
  if (!fromYmd || !toYmd) return null;
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

/** Counts doses scheduled at or after `now` for calendar day `today` in `timeZone`. */
function countRemainingSlotsToday(schedule, now, timeZone) {
  if (!Array.isArray(schedule) || schedule.length === 0) return 0;
  const currentClock = localTime(now, timeZone || 'UTC');
  let count = 0;
  for (const entry of schedule) {
    const t = String(entry?.time || '');
    if (/^\d{2}:\d{2}$/.test(t) && t >= currentClock) count += 1;
  }
  return count;
}

export function supplyInfo(details, row = null) {
  const schedule = Array.isArray(details?.schedule) ? details.schedule : [];
  const rowRem = row && isNonNegativeNumber(row.remainingUnits) ? row.remainingUnits : null;
  const remaining = isNonNegativeNumber(details?.supply?.remaining) ? details.supply.remaining : rowRem;
  const perDose = isPositiveNumber(details?.supply?.perDose) ? details.supply.perDose : 1;
  const perDay = perDose * schedule.length;
  const unitsPerPack = isPositiveNumber(details?.supply?.unitsPerPack)
    ? details.supply.unitsPerPack
    : (row && isPositiveNumber(row.unitsPerPack) ? row.unitsPerPack : null);
  const prescribedQuantity = isPositiveNumber(details?.prescription?.prescribedQuantity)
    ? details.prescription.prescribedQuantity
    : (row && isPositiveNumber(row.prescribedQuantity) ? row.prescribedQuantity : null);
  return {
    remaining,
    unitsPerPack,
    prescribedQuantity,
    perDose,
    unit: details?.supply?.unit ?? row?.unitLabel ?? null,
    daysLeft: remaining != null && perDay > 0 ? Math.floor(remaining / perDay) : null,
  };
}

/**
 * Authoritative prescription & supply state calculator.
 * Separates course-ending-soon, insufficient-for-course, running-low (ongoing),
 * unconfirmed duration, and completed/expired prescriptions without arbitrary thresholds.
 */
export function evaluatePrescription(
  row,
  {
    remainingScheduledDoses = null,
    takenDosesCount = null,
    timeZone = 'UTC',
    now = new Date(),
  } = {},
) {
  const details = row?.details ?? {};
  const prescription = details.prescription ?? {};
  const schedule = Array.isArray(details.schedule) ? details.schedule : [];
  const supply = supplyInfo(details);
  const frequencyPerDay = schedule.length;
  const perDose = supply.perDose;
  const perDayQuantity = frequencyPerDay * perDose;
  const tracksStock = details.noCount !== true;
  const availableQuantity = tracksStock ? supply.remaining : null;

  const today = localDate(timeZone, now);
  const startedOn = prescription.startedOn
    || (row?.startAt ? localDate(timeZone, new Date(row.startAt)) : null);
  const endsOn = row?.endAt
    ? (prescription.endsOn || localDate(timeZone, new Date(row.endAt)))
    : (prescription.endsOn || null);

  const rawDuration = isPositiveNumber(prescription.durationDays)
    ? Math.round(prescription.durationDays)
    : (startedOn && endsOn ? Math.max(1, (diffDaysYmd(startedOn, endsOn) ?? 0) + 1) : null);

  const rowStatus = String(row?.status || 'active').toLowerCase();
  const isStopped = rowStatus === 'stopped';
  const endAtDate = row?.endAt ? new Date(row.endAt) : null;
  const calendarDaysToEnd = endsOn ? diffDaysYmd(today, endsOn) : null;
  const isExpiredByTime = Boolean(endAtDate && endAtDate <= now) || (calendarDaysToEnd != null && calendarDaysToEnd < 0);
  const isCompletedStatus = rowStatus === 'completed' || rowStatus === 'expired';

  // Remaining calendar days inclusive of today when active on fixed prescription
  const courseDaysRemaining = endsOn
    ? (isExpiredByTime || isCompletedStatus ? 0 : Math.max(1, (calendarDaysToEnd ?? 0) + 1))
    : null;
  const courseDaysLeft = row?.endAt
    ? (isExpiredByTime || isCompletedStatus ? 0 : Math.max(0, Math.ceil((new Date(row.endAt) - now) / 86_400_000)))
    : null;

  const endsTomorrow = Boolean(!isStopped && !isCompletedStatus && !isExpiredByTime && calendarDaysToEnd === 1);
  const endsToday = Boolean(!isStopped && !isCompletedStatus && !isExpiredByTime && calendarDaysToEnd === 0);

  // Estimate remaining scheduled doses if caller did not pass exact DB pending dose count
  let estRemainingDoses = remainingScheduledDoses;
  if (estRemainingDoses == null && !isStopped && !isExpiredByTime && !isCompletedStatus && endsOn && frequencyPerDay > 0) {
    const todaySlotsLeft = endsOn >= today ? countRemainingSlotsToday(schedule, now, timeZone) : 0;
    const fullFutureDays = Math.max(0, calendarDaysToEnd ?? 0);
    estRemainingDoses = todaySlotsLeft + (fullFutureDays * frequencyPerDay);
  }

  const allDosesCompletedOnFinalDay = Boolean(
    endsToday && remainingScheduledDoses != null && remainingScheduledDoses === 0 && (takenDosesCount ?? 0) > 0,
  );
  const isCompleted = !isStopped && (isCompletedStatus || isExpiredByTime || allDosesCompletedOnFinalDay);

  const totalPrescribedDoses = rawDuration != null && frequencyPerDay > 0
    ? rawDuration * frequencyPerDay
    : null;
  const totalPrescribedQuantity = isNonNegativeNumber(prescription.prescribedQuantity)
    ? prescription.prescribedQuantity
    : (totalPrescribedDoses != null ? totalPrescribedDoses * perDose : null);

  const requiredRemainingQuantity = estRemainingDoses != null ? estRemainingDoses * perDose : null;
  const expectedConsumption = takenDosesCount != null ? takenDosesCount * perDose : null;
  const shortageQuantity = (
    availableQuantity != null && requiredRemainingQuantity != null && availableQuantity < requiredRemainingQuantity
  )
    ? Math.max(0, requiredRemainingQuantity - availableQuantity)
    : 0;

  const courseType = endsOn
    ? 'fixed'
    : (prescription.courseType === 'ongoing' ? 'ongoing' : 'unconfirmed');
  const durationConfirmed = Boolean(
    prescription.durationConfirmed || endsOn || prescription.courseType === 'ongoing',
  );
  const needsDurationConfirmation = !isStopped && !isCompleted && !durationConfirmed;

  let courseStatus = COURSE_STATUS.ACTIVE;
  if (isStopped) courseStatus = COURSE_STATUS.STOPPED;
  else if (isCompleted) courseStatus = rowStatus === 'expired' ? COURSE_STATUS.EXPIRED : COURSE_STATUS.COMPLETED;
  else if (endsTomorrow || endsToday || (courseDaysRemaining != null && courseDaysRemaining <= 2)) {
    courseStatus = COURSE_STATUS.ENDING_SOON;
  }

  let stockStatus = STOCK_STATUS.SUFFICIENT;
  let statusMessage = null;

  if (!tracksStock) {
    stockStatus = isCompleted ? STOCK_STATUS.COURSE_COMPLETED : STOCK_STATUS.UNTRACKED;
  } else if (isStopped || isCompleted) {
    stockStatus = STOCK_STATUS.COURSE_COMPLETED;
    statusMessage = 'Your prescribed medicine course is complete.';
  } else if (courseType === 'fixed') {
    if (shortageQuantity > 0) {
      stockStatus = STOCK_STATUS.INSUFFICIENT_FOR_COURSE;
      statusMessage = 'Your medicine supply may not be sufficient to complete your prescribed course. Please check your remaining medicine.';
    } else if (courseStatus === COURSE_STATUS.ENDING_SOON) {
      stockStatus = STOCK_STATUS.COURSE_ENDING_SOON;
      const dayLabel = courseDaysRemaining === 1 ? '1 day remaining' : `${courseDaysRemaining} days remaining`;
      statusMessage = `Your prescribed medicine course is ending soon. You have ${dayLabel}.`;
    } else {
      stockStatus = STOCK_STATUS.SUFFICIENT;
    }
  } else {
    // Ongoing or unconfirmed duration: judge supply strictly by daily usage (never arbitrary tablet thresholds)
    if (availableQuantity != null && perDayQuantity > 0 && supply.daysLeft != null && supply.daysLeft <= REFILL_ALERT_DAYS) {
      stockStatus = STOCK_STATUS.RUNNING_LOW;
      statusMessage = needsDurationConfirmation
        ? 'Please confirm your prescription duration and check your remaining medicine.'
        : `Supply estimated for ${supply.daysLeft} ${supply.daysLeft === 1 ? 'day' : 'days'} at your current schedule.`;
    } else if (needsDurationConfirmation) {
      stockStatus = STOCK_STATUS.DURATION_UNCONFIRMED;
      statusMessage = 'Please confirm how many days this medicine is prescribed or if it is ongoing.';
    }
  }

  const continuationDecision = prescription.continuationDecision ?? null;
  const needsContinuationPrompt = Boolean(
    !isStopped && !isCompleted && endsTomorrow && !continuationDecision,
  );
  const continuationPrompt = (endsTomorrow || (endsToday && !isCompleted)) && !continuationDecision
    ? {
        title: 'Your medicine course ends tomorrow',
        message: rawDuration
          ? `Your medicine course is scheduled to finish ${endsTomorrow ? 'tomorrow' : 'today'}. Do you need to continue this medication, or has your doctor advised you to stop after ${rawDuration} days?`
          : `Your medicine course is scheduled to finish ${endsTomorrow ? 'tomorrow' : 'today'}. Do you need to continue this medication, or has your doctor advised you to stop?`,
        options: [
          { key: 'end_as_prescribed', label: 'My course ends as prescribed.' },
          { key: 'doctor_advised_continue', label: 'My doctor advised me to continue.' },
          { key: 'consult_doctor', label: 'I need to consult my doctor.' },
        ],
      }
    : null;

  return {
    courseType,
    courseStatus,
    stockStatus,
    durationDays: rawDuration,
    durationConfirmed,
    needsDurationConfirmation,
    frequencyPerDay,
    perDose,
    perDayQuantity,
    startedOn,
    endsOn,
    courseDaysLeft,
    courseDaysRemaining,
    endsTomorrow,
    endsToday,
    isExpired: isCompleted,
    totalPrescribedDoses,
    totalPrescribedQuantity,
    remainingScheduledDoses: estRemainingDoses,
    requiredRemainingQuantity,
    availableQuantity,
    expectedConsumption,
    shortageQuantity,
    coveredDays: availableQuantity != null && perDayQuantity > 0 ? Math.floor(availableQuantity / perDayQuantity) : null,
    reminderEligible: !isStopped && !isCompleted,
    needsLowStockWarning: stockStatus === STOCK_STATUS.INSUFFICIENT_FOR_COURSE || stockStatus === STOCK_STATUS.RUNNING_LOW,
    needsInsufficientWarning: stockStatus === STOCK_STATUS.INSUFFICIENT_FOR_COURSE,
    needsEndingSoonNotice: stockStatus === STOCK_STATUS.COURSE_ENDING_SOON,
    needsContinuationPrompt,
    continuationDecision,
    continuationPrompt,
    renewalHistory: Array.isArray(prescription.renewalHistory) ? prescription.renewalHistory : [],
    statusMessage,
  };
}

export const medicationLabel = (row) => [row.name, row.dose].filter(Boolean).join(' ');

export function medicationDto(row, {
  refillRequested = false,
  now = new Date(),
  timeZone = 'UTC',
  remainingScheduledDoses = null,
  takenDosesCount = null,
} = {}) {
  const details = row.details ?? {};
  const evaluation = evaluatePrescription(row, {
    remainingScheduledDoses,
    takenDosesCount,
    timeZone,
    now,
  });
  return {
    id: row.id,
    name: row.name,
    dose: row.dose ?? null,
    frequency: row.frequency ?? null,
    route: row.route ?? null,
    status: row.status ?? 'active',
    label: medicationLabel(row),
    purpose: details.purpose ?? null,
    schedule: Array.isArray(details.schedule) ? details.schedule : [],
    supply: supplyInfo(details, row),
    tracksStock: details.noCount !== true, // drops, syrups and creams are not counted in tablets
    refillRequested,
    startedAt: row.startAt ?? null,
    startedOn: evaluation.startedOn,
    endsOn: evaluation.endsOn, // a short course ends by itself
    durationDays: evaluation.durationDays,
    courseDaysLeft: evaluation.courseDaysLeft,
    prescription: evaluation,
  };
}

export function daysLeftPhrase(daysLeft) {
  if (daysLeft <= 0) return 'today';
  return daysLeft === 1 ? 'in 1 day' : `in ${daysLeft} days`;
}

// A dose row stays `pending` in storage; whether it reads as upcoming, due or
// snoozed is a function of the clock, so nothing has to flip statuses over time.
export function doseDto(task, { timeZone, now }) {
  const dueAt = new Date(task.dueAt);
  const snoozedUntil = task.metadata?.snoozedUntil ? new Date(task.metadata.snoozedUntil) : null;

  let status;
  if (task.status === 'done') status = 'taken';
  else if (task.status === 'skipped') status = 'skipped';
  else if (snoozedUntil && snoozedUntil > now) status = 'snoozed';
  else status = dueAt > now ? 'upcoming' : 'due';

  return {
    id: task.id,
    medicationId: task.metadata?.medicationId ?? null,
    name: task.title,
    note: task.subtitle ?? null,
    time: localTime(dueAt, timeZone),
    dueAt,
    status,
    takenAt: status === 'taken' ? task.completedAt : null,
    takenTime: status === 'taken' && task.completedAt ? localTime(task.completedAt, timeZone) : null,
    snoozedUntil: status === 'snoozed' ? snoozedUntil : null,
    minutesOverdue: status === 'due' ? Math.floor((now.getTime() - dueAt.getTime()) / 60000) : 0,
  };
}
