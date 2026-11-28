/**
 * Mirrors gamespicnic-api BrevoConfig — holds the Brevo API key and the
 * FitSure transactional sender identity.
 */
export function loadBrevoConfig(env = process.env) {
  return {
    apiKey:      env.BREVO_API_KEY ?? null,
    senderEmail: env.BREVO_SENDER_EMAIL ?? env.EMAIL_FROM ?? 'no-reply@fitsure.health',
    senderName:  env.BREVO_SENDER_NAME  ?? env.EMAIL_FROM_NAME ?? 'FitSure',
    baseUrl:     env.BREVO_BASE_URL ?? 'https://api.brevo.com/v3',
  };
}
