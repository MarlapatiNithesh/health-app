/**
 * Mirrors gamespicnic-api BrevoConfig — holds the Brevo API key and the
 * FitSure transactional sender identity.
 */
export function loadBrevoConfig(env = process.env) {
  const rawKey = env.BREVO_API_KEY ?? null;
  const smtpPass = env.BREVO_SMTP_PASS ?? env.SMTP_PASS ?? (rawKey?.startsWith('xsmtpsib-') ? rawKey : null);
  return {
    apiKey:      rawKey,
    senderEmail: env.BREVO_SENDER_EMAIL ?? env.EMAIL_FROM ?? 'no-reply@fitsure.health',
    senderName:  env.BREVO_SENDER_NAME  ?? env.EMAIL_FROM_NAME ?? 'FitSure',
    baseUrl:     env.BREVO_BASE_URL ?? 'https://api.brevo.com/v3',
    smtpHost:    env.BREVO_SMTP_HOST ?? env.SMTP_HOST ?? 'smtp-relay.brevo.com',
    smtpPort:    Number(env.BREVO_SMTP_PORT ?? env.SMTP_PORT ?? 587),
    smtpUser:    env.BREVO_SMTP_USER ?? env.SMTP_USER ?? env.BREVO_SENDER_EMAIL ?? env.EMAIL_FROM ?? 'no-reply@fitsure.health',
    smtpPass,
  };
}
