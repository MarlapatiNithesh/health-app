import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 64;

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const dk = await scryptAsync(password, salt, KEY_LEN, SCRYPT_PARAMS);
  return `${salt}:${dk.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const dk = await scryptAsync(password, salt, KEY_LEN, SCRYPT_PARAMS);
  const storedKey = Buffer.from(keyHex, 'hex');
  return dk.length === storedKey.length && timingSafeEqual(dk, storedKey);
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function generateToken() {
  return randomBytes(32).toString('hex');
}

// Only the columns the auth flow actually reads. Intentionally excludes the
// oauth_accounts / health_baseline JSONB blobs so login/signup rows stay small.
const MEMBER_AUTH_SELECT = `
  id,
  email,
  email_verified   AS "emailVerified",
  password_hash    AS "passwordHash",
  full_name        AS "fullName",
  avatar_url       AS "avatarUrl",
  status,
  created_at       AS "createdAt"
`;

// Whitelisted literal JSON paths so the partial expression indexes
// (idx_members_google_uid / idx_members_facebook_uid) are actually used.
const OAUTH_UID_PATH = {
  google:   "oauth_accounts->'google'->>'uid'",
  facebook: "oauth_accounts->'facebook'->>'uid'",
};

export class AuthRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async findByEmail(email, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${MEMBER_AUTH_SELECT} FROM members WHERE lower(email) = lower($1)`,
      [email.trim()],
    );
    return rows[0] ?? null;
  }



  async findById(memberId, client = this.pool) {
    const { rows } = await client.query(`SELECT ${MEMBER_AUTH_SELECT} FROM members WHERE id = $1`, [memberId]);
    return rows[0] ?? null;
  }


  async findByOAuth(provider, uid, client = this.pool) {
    const path = OAUTH_UID_PATH[provider];
    if (!path) return null;
    const { rows } = await client.query(
      `SELECT ${MEMBER_AUTH_SELECT} FROM members WHERE ${path} = $1`,
      [uid],
    );
    return rows[0] ?? null;
  }

  async createWithEmail({ email, passwordHash, fullName }, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO members (email, password_hash, full_name, status, email_verified)
       VALUES (lower($1), $2, $3, 'active', false)
       ON CONFLICT DO NOTHING
       RETURNING ${MEMBER_AUTH_SELECT}`,
      [email.trim(), passwordHash, fullName ?? null],
    );
    return rows[0] ?? null;
  }

  async createWithOAuth({ email, fullName, avatarUrl, provider, oauthProfile }, client = this.pool) {
    const oauthAccounts = { [provider]: oauthProfile };
    const { rows } = await client.query(
      `INSERT INTO members (email, full_name, avatar_url, oauth_accounts, status, email_verified)
       VALUES (lower($1), $2, $3, $4::jsonb, 'active', true)
       ON CONFLICT DO NOTHING
       RETURNING ${MEMBER_AUTH_SELECT}`,
      [email?.trim() ?? null, fullName ?? null, avatarUrl ?? null, JSON.stringify(oauthAccounts)],
    );
    return rows[0] ?? null;
  }

  async upsertOAuthAccount(memberId, provider, oauthProfile, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members
       SET oauth_accounts = jsonb_set(
             COALESCE(oauth_accounts, '{}'),
             ARRAY[$2],
             $3::jsonb,
             true
           ),
           updated_at = now()
       WHERE id = $1
       RETURNING id, oauth_accounts AS "oauthAccounts"`,
      [memberId, provider, JSON.stringify(oauthProfile)],
    );
    return rows[0] ?? null;
  }

  async updatePasswordHash(memberId, passwordHash, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members SET password_hash = $2, updated_at = now()
       WHERE id = $1 RETURNING id`,
      [memberId, passwordHash],
    );
    return rows[0] ?? null;
  }

  async markEmailVerified(memberId, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members
       SET email_verified = true, email_verified_at = now(), updated_at = now()
       WHERE id = $1
       RETURNING id, email_verified AS "emailVerified"`,
      [memberId],
    );
    return rows[0] ?? null;
  }

  async markTermsAccepted(memberId, client = this.pool) {
    await client.query(
      'UPDATE members SET terms_accepted_at = COALESCE(terms_accepted_at, now()) WHERE id = $1',
      [memberId],
    );
  }

  async recordLogin(memberId, client = this.pool) {
    await client.query(
      'UPDATE members SET last_login_at = now() WHERE id = $1',
      [memberId],
    );
  }

  async findContactById(memberId, client = this.pool) {
    const { rows } = await client.query(
      'SELECT email, full_name AS "fullName" FROM members WHERE id = $1',
      [memberId],
    );
    return rows[0] ?? null;
  }

  async saveToken(memberId, type, tokenHash, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members
          SET verification_token = (CASE WHEN $2 = 'email_verification' THEN $3 ELSE verification_token END),
              reset_password_token = (CASE WHEN $2 = 'password_reset' THEN $3 ELSE reset_password_token END),
              reset_password_expires_at = (CASE WHEN $2 = 'password_reset' THEN now() + interval '24 hours' ELSE reset_password_expires_at END),
              updated_at = now()
        WHERE id = $1
      RETURNING id, (now() + interval '24 hours') AS "expiresAt"`,
      [memberId, type, tokenHash],
    );
    return rows[0] ?? null;
  }

  async consumeToken(tokenHash, type, client = this.pool) {
    if (type === 'email_verification') {
      const { rows } = await client.query(
        `UPDATE members
            SET verification_token = NULL, email_verified = true, email_verified_at = now(), updated_at = now()
          WHERE verification_token = $1
        RETURNING id AS "memberId"`,
        [tokenHash],
      );
      return rows[0] ?? null;
    }
    const { rows } = await client.query(
      `UPDATE members
          SET reset_password_token = NULL, reset_password_expires_at = NULL, updated_at = now()
        WHERE reset_password_token = $1 AND (reset_password_expires_at IS NULL OR reset_password_expires_at > now())
      RETURNING id AS "memberId"`,
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  /* ─── Refresh-token sessions (auth_sessions table) ─── */

  async saveRefreshToken(memberId, tokenHash, { ttlSeconds = 604800, userAgent = null, ip = null } = {}, client = this.pool) {
    await client.query(
      "DELETE FROM auth_sessions WHERE member_id = $1 AND expires_at < now() - interval '1 day'",
      [memberId],
    );
    const { rows } = await client.query(
      `INSERT INTO auth_sessions (member_id, token_hash, expires_at, user_agent, ip)
       VALUES ($1, $2, now() + make_interval(secs => $3), $4, $5)
       RETURNING member_id AS "memberId", expires_at AS "expiresAt"`,
      [memberId, tokenHash, ttlSeconds, userAgent, ip],
    );
    return rows[0];
  }

  async findRefreshToken(tokenHash, client = this.pool) {
    const { rows } = await client.query(
      `SELECT member_id AS "memberId", used_at AS "usedAt", expires_at AS "expiresAt"
         FROM auth_sessions WHERE token_hash = $1`,
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  /** Atomically marks an unused, unexpired token as used. Returns null when another request already claimed it. */
  async markRefreshUsed(tokenHash, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE auth_sessions SET used_at = now()
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
        RETURNING member_id AS "memberId"`,
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  async deleteRefreshToken(tokenHash, client = this.pool) {
    await client.query('DELETE FROM auth_sessions WHERE token_hash = $1', [tokenHash]);
  }

  async deleteAllRefreshTokens(memberId, client = this.pool) {
    await client.query('DELETE FROM auth_sessions WHERE member_id = $1', [memberId]);
  }

  async saveSignupIdentity(memberId, { avatarUrl, identity }) {
    await this.pool.query(
      `UPDATE members
          SET avatar_url = COALESCE(avatar_url, $1),
              identity = COALESCE(identity, '{}'::jsonb) || $2::jsonb
        WHERE id = $3`,
      [avatarUrl, JSON.stringify(identity), memberId]);
  }

  async linkOAuthAccount(memberId, { provider, fullName, avatarUrl, identity, account }) {
    await this.pool.query(
      `UPDATE members
          SET full_name = COALESCE(full_name, $1),
              avatar_url = COALESCE($2, avatar_url),
              identity = COALESCE(identity, '{}'::jsonb) || $3::jsonb,
              oauth_accounts = jsonb_set(COALESCE(oauth_accounts, '{}'::jsonb), ARRAY[$4], $5::jsonb, true),
              updated_at = now()
        WHERE id = $6`,
      [fullName, avatarUrl, JSON.stringify(identity), provider, JSON.stringify(account), memberId]);
  }
}
