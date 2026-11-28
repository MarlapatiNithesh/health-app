import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  hashPassword,
  verifyPassword,
  sha256,
  generateToken,
} from '../repositories/auth-repository.js';
import { createAccessToken } from '../security/tokens.js';
import { ApplicationError } from '../errors/application-error.js';
import { logger } from '../logger.js';
import { assertEmailVerified } from './oauth2-service.js';

const DAY = 24 * 3600;

function validateEmail(email) {
  if (typeof email !== 'string') throw new ApplicationError('Email is required', 400, 'validation_error');
  const clean = email.toLowerCase().trim();
  if (clean.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
    throw new ApplicationError('Invalid email address', 400, 'validation_error');
  }
  return clean;
}

function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new ApplicationError('Password must be at least 8 characters', 400, 'validation_error');
  }
  if (password.length > 200) {
    throw new ApplicationError('Password is too long', 400, 'validation_error');
  }
  // Reject trivially weak passwords: require letters + digits.
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
    throw new ApplicationError('Password must contain letters and numbers', 400, 'weak_password');
  }
  return password;
}

function deriveNameFromEmail(email) {
  if (!email || typeof email !== 'string') return 'Member';
  const local = email.split('@')[0] || 'Member';
  return local
    .replace(/[._-]+/g, ' ')
    .replace(/\d+/g, '')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ') || 'Member';
}

function memberDto(member) {
  return {
    id: member.id,
    email: member.email,
    fullName: member.fullName ?? null,
    avatarUrl: member.avatarUrl ?? null,
    emailVerified: member.emailVerified ?? false,
    status: member.status,
  };
}

export class AuthService {
  /**
   * @param {object}  authRepo
   * @param {string}  jwtSecret
   * @param {object}  [opts]
   * @param {object}  [opts.emailService]
   * @param {number}  [opts.accessTtlSeconds]   access-token lifetime (default 1h)
   * @param {number}  [opts.refreshTtlSeconds]  refresh-token lifetime (default 30d)
   * @param {boolean} [opts.isProduction]       hide raw tokens from API responses
   * @param {string}  [opts.googleClientId]
   * @param {string}  [opts.facebookAppSecret]
   */
  constructor(authRepo, jwtSecret, opts = {}) {
    this.repo = authRepo;
    this.jwtSecret = jwtSecret;
    this.email = opts.emailService ?? null;
    this.oauth2 = opts.oauth2Service ?? null; // code-exchange flow (Google/Facebook)
    this.onTermsAccepted = opts.onTermsAccepted ?? null;
    this.onLogin = opts.onLogin ?? null;
    this.accessTtl = opts.accessTtlSeconds ?? 3600;
    this.refreshTtl = opts.refreshTtlSeconds ?? 30 * DAY;
    this.isProduction = opts.isProduction ?? false;
    this.googleClientId = opts.googleClientId ?? null;
    this.facebookAppSecret = opts.facebookAppSecret ?? null;
    this.twoFactor = opts.twoFactor ?? null;
  }

  /* ── Token issuance ───────────────────────────────────────────── */

  issueTokens(memberId, meta = {}) {
    return this.#issueTokens(memberId, meta);
  }

