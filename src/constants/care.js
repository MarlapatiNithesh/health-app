export const REFILL_ALERT_DAYS = 7;
export const SHARE_EXPIRY_DAYS = 7;
export const ADHERENCE_WINDOW_DAYS = 14;
export const DEFAULT_SNOOZE_MINUTES = 15;
export const DEFAULT_REMINDER_MINUTES = [1440, 120];

export const INCLUDE_OPTIONS = Object.freeze([
  { key: 'latest_blood_report', label: 'Latest blood report' },
  { key: 'current_medications', label: 'Current medications' },
  { key: 'last_14_days_of_vitals', label: 'Last 14 days of vitals' },
  { key: 'conditions_and_history', label: 'Conditions and history' },
  { key: 'hospital_discharge_summary', label: 'Hospital discharge summary' },
]);
export const INCLUDE_KEYS = INCLUDE_OPTIONS.map((option) => option.key);

export const QUICK_FILTERS = Object.freeze([
  { key: 'latest_blood_report', label: 'Latest blood report' },
  { key: 'current_medications', label: 'Current medications' },
  { key: 'summary', label: 'Summary for a doctor' },
]);

export const DOCUMENT_TYPE_LABELS = Object.freeze({
  lab_report: 'Lab report',
  imaging: 'Imaging report',
  discharge_summary: 'Hospital discharge summary',
  doctor_note: "Doctor's note",
  prescription: 'Prescription',
  other: 'Document',
});

export const COURSE_LABELS = Object.freeze({
  long_term: 'Long-term',
  short_term: 'Short-term',
  acute: 'Acute',
});

export const REPORT_DISCLAIMER =
  'Original lab PDF is kept unchanged under this summary. This summary does not replace advice from your doctor.';
