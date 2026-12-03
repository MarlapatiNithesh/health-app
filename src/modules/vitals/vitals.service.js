import { ApplicationError } from '../../errors/application-error.js';
import {
  BP_ALERTS,
  GLUCOSE_ALERTS,
  REPORT_WINDOW_DAYS,
  RESTING_HR_RANGE,
  SHORT_NIGHT_HOURS,
  SLEEP_WINDOW_DAYS,
  SPO2_NORMAL_MIN,
} from '../../constants/vitals.js';
import { buildInsight, deltaLabel, minutesLabel } from '../../domain/insights.js';
import { describeReading } from '../../domain/reading-status.js';
import { addDays, formatDayMonth, friendlyDayLabel, localDate, localTime, relativeDayLabel, weekdayShort } from '../../util/time.js';
import { round1 } from '../../util/text.js';

const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'];
const KG_PER_LB = 0.45359237;
const MGDL_PER_MMOL = 18.0182;
const DAY_MS = 86_400_000;

/** Safety hint for a single reading; links the Vitals screen to the SOS screen. */
export function assessReading(reading) {
  if (reading.metric === 'blood_glucose') {
    if (reading.valueMgDl < GLUCOSE_ALERTS.lowBelow) {
      return { level: 'urgent', protocol: 'low_blood_sugar', message: 'Your blood sugar is low. Follow your low blood sugar steps now.' };
    }
    if (reading.valueMgDl >= GLUCOSE_ALERTS.veryHighAtOrAbove) {
      return { level: 'urgent', protocol: 'very_high_sugar', message: 'Your blood sugar is very high. Contact your care team now.' };
    }
  }
  if (reading.metric === 'blood_pressure'
    && (reading.systolic >= BP_ALERTS.systolic || reading.diastolic >= BP_ALERTS.diastolic)) {
    return { level: 'urgent', protocol: 'very_high_bp', message: 'This reading is very high. Rest, recheck in a few minutes and follow your high blood pressure steps.' };
  }
  return null;
}

export class VitalsService {
  constructor({ vitalsRepo, taskRepo, settingsService, now = () => new Date() }) {
    this.vitalsRepo = vitalsRepo;
    this.taskRepo = taskRepo;
    this.settings = settingsService;
    this.now = now;
  }

  async #snapshot(memberId) {
    const { timeZone, settings, conditionKeys } = await this.settings.load(memberId);
    const now = this.now();
    const today = localDate(timeZone, now);
    const sleepFrom = addDays(today, -(SLEEP_WINDOW_DAYS - 1));

    const [manual, watch, dayTotals, sleepByDate, syncedAt] = await Promise.all([
      this.vitalsRepo.getLatest(memberId, ['blood_pressure_systolic', 'blood_pressure_diastolic', 'blood_glucose'], { source: 'manual' }),
      this.vitalsRepo.getLatest(memberId, ['resting_heart_rate', 'heart_rate', 'spo2', 'hrv', 'temperature', 'respiratory_rate'], { source: 'watch' }),
      this.vitalsRepo.getDayTotalsForMetrics(memberId, today, ['steps']),
      this.vitalsRepo.getDailyTotals(memberId, sleepFrom, today, 'sleep'),
      this.vitalsRepo.getLastSyncAt(memberId),
    ]);

    const sleepDate = sleepByDate.has(today) ? today : addDays(today, -1);
    const sleepMinutes = sleepByDate.get(sleepDate) ?? null;
    const steps = dayTotals.steps ?? null;
    const sleepGoalMinutes = Math.round(settings.goals.sleepHours * 60);

    const recent = (row) => row && now.getTime() - new Date(row.recordedAt).getTime() <= DAY_MS;
    const systolic = manual.get('blood_pressure_systolic');
    const diastolic = manual.get('blood_pressure_diastolic');
    const glucose = manual.get('blood_glucose');
    const vitalsSteady = !(
      (recent(glucose) && assessReading({ metric: 'blood_glucose', valueMgDl: glucose.value }))
      || (recent(systolic) && diastolic && assessReading({ metric: 'blood_pressure', systolic: systolic.value, diastolic: diastolic.value }))
    );

