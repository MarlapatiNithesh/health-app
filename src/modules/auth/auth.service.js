import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import {
  hashPassword,
  verifyPassword,
  sha256,
  generateToken,
} from './auth.repository.js';
import { createAccessToken, createRefreshToken, createResetToken, readToken } from '../../security/tokens.js';
import { ApplicationError } from '../../errors/application-error.js';
import { withTransaction } from '../../database/pool.js';
import { logger } from '../../logger.js';
import { assertEmailVerified } from '../../integrations/oauth2/oauth2.service.js';
import { normalizePhoneE164 } from '../../util/phone.js';

const RESET_CODE_TTL_SECONDS = 10 * 60;
const RESET_TOKEN_TTL_SECONDS = 10 * 60;
const RESET_MAX_ATTEMPTS = 5;
const resetCodeHash = (memberId, code) => sha256(`${memberId}:${code}`);
const passwordFingerprint = (passwordHash) => sha256(passwordHash).slice(0, 16);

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
  const minLen = process.env.NODE_ENV === 'development' ? 6 : 8;
  if (typeof password !== 'string' || password.length < minLen) {
    throw new ApplicationError(`Password must be at least ${minLen} characters`, 400, 'validation_error');
  }
  if (password.length > 200) {
    throw new ApplicationError('Password is too long', 400, 'validation_error');
  }
  // Reject trivially weak passwords in production: require letters + digits.
  if (process.env.NODE_ENV !== 'development' && (!/[a-zA-Z]/.test(password) || !/\d/.test(password))) {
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
  const rawAvatar = member.avatarUrl ?? null;
  const avatarUrl = typeof rawAvatar === 'string' && rawAvatar.startsWith('/v1/shared/')
    ? rawAvatar.replace(/^\/v1/, '')
    : rawAvatar;
  return {
    id: member.id,
    email: member.email,
    fullName: member.fullName ?? null,
    avatarUrl,
    emailVerified: member.emailVerified ?? false,
    primaryRole: member.primaryRole ?? 'patient',
    phoneE164: member.phoneE164 ?? null,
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
    this.facebookAppId = opts.facebookAppId ?? null;
    this.twoFactor = opts.twoFactor ?? null;
    this.now = opts.now ?? (() => new Date());
  }

  async #runInTransaction(fn) {
    if (this.repo?.pool?.connect) return withTransaction(this.repo.pool, fn);
    return fn(undefined);
  }

  /* ── Token issuance ───────────────────────────────────────────── */

  issueTokens(memberId, meta = {}) {
    return this.#issueTokens(memberId, meta);
  }

  async #issueTokens(memberId) {
    const session = await this.repo.getSessionVersion(memberId);
    const version = session?.version ?? 0;
    const role = session?.primaryRole ?? 'patient';
    return {
      accessToken: createAccessToken(memberId, this.jwtSecret, this.accessTtl, { role }),
      refreshToken: createRefreshToken(memberId, this.jwtSecret, this.refreshTtl, version),
      tokenType: 'Bearer',
      expiresIn: this.accessTtl,
      refreshExpiresIn: this.refreshTtl,
    };
  }

  /* ── Email signup ─────────────────────────────────────────────── */

  async #grantTermsConsent(memberId) {
    try {
      await this.onTermsAccepted?.(memberId);
    } catch (err) {
      logger.error('[auth] consent grant failed after terms acceptance', { memberId, err: err.message });
    }
  }

  async #recordTerms(memberId) {
    await this.repo.markTermsAccepted(memberId);
    await this.#grantTermsConsent(memberId);
  }

  async signup({ email, password, fullName = null, acceptTerms = false, phone = null, goal = null, primaryRole = 'patient' }, meta = {}) {
    const cleanEmail = validateEmail(email);
    validatePassword(password);
    const termsPassed = acceptTerms === true || process.env.NODE_ENV === 'development';
    if (!termsPassed) {
      throw new ApplicationError('You must accept the Privacy Policy and HIPAA Telemetry Terms', 422, 'terms_required');
    }

    const safeRole = primaryRole === 'guardian' ? 'guardian' : 'patient';
    const cleanPhoneE164 = normalizePhoneE164(phone);

    const existing = await this.repo.findByEmail(cleanEmail);
    if (existing) throw new ApplicationError('Email already registered', 409, 'email_taken');

    const cleanFullName = (fullName && fullName.trim()) ? fullName.trim() : deriveNameFromEmail(cleanEmail);
    const defaultAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(cleanFullName)}&background=84cc16&color=132205&rounded=true&bold=true`;

    const passwordHash = await hashPassword(password);
    const rawToken = String(randomInt(100_000, 1_000_000));
    const tokenHash = sha256(rawToken);

    const createdNow = this.now();
    // Commit member creation, profile metadata, terms acceptance, and verification token atomically.
    const member = await this.#runInTransaction(async (client) => {
      const created = await this.repo.createWithEmail(
        { email: cleanEmail, passwordHash, fullName: cleanFullName, primaryRole: safeRole, phoneE164: cleanPhoneE164, createdAt: createdNow },
        client,
      );
      if (!created) throw new ApplicationError('Email already registered', 409, 'email_taken');
      if (typeof this.repo.saveSignupIdentity === 'function') {
        await this.repo.saveSignupIdentity(
          created.id,
          { avatarUrl: defaultAvatar, identity: { phone, phoneE164: cleanPhoneE164, goal: safeRole === 'guardian' ? null : goal, signupMethod: 'email', primaryRole: safeRole } },
          client,
        );
      }
      if (typeof this.repo.claimPendingGuardianLinks === 'function') {
        await this.repo.claimPendingGuardianLinks({ memberId: created.id, email: cleanEmail, phoneE164: cleanPhoneE164 }, client).catch(() => {});
      }
      await this.repo.markTermsAccepted(created.id, client);
      await this.repo.saveVerificationToken(created.id, tokenHash, client);
      return created;
    });

    await this.#grantTermsConsent(member.id);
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

    const loginAt = this.now();
    await this.repo.recordLogin(member.id, loginAt);
    try {
      const { globalCache } = await import('../../cache/cache-manager.js');
      globalCache.invalidatePrefix(`doses_ensured:${member.id}`);
      globalCache.invalidatePrefix(`api:${member.id}`);
    } catch {}
    await this.repo.claimPendingGuardianLinks?.({ memberId: member.id, email: member.email, phoneE164: member.phoneE164 }).catch(() => {});
    try {
      await this.onLogin?.(member.id);
    } catch (err) {
      logger.error('[auth] onLogin hook failed', { memberId: member.id, err: err.message });
    }
    logger.info('[auth] login', { memberId: member.id });

    const tokens = await this.#issueTokens(member.id, meta);
    return { member: memberDto(member), ...tokens, isNewUser: false };
  }

  /* ── Refresh ──────────────────────────────────────────────────── */

  async refreshSession(rawRefresh) {
    if (!rawRefresh || typeof rawRefresh !== 'string') {
      throw new ApplicationError('Refresh token is required', 400, 'validation_error');
    }
    const claims = readToken(rawRefresh, this.jwtSecret);
    if (!claims || claims.typ !== 'refresh') throw new ApplicationError('Invalid refresh token', 401, 'invalid_refresh');
    if (claims.exp <= Math.floor(Date.now() / 1000)) {
      throw new ApplicationError('Refresh token expired. Please sign in again.', 401, 'refresh_expired');
    }

    const current = await this.repo.getSessionVersion(claims.sub);
    if (!current || current.version !== claims.ver) throw new ApplicationError('Invalid refresh token', 401, 'invalid_refresh');
    if (['deleted', 'suspended', 'deletion_requested'].includes(current.status)) {
      throw new ApplicationError(`Account is ${current.status}`, 403, 'member_inactive');
    }

    logger.info('[auth] session refreshed', { memberId: claims.sub });
    return { memberId: claims.sub, ...(await this.#issueTokens(claims.sub)) };
  }

  /** Refresh tokens are stateless, so signing out one device is the client discarding its tokens. */
  async logout() {
    return { loggedOut: true };
  }

  async logoutAll(memberId) {
    await this.repo.revokeAllSessions(memberId);
    const { globalCache } = await import('../../cache/cache-manager.js');
    globalCache.invalidate(`auth:status:${memberId}`);
    globalCache.invalidatePrefix(`api:${memberId}`);
    return { loggedOut: true };
  }

  /* ── Email verification ───────────────────────────────────────── */

  async verifyEmail(rawToken) {
    if (!rawToken) throw new ApplicationError('Verification token is required', 400, 'validation_error');
    const row = await this.repo.consumeVerificationToken(sha256(String(rawToken).trim()));
    if (!row) throw new ApplicationError('Invalid or expired token', 400, 'invalid_token');
    await this.repo.markEmailVerified(row.memberId);
    return { verified: true, memberId: row.memberId };
  }

  async resendVerification(email) {
    const cleanEmail = validateEmail(email);
    const member = await this.repo.findByEmail(cleanEmail);
    // Generic response regardless of existence / state so accounts cannot be enumerated.
    if (member && !member.emailVerified) {
      const code = String(randomInt(100_000, 1_000_000));
      await this.repo.saveVerificationToken(member.id, sha256(code));
      await this.#safeSend(() => this.email?.sendVerificationEmail(member.email, code, member.fullName));
    }
    return { sent: true };
  }

  /** Signed-in member requests an email verification code and gets honest delivery feedback. */
  async sendMyVerification(memberId) {
    const member = await this.repo.findById(memberId);
    if (!member) throw new ApplicationError('Member not found', 404, 'not_found');
    if (member.emailVerified) return { sent: true, alreadyVerified: true };

    const code = String(randomInt(100_000, 1_000_000));
    await this.repo.saveVerificationToken(member.id, sha256(code));
    try {
      const res = await this.email?.sendVerificationEmail(member.email, code, member.fullName);
      if (res?.delivered) return { sent: true };
      return {
        sent: false,
        reason: 'email_provider_not_configured',
        message: 'Email provider is not configured on this server. Check BREVO_API_KEY / BREVO_SMTP_USER in .env.',
      };
    } catch (err) {
      logger.error('[auth] verification email failed', { memberId, err: err.message });
      return {
        sent: false,
        reason: 'email_provider_error',
        message: /535|auth/i.test(err.message)
          ? 'Email login failed (535). In Brevo SMTP & API -> SMTP, copy your @smtp-brevo.com Login into BREVO_SMTP_USER in .env.'
          : (err.message || 'Could not send verification email right now.'),
      };
    }
  }

  /* ── Password reset ───────────────────────────────────────────── */

  async requestPasswordReset(email) {
    const clean = validateEmail(email);
    const member = await this.repo.findByEmail(clean);
    // Always return success — never reveal whether the email exists.
    if (member?.passwordHash && !['deleted', 'suspended'].includes(member.status)) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      await this.repo.saveResetCode(member.id, resetCodeHash(member.id, code), RESET_CODE_TTL_SECONDS);
      await this.#safeSend(() => this.email?.sendPasswordResetEmail(member.email, code, member.fullName));
      logger.info('[auth] password reset code sent', { memberId: member.id });
    }
    return { sent: true, expiresInSeconds: RESET_CODE_TTL_SECONDS };
  }

  /** Step 2: the member types the 6-digit code from the email. A correct code returns a short-lived reset token. */
  async verifyResetCode({ email, code }) {
    const clean = validateEmail(email);
    const invalid = () => new ApplicationError('That code is wrong or has expired', 400, 'invalid_code');
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw invalid();

    const claim = await this.repo.claimResetAttempt(clean, RESET_MAX_ATTEMPTS);
    if (!claim) throw invalid();
    const expected = Buffer.from(claim.codeHash, 'hex');
    const actual = Buffer.from(resetCodeHash(claim.memberId, code), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw invalid();

    await this.repo.clearResetCode(claim.memberId);
    const resetToken = createResetToken(claim.memberId, this.jwtSecret, RESET_TOKEN_TTL_SECONDS, passwordFingerprint(claim.passwordHash));
    return { resetToken, expiresInSeconds: RESET_TOKEN_TTL_SECONDS };
  }

  /** Step 3: choose a new password with the reset token. The token stops working once the password changes. */
  async resetPassword({ resetToken, newPassword }) {
    const invalid = () => new ApplicationError('This reset request has expired. Start again.', 400, 'invalid_token');
    const claims = readToken(resetToken, this.jwtSecret);
    if (!claims || claims.typ !== 'reset' || claims.exp <= Math.floor(Date.now() / 1000)) throw invalid();
    validatePassword(newPassword);

    const member = await this.repo.findById(claims.sub);
    if (!member?.passwordHash || passwordFingerprint(member.passwordHash) !== claims.pwf) throw invalid();

    const newHash = await hashPassword(newPassword);
    await this.#runInTransaction(async (client) => {
      await this.repo.updatePasswordHash(member.id, newHash, client);
      // Security: a password change invalidates every existing session atomically.
      await this.repo.revokeAllSessions(member.id, client);
    });
    await this.#safeSend(() => this.email?.sendPasswordChangedEmail(member.email, member.fullName));

    logger.info('[auth] password reset completed', { memberId: member.id });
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

  /** Public client ids the app needs to open the Google / Facebook sign-in sheet. */
  oauthConfig() {
    return { googleClientId: this.googleClientId, facebookAppId: this.facebookAppId };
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
        member = await this.repo.createWithOAuth({ email, fullName: displayName, avatarUrl, provider, oauthProfile, createdAt: this.now() });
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
    await this.repo.recordLogin(member.id, this.now());
    try {
      const { globalCache } = await import('../../cache/cache-manager.js');
      globalCache.invalidatePrefix(`doses_ensured:${member.id}`);
      globalCache.invalidatePrefix(`api:${member.id}`);
    } catch {}
    logger.info('[auth] oauth login', { provider, memberId: member.id, isNewUser });

    const tokens = await this.#issueTokens(member.id, meta);
    return {
      member: { ...memberDto(member), emailVerified: true },
      ...tokens,
      provider,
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
}
