import { localTime } from '../util/time.js';

const clientMetric = (metric) => (metric === 'blood_pressure_systolic' ? 'blood_pressure' : metric);

export const planMetrics = (plan) => [...new Set(plan.map((item) => item.metric))];

/**
 * Turns the settings-driven daily plan plus today's readings into checklist
 * items. Nothing is stored per day: status is a function of the readings and
 * the clock, so there is nothing to generate, expire or reconcile.
 */
export function evaluatePlan(plan, readings, { now, timeZone }) {
  const clock = localTime(now, timeZone);

  return plan.map((item) => {
    const reading = readings.get(item.metric) ?? { lastAt: null, todayCount: 0, todayTotal: 0 };
    const base = {
      id: `plan:${item.key}`,
      key: item.key,
      kind: item.kind,
      title: item.title,
      subtitle: item.subtitle ?? null,
      action: { type: 'log_reading', metric: clientMetric(item.metric) },
      attention: null,
    };

    if (item.kind === 'metric_log') {
      const done = reading.todayCount > 0;
      const hoursSince = reading.lastAt ? (now.getTime() - new Date(reading.lastAt).getTime()) / 3_600_000 : null;
      const duePassed = item.dueTime ? clock >= item.dueTime : false;
      const stale = item.staleAfterHours != null && hoursSince != null && hoursSince >= item.staleAfterHours;
      const status = done ? 'done' : (duePassed || stale ? 'missing' : 'pending');

      let attention = null;
      if (status === 'missing') {
        const noun = (item.noun ?? item.title).toLowerCase();
        attention = {
          title: stale ? `No ${noun} for ${Math.floor(hoursSince)} hours` : `${item.title} not logged`,
          subtitle: item.subtitle ?? null,
          actionLabel: 'Log',
        };
      }
      return { ...base, status, attention };
    }

    const current = Number(reading.todayTotal ?? 0);
    if (item.target != null) {
      return {
        ...base,
        status: current >= item.target ? 'done' : 'pending',
        progress: { current: Math.round(current), target: item.target, unit: item.unit ?? null },
      };
    }
    return { ...base, status: reading.todayCount > 0 ? 'done' : 'pending' };
  });
}
