import { scoreWellness } from '../../domain/wellness-score.js';

const todayIn = (timeZone) => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};

const STEP_METRICS = new Set(['steps', 'step_count']);
const CALORIE_METRICS = new Set(['calories', 'active_calories', 'active_energy_burned']);
const MINUTE_METRICS = new Set(['workout', 'active_minutes']);
const whole = (value) => (value ? Math.round(Number(value)) : null);

/** Builds the wellness score from a member's latest activity, sleep, vitals and body metrics. */
export class WellnessService {
  constructor({ wellnessRepo }) {
    this.repo = wellnessRepo;
  }

  async calculateWellnessMetrics(memberId, db) {
    const member = await this.repo.getBodyProfile(memberId, db);
    const today = todayIn(member?.timezone || 'Asia/Kolkata');

    let date = today;
    if (!(await this.repo.hasSamplesOn(memberId, today, db))) {
      const latest = await this.repo.getLatestSampleDate(memberId, db);
      if (latest) date = new Date(latest).toISOString().slice(0, 10);
    }

    let steps = 0; let activeCalories = 0; let workoutMins = 0;
    for (const r of await this.repo.getActivityTotals(memberId, date, db)) {
      const total = Number(r.total_val || 0);
      if (STEP_METRICS.has(r.metric_type)) steps = Math.max(steps, r.aggregation === 'daily_total' ? Number(r.max_val || 0) : total);
      else if (CALORIE_METRICS.has(r.metric_type)) activeCalories = Math.max(activeCalories, Number(r.total_val || r.max_val || 0));
      else if (MINUTE_METRICS.has(r.metric_type)) workoutMins = Math.max(workoutMins, Number(r.total_val || r.max_val || 0));
    }

    let sleepMinutes = await this.repo.getRecentSleepSessionMinutes(memberId, db);
    if (sleepMinutes === null) {
      const fromSamples = await this.repo.getSleepFromSamples(memberId, date, db);
      sleepMinutes = fromSamples
        ? Number(fromSamples.aggregation === 'daily_total' ? fromSamples.max_mins : fromSamples.total_mins)
        : 0;
    }

    const vitals = await this.repo.getRecentVitalAverages(memberId, db);
    return scoreWellness({
      steps, activeCalories, workoutMins, sleepMinutes,
      restingHr: whole(vitals.avg_hr), spo2: whole(vitals.avg_spo2), hrv: whole(vitals.max_hrv),
      heightCm: member?.height_cm != null ? Number(member.height_cm) : null,
      weightKg: member?.weight_kg != null ? Number(member.weight_kg) : null,
      date,
    });
  }
}
