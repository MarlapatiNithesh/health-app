import { BP_ALERTS, GLUCOSE_ALERTS } from '../constants/vitals.js';

/**
 * Turns one health reading into a plain-language status for the history screens.
 * level: 'good' | 'watch' | 'high' | 'low' | 'urgent' | 'info'.
 * These are general guides, not a diagnosis; the app always tells people to follow their doctor's targets.
 */
const status = (level, label) => ({ level, label });

export function describeReading({ metric, value, systolic, diastolic }) {
  switch (metric) {
    case 'blood_pressure': {
      if (systolic >= BP_ALERTS.systolic || diastolic >= BP_ALERTS.diastolic) return status('urgent', 'Very high');
      if (systolic >= 140 || diastolic >= 90) return status('high', 'High');
      if (systolic >= 130 || diastolic >= 80) return status('watch', 'A little high');
      if (systolic < 90 || diastolic < 60) return status('low', 'Low');
      return status('good', 'Good');
    }
    case 'blood_glucose': {
      if (value < GLUCOSE_ALERTS.lowBelow) return status('urgent', 'Low');
      if (value >= GLUCOSE_ALERTS.veryHighAtOrAbove) return status('urgent', 'Very high');
      if (value > 180) return status('high', 'High');
      if (value > 140) return status('watch', 'A little high');
      return status('good', 'Good');
    }
    case 'heart_rate':
    case 'resting_heart_rate': {
      if (value < 50) return status('low', 'Low');
      if (value > 120) return status('high', 'Fast');
      if (value > 100) return status('watch', 'A little fast');
      return status('good', 'Good');
    }
    case 'spo2': {
      if (value < 90) return status('urgent', 'Low');
      if (value < 95) return status('watch', 'A little low');
      return status('good', 'Good');
    }
    default:
      return status('info', 'Recorded');
  }
}

export const METRIC_LABELS = Object.freeze({
  blood_pressure: 'Blood pressure',
  blood_glucose: 'Blood sugar',
  heart_rate: 'Heart rate',
  resting_heart_rate: 'Resting heart rate',
  spo2: 'Oxygen level',
  weight: 'Weight',
});