    const insight = buildInsight({
      sleepMinutes,
      sleepGoalMinutes,
      steps,
      stepsGoal: settings.goals.steps,
      hasDiabetes: conditionKeys.includes('diabetes'),
      vitalsSteady,
    });

    return {
      timeZone, settings, now, today, manual, watch, steps, sleepByDate, sleepMinutes, sleepDate,
      sleepGoalMinutes, syncedAt, insight, systolic, diastolic, glucose,
    };
  }

  async getDashboard(memberId) {
    const s = await this.#snapshot(memberId);
    const { timeZone, now, settings } = s;

    const sinceReport = addDays(s.today, -(REPORT_WINDOW_DAYS - 1));
    const [acceptedRow, present] = await Promise.all([
      s.insight?.suggestion
        ? this.taskRepo.findBySourceKey(memberId, `insight:${s.insight.suggestion.key}:${s.today}`)
        : Promise.resolve(null),
      this.vitalsRepo.getMetricPresence(
        memberId, ['blood_pressure_systolic', 'blood_glucose', 'steps', 'sleep', 'resting_heart_rate'], sinceReport),
    ]);
    const accepted = Boolean(acceptedRow);

    const logged = [];
    if (s.systolic && s.diastolic) {
      logged.push({
        metric: 'blood_pressure',
        label: 'Blood pressure',
        value: `${Math.round(s.systolic.value)}/${Math.round(s.diastolic.value)}`,
        unit: 'mmHg',
        recordedAt: s.systolic.recordedAt,
        when: relativeDayLabel(s.systolic.recordedAt, now, timeZone),
      });
    }
    if (s.glucose) {
      logged.push({
        metric: 'blood_glucose',
        label: s.glucose.metadata?.context === 'fasting' ? 'Fasting glucose' : 'Blood glucose',
        value: String(Math.round(s.glucose.value)),
        unit: 'mg/dL',
        recordedAt: s.glucose.recordedAt,
        when: relativeDayLabel(s.glucose.recordedAt, now, timeZone),
      });
    }

    const hr = s.watch.get('resting_heart_rate') ?? s.watch.get('heart_rate');
    const spo2 = s.watch.get('spo2');
    const hrv = s.watch.get('hrv');
    const temperature = s.watch.get('temperature');
    const respiratoryRate = s.watch.get('respiratory_rate');
    const watch = {
      restingHeartRate: hr ? {
        value: Math.round(hr.value), unit: 'bpm', recordedAt: hr.recordedAt,
        status: hr.value >= RESTING_HR_RANGE.min && hr.value <= RESTING_HR_RANGE.max ? 'in_range' : 'out_of_range',
        note: hr.value >= RESTING_HR_RANGE.min && hr.value <= RESTING_HR_RANGE.max ? 'Optimal range' : 'Outside the usual range',
      } : null,
      spo2: spo2 ? {
        value: Math.round(spo2.value), unit: '%', recordedAt: spo2.recordedAt,
        status: spo2.value >= SPO2_NORMAL_MIN ? 'in_range' : 'out_of_range',
        note: spo2.value >= SPO2_NORMAL_MIN ? 'Normal sat.' : 'Low saturation, recheck',
      } : null,
      hrv: hrv ? { value: Math.round(hrv.value), unit: 'ms', recordedAt: hrv.recordedAt } : null,
      temperature: temperature ? { value: round1(temperature.value), unit: temperature.unit || '°C', recordedAt: temperature.recordedAt } : null,
      respiratoryRate: respiratoryRate ? { value: round1(respiratoryRate.value), unit: respiratoryRate.unit || 'count/min', recordedAt: respiratoryRate.recordedAt } : null,
      steps: s.steps != null ? {
        value: Math.round(s.steps),
        goal: settings.goals.steps,
        percent: Math.min(100, Math.round((100 * s.steps) / settings.goals.steps)),
      } : null,
      sleep: s.sleepMinutes != null ? {
        minutes: Math.round(s.sleepMinutes),
        label: minutesLabel(s.sleepMinutes),
        date: s.sleepDate,
        goalMinutes: s.sleepGoalMinutes,
        goalLabel: `${settings.goals.sleepHours}h`,
        deltaMinutes: Math.round(s.sleepMinutes - s.sleepGoalMinutes),
        deltaLabel: deltaLabel(s.sleepMinutes - s.sleepGoalMinutes),
      } : null,
    };

    return {
      syncedAt: s.syncedAt,
      syncedLabel: s.syncedAt ? `Watch synced ${this.#syncedWhen(s.syncedAt, now, timeZone)}` : 'No watch connected',
      insight: s.insight ? { ...s.insight, accepted } : null,
      logged,
      watch,
      sleep: this.#sleepSeries(s),
      report: { windowDays: REPORT_WINDOW_DAYS, available: present.size > 0 },
    };
  }

  #syncedWhen(at, now, timeZone) {
    const day = localDate(timeZone, at);
    const today = localDate(timeZone, now);
    const time = localTime(at, timeZone);
    if (day === today) return `today, ${time}`;
    if (day === addDays(today, -1)) return `yesterday, ${time}`;
    return `${formatDayMonth(at, timeZone)}, ${time}`;
  }

  #sleepSeries(s) {
    const days = [];
    for (let offset = SLEEP_WINDOW_DAYS - 1; offset >= 0; offset -= 1) {
      const date = addDays(s.today, -offset);
      const minutes = s.sleepByDate.get(date) ?? null;
      const hours = minutes == null ? null : round1(minutes / 60);
      days.push({
        date,
        weekday: offset === 0 ? 'Today' : weekdayShort(new Date(`${date}T12:00:00Z`), 'UTC'),
        hours,
        short: hours != null && hours < SHORT_NIGHT_HOURS,
        isToday: offset === 0,
      });
    }
    const withData = days.filter((d) => d.hours != null);
    const avgHours = withData.length ? round1(withData.reduce((sum, d) => sum + d.hours, 0) / withData.length) : null;
    const shortNights = days.filter((d) => d.short).map((d) => d.weekday);
    const note = withData.length === 0
      ? 'No sleep data yet.'
      : `${shortNights.length === 0
        ? 'No short nights this week.'
        : `${NUMBER_WORDS[Math.min(shortNights.length, 7)]} short night${shortNights.length === 1 ? '' : 's'} this week (${shortNights.join(', ')}), shown in amber.`} Average ${avgHours} h.`;
    return { goalHours: s.settings.goals.sleepHours, avgHours, shortNightHours: SHORT_NIGHT_HOURS, shortNights, days, note };
  }

  async getSleep(memberId) {
    return this.#sleepSeries(await this.#snapshot(memberId));
  }

  /* ── logging a reading ─────────────────────────────────────────── */

  async logReading(memberId, input) {
    const { timeZone } = await this.settings.load(memberId);
    const now = this.now();
    const recordedAt = input.recordedAt ?? now;
    if (recordedAt.getTime() > now.getTime() + 5 * 60_000) {
      throw new ApplicationError('A reading cannot be in the future', 422, 'reading_in_future');
    }
    if (recordedAt.getTime() < now.getTime() - 30 * DAY_MS) {
      throw new ApplicationError('A reading cannot be older than 30 days', 422, 'reading_too_old');
    }
    const localDay = localDate(timeZone, recordedAt);

    const reading = { metric: input.metric };
    const rows = [];
    const push = (metric, value, unit, metadata = {}) => rows.push({ metric, value, unit, recordedAt, localDate: localDay, metadata });

    switch (input.metric) {
      case 'blood_pressure':
        push('blood_pressure_systolic', input.systolic, 'mmHg');
        push('blood_pressure_diastolic', input.diastolic, 'mmHg');
        Object.assign(reading, { systolic: input.systolic, diastolic: input.diastolic, value: `${input.systolic}/${input.diastolic}`, unit: 'mmHg' });
        break;
      case 'blood_glucose': {
        const mgdl = input.unit === 'mmol/L' ? input.value * MGDL_PER_MMOL : input.value;
        push('blood_glucose', Math.round(mgdl * 10) / 10, 'mg/dL', input.context ? { context: input.context } : {});
        Object.assign(reading, { valueMgDl: mgdl, value: String(Math.round(mgdl)), unit: 'mg/dL' });
        break;
      }
      case 'weight': {
        const kg = input.unit === 'lb' ? input.value * KG_PER_LB : input.value;
        push('weight', Math.round(kg * 100) / 100, 'kg');
        Object.assign(reading, { value: String(round1(kg)), unit: 'kg' });
        break;
      }
      case 'heart_rate':
        push('heart_rate', input.value, 'bpm');
        Object.assign(reading, { value: String(input.value), unit: 'bpm' });
        break;
      case 'active_minutes':
      case 'walk':
        push('active_minutes', input.value, 'min');
        Object.assign(reading, { metric: 'active_minutes', value: String(Math.round(input.value)), unit: 'min' });
        break;
      default:
        push('spo2', input.value, '%');
        Object.assign(reading, { value: String(input.value), unit: '%' });
    }

    const inserted = await this.vitalsRepo.insertReadings(memberId, rows);
    const advice = assessReading(reading);
    return {
      reading: { metric: input.metric, value: reading.value, unit: reading.unit, recordedAt },
      duplicate: inserted.length === 0,
      advice,
    };
  }

  async listReadings(memberId, { metric, limit, cursor }) {
    const timeSeriesMetric = metric === 'blood_pressure' ? 'blood_pressure_systolic' : metric;
    const pair = metric === 'blood_pressure' ? 'blood_pressure_diastolic' : null;
    const decoded = this.#decodeCursor(cursor);
    const rows = await this.vitalsRepo.listReadings(memberId, { metric: timeSeriesMetric, pairMetric: pair, limit, cursor: decoded });

    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      metric,
      items: page.map((row) => ({
        value: pair ? `${Math.round(row.value)}/${Math.round(row.pairValue ?? 0)}` : String(Math.round(row.value * 10) / 10),
        unit: row.unit,
        recordedAt: row.recordedAt,
        source: row.provider === 'manual' ? 'manual' : 'device',
      })),
      hasMore: rows.length > limit,
      nextCursor: rows.length > limit
        ? Buffer.from(`${new Date(last.recordedAt).toISOString()}|${last.provider}`).toString('base64url')
        : null,
    };
  }

  /** History of one measurement over `days` days: plain status per reading, grouped by day, plus a short summary. */
  /**
   * The history of one health number for the Day / Week / Month / 3 Months / Year views.
   * Steps, calories, distance and sleep are totals (bars; longer views show the average per day).
   * Heart rate, blood sugar and oxygen are readings (average with the lowest and highest).
   * Nothing is invented: a period with no readings simply has no bars.
   */
  async getSeries(memberId, { metric, range, date }) {
    const { timeZone, settings } = await this.settings.load(memberId);
    const now = this.now();
    const today = localDate(timeZone, now);
    const anchor = date && date <= today ? date : today;
    const SPEC = {
      steps: { unit: 'steps', kind: 'total' }, calories: { unit: 'kcal', kind: 'total' }, distance: { unit: 'm', kind: 'total' },
      sleep: { unit: 'min', kind: 'total' }, hydration: { unit: 'ml', kind: 'total' },
      heart_rate: { unit: 'bpm', kind: 'reading' }, blood_glucose: { unit: 'mg/dL', kind: 'reading' }, spo2: { unit: '%', kind: 'reading' },
    }[metric];
    const monthStart = (d) => `${d.slice(0, 7)}-01`;
    const addMonths = (d, n) => { const [y, m] = d.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); return t.toISOString().slice(0, 10); };
    const lastOfMonth = (d) => addDays(addMonths(d, 1), -1);

    // the window, its buckets, and where "earlier" and "later" lead
    let from; let to; let step; let prev; let next;
    if (range === 'D') { from = anchor; to = anchor; step = 'hour'; prev = addDays(anchor, -1); next = addDays(anchor, 1); }
    else if (range === 'W') { from = addDays(anchor, -6); to = anchor; step = 'day'; prev = addDays(anchor, -7); next = addDays(anchor, 7); }
    else if (range === 'M') { from = monthStart(anchor); to = lastOfMonth(anchor); step = 'day'; prev = addMonths(from, -1); next = addMonths(from, 1); }
    else if (range === '3M') { from = addDays(anchor, -90); to = anchor; step = 'week'; prev = addDays(anchor, -91); next = addDays(anchor, 91); }
    else { from = addMonths(monthStart(anchor), -11); to = lastOfMonth(anchor); step = 'month'; prev = addMonths(monthStart(anchor), -12); next = addMonths(monthStart(anchor), 12); }
    const hasNext = to < today;
    if (next > today) next = to < today ? today : null;

    const rows = await this.vitalsRepo.getSeriesRows(memberId, [metric], from, to > today ? today : to);

    // bucket keys in order
    const keys = [];
    if (step === 'hour') for (let h = 0; h < 24; h += 1) keys.push(String(h).padStart(2, '0'));
    else if (step === 'day') for (let d = from; d <= to; d = addDays(d, 1)) keys.push(d);
    else if (step === 'week') for (let i = 0; i < 13; i += 1) keys.push(addDays(from, i * 7));
    else for (let m = from; m <= to; m = addMonths(m, 1)) keys.push(m.slice(0, 7));
    const keyOf = (row) => {
      if (step === 'hour') return localTime(row.recordedAt, timeZone).slice(0, 2);
      if (step === 'day') return row.date;
      if (step === 'week') { const days = Math.floor((new Date(`${row.date}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / DAY_MS); return addDays(from, Math.min(12, Math.floor(days / 7)) * 7); }
      return row.date.slice(0, 7);
    };
    const label = (k) => (step === 'hour' ? `${Number(k) % 12 || 12}${Number(k) < 12 ? 'am' : 'pm'}`
      : step === 'month' ? new Date(`${k}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
        : step === 'week' ? formatDayMonth(new Date(`${k}T12:00:00Z`), 'UTC')
          : range === 'M' ? String(Number(k.slice(8))) : weekdayShort(k));

    const buckets = keys.map((key) => ({ key, label: label(key), value: null, min: null, max: null, count: 0 }));
    const at = new Map(buckets.map((b) => [b.key, b]));
    let latest = null;
    let hourly = false;
    let dayTotals = new Map(); // local date -> total (for totals)

    if (SPEC.kind === 'reading') {
      const sums = new Map();
      for (const r of rows) {
        const b = at.get(keyOf(r));
        if (!b) continue;
        b.count += 1; sums.set(b.key, (sums.get(b.key) ?? 0) + r.value);
        b.min = b.min == null ? r.value : Math.min(b.min, r.value);
        b.max = b.max == null ? r.value : Math.max(b.max, r.value);
        latest = r;
      }
      for (const b of buckets) if (b.count) { b.value = Math.round((sums.get(b.key) / b.count) * 10) / 10; }
    } else {
      // a total per day: the provider's own daily total, else the sum of its intervals; across providers the largest (never added)
      const perDay = new Map();
      for (const r of rows) {
        const slot = perDay.get(r.date) ?? new Map();
        const prov = slot.get(r.provider) ?? { daily: null, sum: 0 };
        if (r.aggregation === 'daily_total') prov.daily = Math.max(prov.daily ?? 0, r.value); else prov.sum += r.value;
        slot.set(r.provider, prov); perDay.set(r.date, slot);
      }
      for (const [d, slot] of perDay) dayTotals.set(d, Math.max(...[...slot.values()].map((p) => p.daily ?? p.sum)));
      if (step === 'hour') {
        // hours of the day: only the intervals of the provider that counted the most
        const byProv = new Map();
        for (const r of rows.filter((x) => x.aggregation !== 'daily_total')) {
          const m = byProv.get(r.provider) ?? new Map();
          const k = keyOf(r); m.set(k, (m.get(k) ?? 0) + r.value); byProv.set(r.provider, m);
        }
        const best = [...byProv.values()].sort((a, b) => [...b.values()].reduce((s, v) => s + v, 0) - [...a.values()].reduce((s, v) => s + v, 0))[0];
        if (best) { hourly = true; for (const [k, v] of best) { const b = at.get(k); if (b) { b.value = Math.round(v); b.count = 1; } } }
      } else {
        const sums = new Map(); const days = new Map();
        for (const [d, total] of dayTotals) {
          const b = at.get(keyOf({ date: d, recordedAt: `${d}T12:00:00Z` }));
          if (!b) continue;
          sums.set(b.key, (sums.get(b.key) ?? 0) + total); days.set(b.key, (days.get(b.key) ?? 0) + 1);
          if (d <= today) latest = { value: total, recordedAt: `${d}T12:00:00Z` };
        }
        // W and M show each day; 3M and Y show the average per day inside each week or month
        for (const b of buckets) {
          const n = days.get(b.key) ?? 0;
          if (n) { b.value = Math.round((step === 'day' ? sums.get(b.key) : sums.get(b.key) / n) * 10) / 10; b.count = n; }
        }
      }
    }

    const filled = buckets.filter((b) => b.value != null);
    const values = filled.map((b) => b.value);
    const goal = metric === 'steps' ? (Number(settings?.goals?.steps) > 0 ? Number(settings.goals.steps) : 8000) : metric === 'sleep' ? 480 : metric === 'hydration' ? 2000 : null;
    let headline = null;
    let headlineLabel = '';
    if (SPEC.kind === 'total') {
      if (range === 'D') { const t = dayTotals.get(anchor) ?? null; headline = t; headlineLabel = 'today'; }
      else { headline = values.length ? Math.round((range === 'W' || range === 'M' ? [...dayTotals.values()].reduce((s, v) => s + v, 0) / Math.max(1, dayTotals.size) : values.reduce((s, v) => s + v, 0) / values.length)) : null; headlineLabel = 'average per day'; }
    } else {
      const all = rows.map((r) => r.value);
      headline = all.length ? Math.round((all.reduce((s, v) => s + v, 0) / all.length) * 10) / 10 : null;
      headlineLabel = 'average';
    }
    const readings = SPEC.kind === 'reading' ? rows.map((r) => r.value) : [...dayTotals.values()];
    return {
      metric, unit: SPEC.unit, range, kind: SPEC.kind, from, to, anchor,
      prev, next: hasNext ? next : null, hourly,
      buckets,
      summary: {
        headline, headlineLabel,
        min: readings.length ? Math.min(...readings) : null,
        max: readings.length ? Math.max(...readings) : null,
        total: SPEC.kind === 'total' && dayTotals.size ? [...dayTotals.values()].reduce((s, v) => s + v, 0) : null,
        days: dayTotals.size || null,
        goal, goalPercent: goal && headline != null && SPEC.kind === 'total' ? Math.min(100, Math.round((100 * (range === 'D' ? headline : headline)) / goal)) : null,
        latest: latest ? { value: Math.round(latest.value * 10) / 10, at: latest.recordedAt } : null,
      },
      hasData: filled.length > 0,
    };
  }

  async getHistory(memberId, { metric, days }) {
    const { timeZone } = await this.settings.load(memberId);
    const now = this.now();
    const today = localDate(timeZone, now);
    const isPressure = metric === 'blood_pressure';
    const rows = await this.vitalsRepo.listReadingsSince(memberId, {
      metric: isPressure ? 'blood_pressure_systolic' : metric,
      pairMetric: isPressure ? 'blood_pressure_diastolic' : null,
      since: new Date(now.getTime() - days * DAY_MS),
      limit: 400,
    });

    // Watches record many samples a day; keep the latest one per day for those, and every reading the member logged.
    const seenDeviceDay = new Set();
    const readings = [];
    for (const row of rows) {
      const manual = row.provider === 'manual';
      const day = localDate(timeZone, row.recordedAt);
      if (!manual) {
        if (seenDeviceDay.has(day)) continue;
        seenDeviceDay.add(day);
      }
      const value = Math.round(row.value * 10) / 10;
      const verdict = describeReading(isPressure
        ? { metric, systolic: row.value, diastolic: row.pairValue ?? 0 }
        : { metric, value: row.value });
      readings.push({
        day,
        recordedAt: row.recordedAt,
        time: localTime(row.recordedAt, timeZone),
        value: isPressure ? `${Math.round(row.value)}/${Math.round(row.pairValue ?? 0)}` : String(value),
        number: isPressure ? Math.round(row.value) : value,
        unit: row.unit,
        status: verdict.level,
        statusLabel: verdict.level === 'info' ? null : verdict.label,
        source: manual ? 'You entered this' : 'From your watch',
      });
    }

    const byDay = new Map();
    for (const reading of readings) {
      if (!byDay.has(reading.day)) byDay.set(reading.day, []);
      byDay.get(reading.day).push(reading);
    }

    const numbers = readings.map((r) => r.number);
    const latest = readings[0] ?? null;
    const half = Math.floor(numbers.length / 2);
    const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
    // readings are newest first: compare the newer half with the older half
    const trend = numbers.length >= 4 && half > 0
      ? (() => {
        const change = mean(numbers.slice(0, half)) - mean(numbers.slice(-half));
        const flat = Math.abs(mean(numbers)) * 0.03;
        return change > flat ? 'rising' : change < -flat ? 'falling' : 'steady';
      })()
      : null;

    return {
      metric,
      windowDays: days,
      summary: {
        count: readings.length,
        latest: latest && { value: latest.value, unit: latest.unit, status: latest.status, statusLabel: latest.statusLabel, day: friendlyDayLabel(latest.day, today), time: latest.time },
        average: numbers.length ? Math.round(mean(numbers) * 10) / 10 : null,
        lowest: numbers.length ? Math.min(...numbers) : null,
        highest: numbers.length ? Math.max(...numbers) : null,
        trend,
      },
      days: [...byDay.entries()].map(([date, items]) => ({
        date,
        label: friendlyDayLabel(date, today),
        items: items.map(({ day, number, ...item }) => item),
      })),
    };
  }

  #decodeCursor(cursor) {
    if (!cursor) return null;
    const [at, provider] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    if (!at || !provider || Number.isNaN(Date.parse(at))) {
      throw new ApplicationError('Invalid cursor', 422, 'invalid_cursor');
    }
    return { at, provider };
  }

  /* ── accepting the suggestion ──────────────────────────────────── */

  async acceptInsight(memberId, { key }) {
    const s = await this.#snapshot(memberId);
    const suggestion = s.insight?.suggestion;
    if (!suggestion || suggestion.key !== key) {
      throw new ApplicationError('That suggestion is not available right now', 409, 'no_such_suggestion');
    }
    const sourceKey = `insight:${key}:${s.today}`;
    const created = await this.taskRepo.createSourcedTask(memberId, {
      kind: 'activity',
      title: suggestion.label,
      subtitle: 'Suggested by your wellbeing check',
      forDate: s.today,
      progressTarget: suggestion.minutes,
      progressUnit: 'min',
      metadata: { metric: 'active_minutes', insightKey: s.insight.key },
    }, sourceKey);
    const task = created ?? await this.taskRepo.findBySourceKey(memberId, sourceKey);
    return {
      alreadyAccepted: !created,
      task: {
        id: task.id,
        title: task.title,
        target: Number(task.progressTarget),
        unit: task.progressUnit,
        date: s.today,
      },
    };
  }
}
