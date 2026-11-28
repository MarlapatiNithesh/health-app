/**
 * Mirrors gamespicnic-api EmailTemplates enum.
 *
 * Each FitSure transactional email maps to a Brevo template ID. The templates
 * themselves live in the Brevo dashboard (branded "FitSure"); the server only
 * references them by ID and passes params. IDs are read from env so they can
 * differ per environment, with the documented production IDs as defaults.
 */
function templateId(envVar, fallback) {
  const v = process.env[envVar];
  const n = v != null && v !== '' ? Number(v) : fallback;
  return Number.isFinite(n) ? n : fallback;
}

export const EmailTemplates = Object.freeze({
  VERIFY_EMAIL:     { name: 'VERIFY_EMAIL',     get id() { return templateId('BREVO_TPL_VERIFY_EMAIL', 1); } },
  RESET_PASSWORD:   { name: 'RESET_PASSWORD',   get id() { return templateId('BREVO_TPL_RESET_PASSWORD', 2); } },
  PASSWORD_CHANGED: { name: 'PASSWORD_CHANGED', get id() { return templateId('BREVO_TPL_PASSWORD_CHANGED', 3); } },
  WELCOME:          { name: 'WELCOME',          get id() { return templateId('BREVO_TPL_WELCOME', 4); } },
  SHARE_SUMMARY:    { name: 'SHARE_SUMMARY',    get id() { return templateId('BREVO_TPL_SHARE_SUMMARY', 5); } },
  EMERGENCY_ALERT:  { name: 'EMERGENCY_ALERT',  get id() { return templateId('BREVO_TPL_EMERGENCY_ALERT', 6); } },
  MISSED_DOSE_CAREGIVER: { name: 'MISSED_DOSE_CAREGIVER', get id() { return templateId('BREVO_TPL_MISSED_DOSE_CAREGIVER', 7); } },
});
