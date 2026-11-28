// TRUST_PROXY: unset/"false" = no proxy; "true" = trust all (only behind a proxy
// that overwrites the header); a number = trusted hop count (e.g. 1 behind one
// load balancer); anything else is passed to Express as a subnet list.
function parseTrustProxy(value) {
  if (value == null || value === '' || value === 'false') return false;
  if (value === 'true') return true;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

export function loadConfig(environment = process.env) {
  const port = Number(environment.PORT ?? 3000);
  const healthBatchLimit = Number(environment.HEALTH_BATCH_LIMIT ?? 200);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }
  if (!Number.isInteger(healthBatchLimit) || healthBatchLimit < 1 || healthBatchLimit > 500) {
    throw new Error('HEALTH_BATCH_LIMIT must be an integer between 1 and 500');
  }

  const isProduction = environment.NODE_ENV === 'production';
  if (isProduction) {
    if (!environment.DATABASE_URL) throw new Error('DATABASE_URL is required in production');
    if (!environment.JWT_SECRET || environment.JWT_SECRET.length < 32) {
      throw new Error('JWT_SECRET must be at least 32 characters in production');
    }
    if (!environment.WEBHOOK_SECRET) throw new Error('WEBHOOK_SECRET is required in production');
    if (!environment.OPEN_WEARABLES_API_KEY) throw new Error('OPEN_WEARABLES_API_KEY is required in production');
    if (!environment.REDIRECT_ALLOWLIST && !environment.ALLOWED_REDIRECT_URLS) {
      throw new Error('REDIRECT_ALLOWLIST is required in production');
    }
  }

  return {
    port,
    isProduction,
    corsOrigins: (environment.CORS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean),
    trustProxy: parseTrustProxy(environment.TRUST_PROXY),
    databaseUrl: environment.DATABASE_URL,
    jwtSecret: environment.JWT_SECRET,
    healthBatchLimit,
    webhookSecret: environment.WEBHOOK_SECRET,
    openWearablesBaseUrl: environment.OPEN_WEARABLES_BASE_URL,
    openWearablesApiKey: environment.OPEN_WEARABLES_API_KEY,
    redirectAllowlist: environment.REDIRECT_ALLOWLIST || environment.ALLOWED_REDIRECT_URLS || '',

    // Public URL of the app/frontend used to build email action links
    appUrl: environment.APP_URL || environment.PUBLIC_APP_URL || 'http://localhost:4000',

    // Token lifetimes (seconds)
    accessTtlSeconds:  Number(environment.ACCESS_TOKEN_TTL_SECONDS ?? 3600),
    refreshTtlSeconds: Number(environment.REFRESH_TOKEN_TTL_SECONDS ?? 30 * 24 * 3600),

    // Transactional email (Brevo). Loaded in detail via loadBrevoConfig();
    // these are kept for convenience / support address.
    supportEmail: environment.SUPPORT_EMAIL || 'support@fitsure.health',

    // OAuth – set in .env, optional during development
    googleClientId:    environment.GOOGLE_CLIENT_ID    ?? null,
    facebookAppId:     environment.FACEBOOK_APP_ID     ?? null,
    facebookAppSecret: environment.FACEBOOK_APP_SECRET ?? null,
  };
}
