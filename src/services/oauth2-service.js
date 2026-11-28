import { OAuth2Constants } from '../constants/oauth2-constants.js';
import { ApplicationError } from '../errors/application-error.js';
import { logger } from '../logger.js';

/** Linking by email is only safe when the provider vouches for it; otherwise anyone could claim a victim's address. */
export function assertEmailVerified(flag) {
  if (flag !== true && flag !== 'true') {
    throw new ApplicationError('Your provider has not verified this email address', 401, 'oauth_email_unverified');
  }
}

/**
 * Authorization-code OAuth client, mirroring gamespicnic-api AuthServiceImpl's
 * Google/Facebook code-exchange methods:
 *
 *   1. exchange the auth `code` at the provider token endpoint  → access_token
 *   2. call the provider userinfo endpoint with that token      → profile
 *   3. return a normalised { uid, email, displayName, avatarUrl }
 *
 * The find-or-create + token issuance stays in AuthService (#oauthLogin), so
 * both the SDK-token flow and this code flow converge on the same logic.
 */
export class OAuth2Service {
  constructor(oauthClient) {
    this.cfg = oauthClient; // from loadOAuth2Client()
  }

  authorizationUrl(provider, state) {
    const registration = this.cfg.registration[provider];
    const endpoints = this.cfg.provider[provider];
    if (!registration || !registration.clientId || !registration.redirectUri) {
      throw new ApplicationError(`${provider} sign-in is not configured`, 503, 'oauth_not_configured');
    }
    const params = new URLSearchParams({
      client_id: registration.clientId,
      redirect_uri: registration.redirectUri,
      response_type: 'code',
      scope: endpoints.scope,
      state,
    });
    return `${endpoints.authorizationUri}?${params}`;
  }

  async exchangeGoogleCode(code, redirectUri = null) {
    const reg = this.cfg.registration.google;
    const prov = this.cfg.provider.google;
    const token = await this.#exchangeCode('google', prov.tokenUri, {
      [OAuth2Constants.CODE]: code,
      [OAuth2Constants.CLIENT_ID]: reg.clientId,
      [OAuth2Constants.CLIENT_SECRET]: reg.clientSecret,
      [OAuth2Constants.REDIRECT_URI]: redirectUri ?? reg.redirectUri,
      [OAuth2Constants.GRANT_TYPE]: OAuth2Constants.AUTHORIZATION_CODE,
    });
    const info = await this.#getUserInfo(prov.userInfoUri, token);
    return this.#normaliseGoogle(info);
  }

  async exchangeFacebookCode(code, redirectUri = null) {
    const reg = this.cfg.registration.facebook;
    const prov = this.cfg.provider.facebook;
    // Facebook accepts the same form params; grant_type is not required.
    const token = await this.#exchangeCode('facebook', prov.tokenUri, {
      [OAuth2Constants.CODE]: code,
      [OAuth2Constants.CLIENT_ID]: reg.clientId,
      [OAuth2Constants.CLIENT_SECRET]: reg.clientSecret,
      [OAuth2Constants.REDIRECT_URI]: redirectUri ?? reg.redirectUri,
    });
    const info = await this.#getUserInfo(prov.userInfoUri, token);
    return this.#normaliseFacebook(info);
  }

  async #exchangeCode(provider, tokenUri, params) {
    if (!params[OAuth2Constants.CODE]) {
      throw new ApplicationError('Authorization code is required', 400, 'validation_error');
    }
    if (!params[OAuth2Constants.CLIENT_ID] || !params[OAuth2Constants.CLIENT_SECRET]) {
      throw new ApplicationError(`${provider} OAuth is not configured`, 500, 'oauth_not_configured');
    }
    const body = new URLSearchParams(
      Object.fromEntries(Object.entries(params).filter(([, v]) => v != null)),
    );
    let data;
    try {
      const res = await fetch(tokenUri, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body,
      });
      data = await res.json().catch(() => ({}));
      if (!res.ok) {
        logger.error(`[oauth] ${provider} token exchange failed`, { status: res.status, data });
        throw new ApplicationError(`${provider} token exchange failed`, 401, 'oauth_error');
      }
    } catch (err) {
      if (err instanceof ApplicationError) throw err;
      logger.error(`[oauth] ${provider} token request error`, { err: err.message });
      throw new ApplicationError(`${provider} sign-in failed`, 401, 'oauth_error');
    }
    const accessToken = data[OAuth2Constants.ACCESS_TOKEN];
    if (!accessToken) {
      throw new ApplicationError(`Invalid response from ${provider} auth code`, 401, 'oauth_error');
    }
    return accessToken;
  }

  async #getUserInfo(userInfoUri, accessToken) {
    try {
      const res = await fetch(userInfoUri, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      });
      const info = await res.json().catch(() => null);
      if (!res.ok || !info) {
        logger.error('[oauth] userinfo failed', { status: res.status });
        throw new ApplicationError('Failed to fetch user info', 401, 'oauth_error');
      }
      return info;
    } catch (err) {
      if (err instanceof ApplicationError) throw err;
      throw new ApplicationError('Failed to fetch user info', 401, 'oauth_error');
    }
  }

  #normaliseGoogle(info) {
    const email = info[OAuth2Constants.EMAIL];
    if (!email) throw new ApplicationError('Google account does not provide email', 400, 'oauth_no_email');
    assertEmailVerified(info.email_verified);
    const displayName = info[OAuth2Constants.NAME]
      ?? ([info[OAuth2Constants.GIVEN_NAME], info[OAuth2Constants.FAMILY_NAME]].filter(Boolean).join(' ') || null);
    return {
      uid: info[OAuth2Constants.SUB] ?? info[OAuth2Constants.ID],
      email,
      displayName,
      avatarUrl: info[OAuth2Constants.PICTURE] ?? null,
    };
  }

  #normaliseFacebook(info) {
    const email = info[OAuth2Constants.EMAIL];
    if (!email) throw new ApplicationError('Facebook account does not provide email', 400, 'oauth_no_email');
    const displayName = info[OAuth2Constants.NAME]
      ?? ([info[OAuth2Constants.FIRST_NAME], info[OAuth2Constants.LAST_NAME]].filter(Boolean).join(' ') || null);
    const picture = info[OAuth2Constants.PICTURE];
    const avatarUrl = typeof picture === 'object' ? (picture?.data?.url ?? null) : (picture ?? null);
    return {
      uid: info[OAuth2Constants.ID] ?? info[OAuth2Constants.SUB],
      email,
      displayName,
      avatarUrl,
    };
  }
}
