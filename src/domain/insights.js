export const minutesLabel = (minutes) => {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${h}h ${String(m).padStart(2, '0')}`;
};

export const deltaLabel = (minutes) => {
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(Math.round(minutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${h ? `${h}h ` : ''}${m}m`;
};

/**
 * Deterministic "wellbeing today" card. Rule-based on purpose: the same inputs
 * always give the same card, so it can be tested and explained to a clinician.
 */
export function buildInsight({ sleepMinutes, sleepGoalMinutes, steps, stepsGoal, hasDiabetes, vitalsSteady }) {
  if (sleepMinutes == null && steps == null) return null;

  const shortNight = sleepMinutes != null && sleepMinutes < sleepGoalMinutes;
  const stepsBehind = steps != null && stepsGoal > 0 && steps / stepsGoal < 0.6;
  const sleepText = sleepMinutes != null ? `You slept ${minutesLabel(sleepMinutes)}` : null;
  const walk = {
    key: 'short_walk',
    label: '15 min gentle walk',
    minutes: 15,
  };
  const walkBenefit = hasDiabetes ? 'would help your sugar levels' : 'can lift your energy';

  if (!vitalsSteady) {
    return {
      key: 'review_readings',
      title: 'Check your latest readings',
      body: 'One of your recent readings was outside the usual range. Review it and follow your care plan.',
      suggestion: null,
      source: 'rules',
    };
  }
  if (shortNight && stepsBehind) {
    return {
      key: 'short_night_behind_steps',
      title: 'Steady, but a short night',
      body: `${sleepText} and are behind on your steps today. A short walk after lunch ${walkBenefit}.`,
      suggestion: walk,
      source: 'rules',
    };
  }
  if (shortNight) {
    return {
      key: 'short_night',
      title: 'A short night',
      body: `${sleepText}, below your goal. Take it easy and aim for an earlier night.`,
      suggestion: null,
      source: 'rules',
    };
  }
  if (stepsBehind) {
    return {
      key: 'behind_steps',
      title: 'Time to move',
      body: `You are behind on your steps today. A short walk ${walkBenefit}.`,
      suggestion: walk,
      source: 'rules',
    };
  }
  return {
    key: 'on_track',
    title: 'On track today',
    body: 'Sleep and activity are on track. Keep it up.',
    suggestion: null,
    source: 'rules',
  };
}
