// Reference values used for labels and safety hints. They are defaults, not
// medical advice, and are kept in one place so a clinician can review them.
export const DEFAULT_GOALS = Object.freeze({ steps: 6000, sleepHours: 7, activeMinutes: 20 });
export const SHORT_NIGHT_HOURS = 6;
export const RESTING_HR_RANGE = Object.freeze({ min: 60, max: 100 });
export const SPO2_NORMAL_MIN = 95;
export const GLUCOSE_ALERTS = Object.freeze({ lowBelow: 70, veryHighAtOrAbove: 300 });
export const BP_ALERTS = Object.freeze({ systolic: 180, diastolic: 120 });

export const MANUAL_PROVIDER = 'manual';
export const SLEEP_WINDOW_DAYS = 7;
export const REPORT_WINDOW_DAYS = 14;
export const ML_PER_GLASS = 250;

export const DEFAULT_MISSED_DOSE = Object.freeze({
  enabled: true,
  repeatEveryMinutes: 30,
  repeatForMinutes: 120,
  maxReminders: 3,
  notifyCaregiverAfterMinutes: 120,
  criticalNotifyAfterMinutes: 30,
  preReminderMinutes: 15,
  caregiverContactId: null,
});

export const DEFAULT_MISSED_MEAL = Object.freeze({
  enabled: true,
  notifyGuardianAfterMinutes: 60,
  preReminderMinutes: 15,
});

export const DEFAULT_SLEEP_SCHEDULE = Object.freeze({
  enabled: true,
  fastingStartsAt: '21:30',
  bedtime: '22:30',
  wakeTime: '07:00',
  quietHoursEnabled: true,
});

export const DEFAULT_EMERGENCY_NUMBER = '112';

// Only the low-blood-sugar steps come from the product design. The other
// protocols are deliberately minimal "get help" guidance and are marked
// source:"default" so they are replaced by the patient's own care plan.
export const DEFAULT_PROTOCOLS = Object.freeze([
  {
    key: 'low_blood_sugar',
    title: 'Low blood sugar',
    subtitle: 'shaky, sweaty, confused',
    steps: [
      { text: 'Sit down now. Do not drive or walk alone.' },
      { text: 'Take 15 g of fast sugar: 3 glucose tablets or 150 ml of juice.' },
      { text: 'Wait 15 minutes, then check your sugar.', timerMinutes: 15 },
      { text: 'Still below 70 mg/dL or still unwell? Repeat step 2 once.' },
    ],
    warning: { title: 'Confused, cannot swallow, or fainted?', text: 'Call {number}. Give nothing to eat or drink.' },
  },
  {
    key: 'very_high_sugar',
    title: 'Very high sugar',
    subtitle: 'very thirsty, tired, nauseous',
    steps: [
      { text: 'Call your doctor or care team now.' },
      { text: 'If you are vomiting, confused or having trouble breathing, call {number}.' },
    ],
    warning: null,
  },
  {
    key: 'chest_pain',
    title: 'Chest pain',
    subtitle: 'pressure, tightness, pain spreading',
    steps: [
      { text: 'Call {number} now.' },
      { text: 'Stop what you are doing and sit down. Do not drive yourself.' },
    ],
    warning: null,
  },
  {
    key: 'very_high_bp',
    title: 'Very high blood pressure',
    subtitle: 'severe headache, blurred vision',
    steps: [
      { text: 'Sit quietly for 5 minutes, then check your blood pressure again.' },
      { text: 'Still very high, or chest pain, weakness or confusion? Call {number}.' },
    ],
    warning: null,
  },
  {
    key: 'hard_to_breathe',
    title: 'Hard to breathe',
    subtitle: 'short of breath, wheezing',
    steps: [
      { text: 'Call {number} now.' },
      { text: 'Sit upright and try to stay calm.' },
    ],
    warning: null,
  },
]);
