// Mirrors gamespicnic-api BrevoParams — the variable keys referenced inside the
// Brevo templates. Use these exact names as {{ params.KEY }} in the FitSure
// Brevo templates so the server and templates stay in sync.
export const BrevoParams = Object.freeze({
  USERNAME: 'USERNAME',
  VERIFY_EMAIL_URL: 'VERIFY_EMAIL_URL',
  RESET_PASSWORD_URL: 'RESET_PASSWORD_URL',
  APP_NAME: 'APP_NAME',
  PATIENT_NAME: 'PATIENT_NAME',
  RECIPIENT_NAME: 'RECIPIENT_NAME',
  SHARE_URL: 'SHARE_URL',
  SHARED_ITEMS: 'SHARED_ITEMS',
  EXPIRES_IN_DAYS: 'EXPIRES_IN_DAYS',
  SYMPTOM: 'SYMPTOM',
  MAPS_URL: 'MAPS_URL',
  VITALS_SUMMARY: 'VITALS_SUMMARY',
  MEDICAL_SUMMARY: 'MEDICAL_SUMMARY',
  OCCURRED_AT: 'OCCURRED_AT',
  MEDICATION_NAME: 'MEDICATION_NAME',
  SCHEDULED_TIME: 'SCHEDULED_TIME',
  MINUTES_OVERDUE: 'MINUTES_OVERDUE',
  SUPPORT_EMAIL: 'SUPPORT_EMAIL',
});
