const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/**
 * The date printed on a report ("14-Oct-2026", "14/10/2026", "2026-10-14", "October 14, 2026") as a Date at noon UTC.
 * Day-first is assumed for numeric dates with slashes (the usual order on lab reports here).
 * Returns null when it cannot be read or is not plausible (before 1990, or more than a day in the future).
 */
export function parseReportDate(raw, now = new Date()) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  let year; let month; let day;
  let m;
  if ((m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) { year = +m[1]; month = +m[2] - 1; day = +m[3]; }
  else if ((m = text.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/. ,]*(\d{2,4})/))) { day = +m[1]; month = MONTHS[m[2].slice(0, 3).toLowerCase()]; year = +m[3]; }
  else if ((m = text.match(/^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{2,4})/))) { month = MONTHS[m[1].slice(0, 3).toLowerCase()]; day = +m[2]; year = +m[3]; }
  else if ((m = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/))) { day = +m[1]; month = +m[2] - 1; year = +m[3]; }
  else return null;
  if (year < 100) year += 2000;
  if (month === undefined || Number.isNaN(month) || month < 0 || month > 11 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month, day, 12));
  if (date.getUTCMonth() !== month || date.getUTCDate() !== day) return null; // e.g. 31 Feb
  if (year < 1990 || date.getTime() > now.getTime() + 86_400_000) return null;
  return date;
}

const TYPE_TITLES = { lab_report: 'Blood tests', prescription: 'Prescription', discharge_summary: 'Hospital discharge summary', imaging: 'Scan report', doctor_note: 'Doctor\'s note' };

/** A readable title such as "Blood tests · City Diagnostics Laboratory", instead of the file name. */
export function reportTitle({ docType, provider = null, doctor = null }) {
  const base = TYPE_TITLES[docType] ?? 'Medical document';
  const who = provider || doctor;
  return who ? `${base} · ${String(who).trim().slice(0, 60)}` : base;
}

/** The normal range printed on a report: "4.0 - 5.6", "< 100", "<= 5.7", "> 40", "up to 150". */
export function parseReferenceRange(raw) {
  const text = String(raw ?? '').replace(/,/g, '').trim();
  if (!text) return { low: null, high: null };
  let m;
  if ((m = text.match(/(-?\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(-?\d+(?:\.\d+)?)/i))) return { low: Number(m[1]), high: Number(m[2]) };
  if ((m = text.match(/^(?:<=?|up to|below|less than|upto)\s*(-?\d+(?:\.\d+)?)/i))) return { low: null, high: Number(m[1]) };
  if ((m = text.match(/^(?:>=?|above|more than|over)\s*(-?\d+(?:\.\d+)?)/i))) return { low: Number(m[1]), high: null };
  return { low: null, high: null };
}
