import { localTime } from '../util/time.js';

const isPositiveNumber = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;

export function supplyInfo(details) {
  const schedule = Array.isArray(details?.schedule) ? details.schedule : [];
  const remaining = typeof details?.supply?.remaining === 'number' ? details.supply.remaining : null;
  const perDose = isPositiveNumber(details?.supply?.perDose) ? details.supply.perDose : 1;
  const perDay = perDose * schedule.length;
  return {
    remaining,
    perDose,
    unit: details?.supply?.unit ?? null,
    daysLeft: remaining != null && perDay > 0 ? Math.floor(remaining / perDay) : null,
  };
}

export const medicationLabel = (row) => [row.name, row.dose].filter(Boolean).join(' ');

export function medicationDto(row, { refillRequested = false, now = new Date() } = {}) {
  const details = row.details ?? {};
  return {
    id: row.id,
    name: row.name,
    dose: row.dose ?? null,
    frequency: row.frequency ?? null,
    route: row.route ?? null,
    label: medicationLabel(row),
    purpose: details.purpose ?? null,
    schedule: Array.isArray(details.schedule) ? details.schedule : [],
    supply: supplyInfo(details),
    tracksStock: details.noCount !== true, // drops, syrups and creams are not counted in tablets
    refillRequested,
    startedAt: row.startAt ?? null,
    endsOn: row.endAt ? new Date(row.endAt).toISOString().slice(0, 10) : null, // a short course ends by itself
    courseDaysLeft: row.endAt ? Math.max(0, Math.ceil((new Date(row.endAt) - now) / 86_400_000)) : null,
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
