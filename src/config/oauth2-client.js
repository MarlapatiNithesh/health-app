/**
 * Mirrors gamespicnic-api OAuth2ClientProperties.
 *
 * registration → per-provider client credentials + redirect URI (used to
 *                exchange the auth code for an access token)
 * provider     → per-provider token + userinfo endpoints
 *
 * All values come from env so nothing is hard-coded per environment.
 */
export function loadOAuth2Client(env = process.env) {
  return {
    registration: {
      google: {
        clientId:     env.GOOGLE_CLIENT_ID     ?? null,
        clientSecret: env.GOOGLE_CLIENT_SECRET  ?? null,
        redirectUri:  env.GOOGLE_REDIRECT_URI   ?? null,
      },
      facebook: {
        clientId:     env.FACEBOOK_APP_ID       ?? null,
        clientSecret: env.FACEBOOK_APP_SECRET   ?? null,
        redirectUri:  env.FACEBOOK_REDIRECT_URI ?? null,
      },
    },
    provider: {
      google: {
        authorizationUri: env.GOOGLE_AUTH_URI ?? 'https://accounts.google.com/o/oauth2/v2/auth',
        scope:       env.GOOGLE_SCOPE        ?? 'openid email profile',
        tokenUri:    env.GOOGLE_TOKEN_URI    ?? 'https://oauth2.googleapis.com/token',
        userInfoUri: env.GOOGLE_USERINFO_URI ?? 'https://www.googleapis.com/oauth2/v3/userinfo',
      },
      facebook: {
        // Matches gamespicnic-api application.properties (Graph v20.0).
        authorizationUri: env.FACEBOOK_AUTH_URI ?? 'https://www.facebook.com/v20.0/dialog/oauth',
        scope:       env.FACEBOOK_SCOPE        ?? 'public_profile,email',
        tokenUri:    env.FACEBOOK_TOKEN_URI    ?? 'https://graph.facebook.com/v20.0/oauth/access_token',
        userInfoUri: env.FACEBOOK_USERINFO_URI ?? 'https://graph.facebook.com/me?fields=id,email,first_name,last_name,picture.type(large)',
      },
    },
  };
}
