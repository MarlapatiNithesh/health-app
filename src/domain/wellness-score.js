const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/** Membership tier shown in the app, derived from the 0-100 wellness score. */
export const tierFor = (score) => (score >= 85 ? 'platinum' : score >= 70 ? 'gold' : score >= 50 ? 'silver' : 'bronze');

function activityPoints({ steps, activeCalories, workoutMins }) {
  if (!(steps > 0 || activeCalories > 0 || workoutMins > 0)) return null;
  const stepPoints = Math.min(30, Math.round((steps / 10000) * 30));
  let bonus = 0;
  if (activeCalories >= 300 || workoutMins >= 30) bonus = 5;
  else if (activeCalories >= 150 || workoutMins >= 15) bonus = 3;
  else if (steps >= 10000) bonus = 5;
  return Math.min(35, stepPoints + bonus);
}

function sleepPoints(sleepMinutes, hrv) {
  if (!(sleepMinutes > 0)) return null;
  let points;
  if (sleepMinutes >= 420 && sleepMinutes <= 540) points = 25;
  else if (sleepMinutes >= 360 && sleepMinutes < 420) points = 20;
  else if (sleepMinutes >= 300 && sleepMinutes < 360) points = 14;
  else points = 8;
  if (hrv && hrv >= 40) points += 5;
  else if (hrv && hrv >= 30) points += 3;
  else if (sleepMinutes >= 420) points += 5;
  return Math.min(30, points);
}

function vitalsPoints(restingHr, spo2) {
  if (restingHr === null && spo2 === null) return null;
  let points = 0;
  if (restingHr === null) points += 11;
  else if (restingHr >= 50 && restingHr <= 72) points += 15;
  else if (restingHr > 72 && restingHr <= 82) points += 11;
  else if (restingHr > 82 && restingHr <= 95) points += 7;
  else points += 3;
  if (spo2 === null) points += 7;
  else if (spo2 >= 96) points += 10;
  else if (spo2 >= 94) points += 7;
  else points += 3;
  return Math.min(25, points);
}

function biometricsPoints(heightCm, weightKg) {
  if (!heightCm || !weightKg) return null;
  const bmi = weightKg / ((heightCm / 100) ** 2);
  if (bmi >= 18.5 && bmi <= 24.9) return 10;
  if (bmi > 24.9 && bmi <= 27.5) return 8;
  return 7;
}

/** Combines activity, sleep, vitals and body metrics into a 10-100 wellness score and tier. */
export function scoreWellness({ steps, activeCalories, workoutMins, sleepMinutes, restingHr, spo2, hrv, heightCm, weightKg, date }) {
  const activity = activityPoints({ steps, activeCalories, workoutMins });
  const sleep = sleepPoints(sleepMinutes, hrv);
  const vitals = vitalsPoints(restingHr, spo2);
  const biometrics = biometricsPoints(heightCm, weightKg);

  const parts = [[activity, 35], [sleep, 30], [vitals, 25], [biometrics, 10]].filter(([earned]) => earned !== null);
  const earned = parts.reduce((sum, [e]) => sum + e, 0);
  const possible = parts.reduce((sum, [, max]) => sum + max, 0);
  const score = clamp(possible > 0 ? Math.round((earned / possible) * 100) : 50, 10, 100);

  return {
    score,
    overallScore: score,
    tier: tierFor(score),
    categoryScores: {
      activity: possible > 0 ? Math.round(((activity ?? 0) / 35) * 100) : 50,
      sleep: sleepMinutes > 0 ? Math.round(((sleep ?? 0) / 30) * 100) : 75,
      vitals: vitals !== null ? Math.round((vitals / 25) * 100) : 80,
      biometrics: biometrics ? Math.round((biometrics / 10) * 100) : 50,
    },
    metrics: { steps, sleepMinutes, activeCalories, workoutMins, restingHeartRate: restingHr, spo2, hrv, date },
  };
}
