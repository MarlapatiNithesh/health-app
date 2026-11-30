/**
 * Turns what a person types ("8:00 PM", "08:30", "8pm", "20:00") into the 24-hour "HH:MM" the server expects.
 * Returns null when it is not a time.
 */
export function parseClockTime(input) {
  const match = String(input ?? '').trim().toLowerCase().match(/^(\d{1,2})(?::?(\d{2}))?\s*([ap])?\.?m?\.?$/);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3];
  if (minutes > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'p' && hours < 12) hours += 12;
    if (meridiem === 'a' && hours === 12) hours = 0;
  } else if (hours > 23) {
    return null;
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** "08:00" + 12 hours = "20:00" (wraps past midnight). */
export function addHoursToClock(hhmm, hours) {
  const [h, m] = hhmm.split(':').map(Number);
  return `${String((h + hours) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** "20:00" -> "8:00 PM": older people read 12-hour clocks. */
export function to12h(hhmm) {
  const match = String(hhmm ?? '').match(/^(\d{1,2}):(\d{2})/);
  if (!match) return String(hhmm ?? '');
  const hours = Number(match[1]);
  const suffix = hours >= 12 ? 'PM' : 'AM';
  return `${hours % 12 || 12}:${match[2]} ${suffix}`;
}

/** Which part of the day a dose belongs to, so the schedule reads Morning / Afternoon / Evening / Night. */
export function partOfDay(hhmm) {
  const hours = Number(String(hhmm ?? '').split(':')[0]);
  if (hours < 12) return 'Morning';
  if (hours < 17) return 'Afternoon';
  if (hours < 21) return 'Evening';
  return 'Night';
}

/** "Metformin 500mg 500 mg" (name and dose both carry the strength) -> "Metformin 500mg". */
export function tidyLabel(text) {
  const value = String(text ?? '').trim();
  const strengths = [...value.matchAll(/(\d+(?:\.\d+)?)\s?(mg|mcg|g|ml|iu)\b/gi)];
  if (strengths.length < 2) return value;
  const key = (m) => `${m[1]}${m[2].toLowerCase()}`;
  const last = strengths[strengths.length - 1];
  if (!strengths.slice(0, -1).some((m) => key(m) === key(last))) return value;
  return (value.slice(0, last.index) + value.slice(last.index + last[0].length)).replace(/\s{2,}/g, ' ').trim();
}
