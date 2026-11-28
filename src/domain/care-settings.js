import {
  DEFAULT_EMERGENCY_NUMBER,
  DEFAULT_GOALS,
  DEFAULT_MISSED_DOSE,
  DEFAULT_PROTOCOLS,
} from '../constants/vitals.js';

const CONDITION_PATTERNS = [
  ['diabetes', /diabet/i],
  ['hypertension', /hypertens|high blood pressure/i],
];

/** Normalises free-text condition names ("Type 2 diabetes") to plan keys. */
export function conditionKeys(names = []) {
  const keys = new Set();
  for (const name of names) {
    for (const [key, pattern] of CONDITION_PATTERNS) if (pattern.test(name)) keys.add(key);
  }
  return [...keys];
}

export function defaultDailyPlan(keys, goals) {
  const plan = [];
  if (keys.includes('diabetes')) {
    plan.push({
      key: 'fasting_glucose', kind: 'metric_log', metric: 'blood_glucose',
      title: 'Fasting blood sugar', subtitle: 'Needed every morning', dueTime: '09:00',
    });
  }
  if (keys.includes('hypertension')) {
    plan.push({
      key: 'blood_pressure', kind: 'metric_log', metric: 'blood_pressure_systolic',
      title: 'Blood pressure', subtitle: 'Needed once a day', dueTime: '18:00', staleAfterHours: 24,
    });
  }
  if (goals.activeMinutes > 0) {
    plan.push({
      key: 'walk', kind: 'activity', metric: 'active_minutes',
      title: `${goals.activeMinutes} minute walk`, target: goals.activeMinutes, unit: 'min',
    });
  }
  return plan;
}

/** Stored settings merged over defaults; `keys` are the member's condition keys. */
export function resolveSettings(raw = {}, keys = []) {
  const goals = { ...DEFAULT_GOALS, ...(raw.goals ?? {}) };
  return {
    goals,
    dailyPlan: Array.isArray(raw.dailyPlan) ? raw.dailyPlan : defaultDailyPlan(keys, goals),
    missedDose: { ...DEFAULT_MISSED_DOSE, ...(raw.missedDose ?? {}) },
    emergencyNumber: raw.emergencyNumber ?? DEFAULT_EMERGENCY_NUMBER,
    emergencyProtocols: Array.isArray(raw.emergencyProtocols) ? raw.emergencyProtocols : null,
  };
}

const fillNumber = (text, number) => text.replaceAll('{number}', number);

/** Care-plan protocols override defaults by key; defaults fill the rest. */
export function resolveProtocols(settings, doctorName = null) {
  const custom = new Map((settings.emergencyProtocols ?? []).map((p) => [p.key, p]));
  const keys = [...new Set([...DEFAULT_PROTOCOLS.map((p) => p.key), ...custom.keys()])];
  const defaults = new Map(DEFAULT_PROTOCOLS.map((p) => [p.key, p]));

  return keys.map((key) => {
    const fromPlan = custom.get(key);
    const protocol = fromPlan ?? defaults.get(key);
    const authored = Boolean(fromPlan);
    return {
      key,
      title: protocol.title,
      subtitle: protocol.subtitle ?? null,
      steps: protocol.steps.map((step, index) => ({
        number: index + 1,
        text: fillNumber(step.text, settings.emergencyNumber),
        timerMinutes: step.timerMinutes ?? null,
      })),
      warning: protocol.warning
        ? { title: protocol.warning.title, text: fillNumber(protocol.warning.text, settings.emergencyNumber) }
        : null,
      source: authored ? 'care_plan' : 'default',
      attribution: authored && doctorName
        ? `Steps from your care plan with ${doctorName}`
        : key === 'low_blood_sugar' && doctorName
          ? `Steps from your care plan with ${doctorName}`
          : 'General guidance. Ask your doctor to confirm it for you.',
    };
  });
}

export function missedDoseRules(settings, caregiverName = null) {
  const m = settings.missedDose;
  if (!m.enabled) return [];
  const rules = [];
  const forText = m.repeatForMinutes % 60 === 0
    ? (m.repeatForMinutes === 60 ? 'an hour' : `${m.repeatForMinutes / 60} hours`)
    : `${m.repeatForMinutes} minutes`;
  rules.push(`Remind again every ${m.repeatEveryMinutes} minutes for ${forText}`);
  if (m.notifyCaregiverAfterMinutes != null) {
    const who = caregiverName ? `${caregiverName} (caregiver)` : 'your caregiver';
    rules.push(`Tell ${who} if still missed after ${m.notifyCaregiverAfterMinutes} minutes`);
  }
  return rules;
}