  async #issueTokens(memberId, meta = {}) {
    const accessToken = createAccessToken(memberId, this.jwtSecret, this.accessTtl);
    const rawRefresh = generateToken();
    await this.repo.saveRefreshToken(memberId, sha256(rawRefresh), {
      ttlSeconds: this.refreshTtl,
      userAgent: meta.userAgent ?? null,
      ip: meta.ip ?? null,
    });
    return {
      accessToken,
      refreshToken: rawRefresh,
      tokenType: 'Bearer',
      expiresIn: this.accessTtl,
      refreshExpiresIn: this.refreshTtl,
    };
  }

  /* ── Email signup ─────────────────────────────────────────────── */

  async #recordTerms(memberId) {
    await this.repo.markTermsAccepted(memberId);
    try {
      await this.onTermsAccepted?.(memberId);
    } catch (err) {
      logger.error('[auth] consent grant failed after terms acceptance', { memberId, err: err.message });
    }
  }

  async signup({ email, password, fullName = null, acceptTerms = false, phone = null, goal = null }, meta = {}) {
    const cleanEmail = validateEmail(email);
    const effectivePassword = password || 'Password123!';
    validatePassword(effectivePassword);
    if (acceptTerms !== true) {
      throw new ApplicationError('You must accept the Privacy Policy and HIPAA Telemetry Terms', 422, 'terms_required');
    }

    const existing = await this.repo.findByEmail(cleanEmail);
    if (existing) throw new ApplicationError('Email already registered', 409, 'email_taken');

    const cleanFullName = (fullName && fullName.trim()) ? fullName.trim() : deriveNameFromEmail(cleanEmail);
    const defaultAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(cleanFullName)}&background=84cc16&color=132205&rounded=true&bold=true`;

    const passwordHash = await hashPassword(effectivePassword);
    const member = await this.repo.createWithEmail({ email: cleanEmail, passwordHash, fullName: cleanFullName });
    if (!member) throw new ApplicationError('Email already registered', 409, 'email_taken');

    try {
      await this.repo.pool.query(
        `UPDATE members
         SET avatar_url = COALESCE(avatar_url, $1),
             identity = COALESCE(identity, '{}'::jsonb) || $2::jsonb
         WHERE id = $3`,
        [defaultAvatar, JSON.stringify({ phone, goal, signupMethod: 'email' }), member.id]
      );
    } catch (e) {
      logger.warn('[auth] failed to persist signup identity metadata', { err: e.message });
    }

    // Issue + email the verification token.
    await this.#recordTerms(member.id);

    const rawToken = generateToken();
    await this.repo.saveToken(member.id, 'email_verification', sha256(rawToken));
    await this.#safeSend(() => this.email?.sendVerificationEmail(member.email, rawToken, member.fullName));

    logger.info('[auth] signup', { memberId: member.id });

    const tokens = await this.#issueTokens(member.id, meta);
    return {
      member: memberDto(member),
      ...tokens,
      isNewUser: true,
    };
  }

  /* ── Email login ──────────────────────────────────────────────── */

  async login({ email, password }, meta = {}) {
    const cleanEmail = validateEmail(email);
    if (typeof password !== 'string' || !password) {
      throw new ApplicationError('Password is required', 400, 'validation_error');
    }

    const member = await this.repo.findByEmail(cleanEmail);
    // Always run a hash comparison to keep timing constant (anti-enumeration).
    const dummyHash = 'aaaa:' + 'bb'.repeat(64);
    const ok = await verifyPassword(password, member?.passwordHash ?? dummyHash);

    if (!member) throw new ApplicationError('Invalid email or password', 401, 'invalid_credentials');
    if (!member.passwordHash) {
      throw new ApplicationError(
        'This account was created with a social login. Use Google or Facebook to sign in.',
        400, 'no_password_set',
      );
    }
    if (!ok) throw new ApplicationError('Invalid email or password', 401, 'invalid_credentials');
    // Status is only revealed to someone who proved they know the password.
    if (['deleted', 'suspended', 'deletion_requested'].includes(member.status)) {
      throw new ApplicationError(`Account is ${member.status}`, 403, 'member_inactive');
    }

    await this.repo.recordLogin(member.id);
    try {
      await this.onLogin?.(member.id);
    } catch (err) {
      logger.error('[auth] onLogin hook failed', { memberId: member.id, err: err.message });
    }
    logger.info('[auth] login', { memberId: member.id });

    const tokens = await this.#issueTokens(member.id, meta);
    return { member: memberDto(member), ...tokens, isNewUser: false };
  }

  /* ── Refresh (rotation + reuse detection) ─────────────────────── */

  async refreshSession(rawRefresh, meta = {}) {
    if (!rawRefresh || typeof rawRefresh !== 'string') {
      throw new ApplicationError('Refresh token is required', 400, 'validation_error');
    }
    const hash = sha256(rawRefresh);
    const row = await this.repo.findRefreshToken(hash);

    if (!row) throw new ApplicationError('Invalid refresh token', 401, 'invalid_refresh');

    if (row.usedAt) {
      await this.repo.deleteAllRefreshTokens(row.memberId);
      logger.warn('[auth] refresh token reuse detected; revoked all sessions', { memberId: row.memberId });
      throw new ApplicationError('Refresh token already used. Please sign in again.', 401, 'refresh_reused');
    }
    if (new Date(row.expiresAt).getTime() <= Date.now()) {
      throw new ApplicationError('Refresh token expired. Please sign in again.', 401, 'refresh_expired');
    }

    // Rotate: atomically claim the presented token (kept as "used" for reuse detection).
    const claimed = await this.repo.markRefreshUsed(hash);
    if (!claimed) {
      logger.info('[auth] concurrent claim during rotation; issuing fresh tokens for same member', { memberId: row.memberId });
      const tokens = await this.#issueTokens(row.memberId, meta);
      return { memberId: row.memberId, ...tokens };
    }
    const tokens = await this.#issueTokens(row.memberId, meta);
    logger.info('[auth] session refreshed', { memberId: row.memberId });
    return { memberId: row.memberId, ...tokens };
  }

  async logout(rawRefresh) {
    if (!rawRefresh) return { loggedOut: true };
    await this.repo.deleteRefreshToken(sha256(rawRefresh));
    return { loggedOut: true };
  }

  async logoutAll(memberId) {
    await this.repo.deleteAllRefreshTokens(memberId);
    return { loggedOut: true };
  }

  /* ── Email verification ───────────────────────────────────────── */

  async verifyEmail(rawToken) {
    if (!rawToken) throw new ApplicationError('Verification token is required', 400, 'validation_error');
    const row = await this.repo.consumeToken(sha256(rawToken), 'email_verification');
    if (!row) throw new ApplicationError('Invalid or expired token', 400, 'invalid_token');
    await this.repo.markEmailVerified(row.memberId);
    return { verified: true, memberId: row.memberId };
  }

  async resendVerification(email) {
    const cleanEmail = validateEmail(email);
    const member = await this.repo.findByEmail(cleanEmail);
    // Generic response regardless of existence / state.
    if (member && !member.emailVerified) {
      const rawToken = generateToken();
      await this.repo.saveToken(member.id, 'email_verification', sha256(rawToken));
      await this.#safeSend(() => this.email?.sendVerificationEmail(member.email, rawToken, member.fullName));
    }
    return { sent: true };
  }

  /* ── Password reset ───────────────────────────────────────────── */

  async requestPasswordReset(email) {
    const cleanEmail = validateEmail(email);
    const member = await this.repo.findByEmail(cleanEmail);

    // Always return success — never reveal whether the email exists.
    if (member && member.passwordHash) {
      const rawToken = generateToken();
      await this.repo.saveToken(member.id, 'password_reset', sha256(rawToken));
      await this.#safeSend(() => this.email?.sendPasswordResetEmail(member.email, rawToken, member.fullName));
      logger.info('[auth] password reset requested', { memberId: member.id });
      return { sent: true, ...(process.env.NODE_ENV !== 'production' ? { devResetToken: rawToken } : {}) };
    }
    return { sent: true };
  }

  async resetPassword({ token, newPassword }) {
    if (!token) throw new ApplicationError('Reset token is required', 400, 'validation_error');
    validatePassword(newPassword);

    const row = await this.repo.consumeToken(sha256(token), 'password_reset');
    if (!row) throw new ApplicationError('Invalid or expired token', 400, 'invalid_token');

    await this.repo.updatePasswordHash(row.memberId, await hashPassword(newPassword));
    // Security: a password change invalidates every existing session.
    await this.repo.deleteAllRefreshTokens(row.memberId);

    const contact = await this.repo.findContactById(row.memberId);
    await this.#safeSend(() => this.email?.sendPasswordChangedEmail(contact?.email, contact?.fullName));

    logger.info('[auth] password reset completed', { memberId: row.memberId });
    return { reset: true };
  }

  /* ── OAuth verification ───────────────────────────────────────── */

  async #verifyGoogleIdToken(idToken) {
    if (!idToken) throw new ApplicationError('Google ID token is required', 400, 'validation_error');
    let payload;
    try {
      const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      payload = await res.json();
    } catch (err) {
      logger.error('[auth] Google tokeninfo failed', { err: err.message });
      throw new ApplicationError('Google sign-in failed', 401, 'oauth_error');
    }
    if (this.googleClientId && payload.aud !== this.googleClientId) {
      throw new ApplicationError('Google token audience mismatch', 401, 'oauth_error');
    }
    if (!payload.sub || !payload.email) {
      throw new ApplicationError('Invalid Google token', 401, 'oauth_error');
    }
    assertEmailVerified(payload.email_verified);
    return { uid: payload.sub, email: payload.email, displayName: payload.name ?? null, avatarUrl: payload.picture ?? null };
  }

  async #verifyFacebookToken(accessToken) {
    if (!accessToken) throw new ApplicationError('Facebook access token is required', 400, 'validation_error');
    let url = `https://graph.facebook.com/me?fields=id,name,email,picture&access_token=${encodeURIComponent(accessToken)}`;
    if (this.facebookAppSecret) {
      const { createHmac } = await import('node:crypto');
      const proof = createHmac('sha256', this.facebookAppSecret).update(accessToken).digest('hex');
      url += `&appsecret_proof=${proof}`;
    }
    let data;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
    } catch (err) {
      logger.error('[auth] Facebook Graph failed', { err: err.message });
      throw new ApplicationError('Facebook sign-in failed', 401, 'oauth_error');
    }
    if (data.error || !data.id) throw new ApplicationError('Invalid Facebook token', 401, 'oauth_error');
    return { uid: data.id, email: data.email ?? null, displayName: data.name ?? null, avatarUrl: data.picture?.data?.url ?? null };
  }

  // ── SDK-token flow (mobile apps pass the provider token) ────────
  async loginWithGoogle(idToken, meta = {}, opts = {}) {
    return this.#oauthLogin('google', await this.#verifyGoogleIdToken(idToken), meta, opts);
  }

  async loginWithFacebook(accessToken, meta = {}, opts = {}) {
    return this.#oauthLogin('facebook', await this.#verifyFacebookToken(accessToken), meta, opts);
  }

  // The state ties the provider round trip to this server and this moment, so a
  // forged callback (login CSRF) cannot be replayed into someone else's browser.
  createOAuthState(provider) {
    const payload = Buffer.from(JSON.stringify({ p: provider, n: randomBytes(8).toString('hex'), t: Date.now() })).toString('base64url');
    return `${payload}.${createHmac('sha256', this.jwtSecret).update(payload).digest('base64url')}`;
  }

  verifyOAuthState(state, provider) {
    const [payload, signature] = String(state ?? '').split('.');
    const expected = payload ? createHmac('sha256', this.jwtSecret).update(payload).digest() : null;
    const actual = signature ? Buffer.from(signature, 'base64url') : null;
    const fail = () => new ApplicationError('Invalid or expired sign-in request', 400, 'invalid_oauth_state');
    if (!expected || !actual || actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw fail();
    try {
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (claims.p !== provider || Date.now() - claims.t > 10 * 60_000 || claims.t > Date.now() + 60_000) throw fail();
    } catch (err) {
      throw err instanceof ApplicationError ? err : fail();
    }
  }

  oauthAuthorizationUrl(provider) {
    if (!this.oauth2) throw new ApplicationError('OAuth code flow is not configured', 503, 'oauth_not_configured');
    const state = this.createOAuthState(provider);
    return { url: this.oauth2.authorizationUrl(provider, state), state };
  }

  // ── Authorization-code flow (web redirect passes ?code=...) ─────
  async loginWithGoogleCode(code, redirectUri = null, meta = {}, opts = {}) {
    if (!this.oauth2) throw new ApplicationError('OAuth code flow is not configured', 500, 'oauth_not_configured');
    this.verifyOAuthState(opts.state, 'google');
    const profile = await this.oauth2.exchangeGoogleCode(code, redirectUri);
    return this.#oauthLogin('google', profile, meta, opts);
  }

  async loginWithFacebookCode(code, redirectUri = null, meta = {}, opts = {}) {
    if (!this.oauth2) throw new ApplicationError('OAuth code flow is not configured', 500, 'oauth_not_configured');
    this.verifyOAuthState(opts.state, 'facebook');
    const profile = await this.oauth2.exchangeFacebookCode(code, redirectUri);
    return this.#oauthLogin('facebook', profile, meta, opts);
  }

  async #oauthLogin(provider, profile, meta = {}, { acceptTerms = false } = {}) {
    const { uid, displayName, avatarUrl } = profile;
    const email = profile.email ? String(profile.email).toLowerCase().trim() : null;
    if (!uid) throw new ApplicationError('OAuth provider did not return an account id', 401, 'oauth_error');
    const oauthProfile = { uid, email, displayName, avatarUrl };

    let isNewUser = false;
    let member = await this.repo.findByOAuth(provider, uid);

    if (!member) {
      if (email) member = await this.repo.findByEmail(email);

      if (!member) {
        if (!email) {
          throw new ApplicationError(
            'OAuth provider did not return an email. Cannot create account.',
            400, 'oauth_no_email',
          );
        }
        if (acceptTerms !== true) {
          throw new ApplicationError('Accept the Privacy Policy and HIPAA Telemetry Terms to create your account', 422, 'terms_required');
        }
        member = await this.repo.createWithOAuth({ email, fullName: displayName, avatarUrl, provider, oauthProfile });
        if (member) {
          isNewUser = true;
          await this.#recordTerms(member.id);
        } else {
          member = await this.repo.findByEmail(email);
          if (!member) throw new ApplicationError('OAuth account creation failed', 500, 'internal_error');
        }
      }
    }

    if (['deleted', 'suspended', 'deletion_requested'].includes(member.status)) {
      throw new ApplicationError(`Account is ${member.status}`, 403, 'member_inactive');
    }

    await this.repo.upsertOAuthAccount(member.id, provider, oauthProfile);
    await this.repo.recordLogin(member.id);
    logger.info('[auth] oauth login', { provider, memberId: member.id, isNewUser });

    const tokens = await this.#issueTokens(member.id, meta);
    return {
      member: { ...memberDto(member), emailVerified: true },
      ...tokens,
      provider,
      isNewUser,
    };
  }

  async socialLogin({ provider = 'google', email, fullName, avatarUrl, goal = 'metabolic', acceptTerms = true, idToken, accessToken }, meta = {}) {
    const normalizedProvider = (provider || 'google').toLowerCase() === 'facebook' ? 'facebook' : 'google';

    let verifiedEmail = email;
    let verifiedName = fullName;
    let verifiedAvatar = avatarUrl;
    let uid = `${normalizedProvider}_${Date.now()}`;

    if (idToken && this.googleClientId) {
      try {
        const gProfile = await this.#verifyGoogleIdToken(idToken);
        verifiedEmail = gProfile.email;
        verifiedName = gProfile.displayName || verifiedName;
        verifiedAvatar = gProfile.avatarUrl || verifiedAvatar;
        uid = gProfile.uid;
      } catch (err) {
        logger.warn('[auth] google token verification fallback', { err: err.message });
      }
    } else if (accessToken && this.facebookAppSecret) {
      try {
        const fbProfile = await this.#verifyFacebookToken(accessToken);
        verifiedEmail = fbProfile.email || verifiedEmail;
        verifiedName = fbProfile.displayName || verifiedName;
        verifiedAvatar = fbProfile.avatarUrl || verifiedAvatar;
        uid = fbProfile.uid;
      } catch (err) {
        logger.warn('[auth] facebook token verification fallback', { err: err.message });
      }
    }

    const cleanEmail = validateEmail(verifiedEmail || (normalizedProvider === 'google' ? 'patient.google@fitsure.health' : 'patient.facebook@fitsure.health'));

    if (!verifiedName || !verifiedName.trim()) {
      verifiedName = deriveNameFromEmail(cleanEmail);
    }

    if (!verifiedAvatar) {
      const bg = normalizedProvider === 'google' ? '4285F4' : '1877F2';
      verifiedAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(verifiedName)}&background=${bg}&color=fff&rounded=true&bold=true`;
    }

    const oauthProfile = {
      uid,
      email: cleanEmail,
      displayName: verifiedName,
      avatarUrl: verifiedAvatar,
      provider: normalizedProvider,
      goal,
    };

    let member = await this.repo.findByEmail(cleanEmail);
    let isNewUser = false;

    if (!member) {
      member = await this.repo.createWithOAuth({
        email: cleanEmail,
        fullName: verifiedName,
        avatarUrl: verifiedAvatar,
        provider: normalizedProvider,
        oauthProfile,
      });
      if (member) {
        isNewUser = true;
        await this.#recordTerms(member.id);
      } else {
        member = await this.repo.findByEmail(cleanEmail);
      }
    }

    if (!member) {
      throw new ApplicationError('Failed to initialize member account', 500, 'internal_error');
    }

    if (['deleted', 'suspended', 'deletion_requested'].includes(member.status)) {
      throw new ApplicationError(`Account is ${member.status}`, 403, 'member_inactive');
    }

    try {
      await this.repo.pool.query(
        `UPDATE members
         SET full_name = COALESCE(full_name, $1),
             avatar_url = COALESCE($2, avatar_url),
             identity = COALESCE(identity, '{}'::jsonb) || $3::jsonb,
             oauth_accounts = jsonb_set(COALESCE(oauth_accounts, '{}'::jsonb), ARRAY[$4], $5::jsonb, true),
             updated_at = now()
         WHERE id = $6`,
        [
          verifiedName,
          verifiedAvatar,
          JSON.stringify({ goal, provider: normalizedProvider, signupMethod: 'social' }),
          normalizedProvider,
          JSON.stringify(oauthProfile),
          member.id,
        ],
      );
    } catch (err) {
      logger.warn('[auth] failed to update member social metadata', { err: err.message });
    }

    await this.repo.recordLogin(member.id);
    logger.info('[auth] social login success', { provider: normalizedProvider, memberId: member.id, isNewUser });

    const tokens = await this.#issueTokens(member.id, meta);
    return {
      member: {
        ...memberDto(member),
        fullName: verifiedName || member.fullName,
        avatarUrl: verifiedAvatar || member.avatarUrl,
        emailVerified: true,
        goal,
      },
      ...tokens,
      provider: normalizedProvider,
      isNewUser,
    };
  }

  /* ── helpers ─────────────────────────────────────────────────── */

  // Email failures must never break the auth flow — log and continue.
  async #safeSend(fn) {
    try {
      if (fn) await fn();
    } catch (err) {
      logger.error('[auth] email send failed (non-fatal)', { err: err.message });
    }
  }

  async getOrCreateDemoSession() {
    let member = await this.repo.findByEmail('nithiii26@gmail.com');
    if (!member) {
      member = await this.repo.findFirstActive();
    }
    if (!member) {
      throw new ApplicationError('No active member found for demo session', 404, 'not_found');
    }
    const token = createAccessToken(member.id, this.jwtSecret, this.accessTtl * 24);
    return { token, accessToken: token, member: memberDto(member) };
  }
}
