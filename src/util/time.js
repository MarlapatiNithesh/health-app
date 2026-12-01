const safeZone = (timeZone) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
};

const format = (at, timeZone, options, locale = 'en-US') =>
  new Intl.DateTimeFormat(locale, { timeZone: safeZone(timeZone), ...options }).format(new Date(at));

export const localDate = (timeZone, at = new Date()) => format(at, timeZone, {}, 'en-CA');

export const localTime = (at, timeZone) =>
  format(at, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, 'en-GB');

export const formatDayMonth = (at, timeZone) =>
  format(at, timeZone, { day: 'numeric', month: 'short' }, 'en-GB');

export const monthName = (at, timeZone) => format(at, timeZone, { month: 'long' });
export const monthShortUpper = (at, timeZone) => format(at, timeZone, { month: 'short' }).toUpperCase();
export const weekdayName = (at, timeZone) => format(at, timeZone, { weekday: 'long' });
export const dayOfMonth = (at, timeZone) => Number(format(at, timeZone, { day: 'numeric' }));

export const weekdayShort = (at, timeZone) => format(at, timeZone, { weekday: 'short' });

/** "Today 09:32", "Yesterday 19:40" or "03 Nov 19:40", in the member's zone. */
export function relativeDayLabel(at, now, timeZone) {
  const day = localDate(timeZone, at);
  const today = localDate(timeZone, now);
  const time = localTime(at, timeZone);
  if (day === today) return `Today ${time}`;
  if (day === addDays(today, -1)) return `Yesterday ${time}`;
  return `${formatDayMonth(at, timeZone)} ${time}`;
}

export function addDays(dateString, days) {
  const [year, month, day] = dateString.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function reminderLabel(minutes) {
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return days === 1 ? 'day before' : `${days} days before`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? '1 hour before' : `${hours} hours before`;
  }
  return `${minutes} minutes before`;
}

export function firstName(fullName) {
  return (fullName ?? '').trim().split(/\s+/)[0] || null;
}

export function shortName(fullName) {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

export function toMinutes(clock) {
  if (!clock || typeof clock !== 'string' || !clock.includes(':')) return null;
  const [h, m] = clock.split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

/** A day heading an older person can read at a glance: "Today", "Yesterday", "Mon 24 Nov". */
export function friendlyDayLabel(dateString, todayString) {
  if (dateString === todayString) return 'Today';
  if (dateString === addDays(todayString, -1)) return 'Yesterday';
  const noon = new Date(`${dateString}T12:00:00Z`);
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(noon).replace(',', '');
}
