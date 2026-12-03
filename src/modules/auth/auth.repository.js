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
  primary_role     AS "primaryRole",
  phone_e164       AS "phoneE164",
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

  async createWithEmail({ email, passwordHash, fullName, primaryRole = 'patient', phoneE164 = null, createdAt = null }, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO members (email, password_hash, full_name, primary_role, phone_e164, status, email_verified, created_at)
       VALUES (lower($1), $2, $3, $4, $5, 'active', false, COALESCE($6::timestamptz, now()))
       ON CONFLICT DO NOTHING
       RETURNING ${MEMBER_AUTH_SELECT}`,
      [email.trim(), passwordHash, fullName ?? null, primaryRole, phoneE164, createdAt],
    );
    return rows[0] ?? null;
  }

  async claimPendingGuardianLinks({ memberId, email = null, phoneE164 = null }, client = this.pool) {
    if (!email && !phoneE164) return 0;
    const { rowCount } = await client.query(
      `UPDATE guardian_links
          SET guardian_member_id = $1,
              status = CASE WHEN status = 'invited' THEN 'active' ELSE status END,
              accepted_at = COALESCE(accepted_at, now()),
              updated_at = now()
        WHERE guardian_member_id IS NULL
          AND patient_id <> $1
          AND status IN ('invited', 'active')
          AND (
            ($2::text IS NOT NULL AND invite_email IS NOT NULL AND lower(invite_email) = lower($2::text))
            OR ($3::text IS NOT NULL AND invite_phone_e164 IS NOT NULL AND invite_phone_e164 = $3::text)
          )`,
      [memberId, email ? email.trim() : null, phoneE164 ?? null],
    );
    return rowCount;
  }

  async createWithOAuth({ email, fullName, avatarUrl, provider, oauthProfile, createdAt = null }, client = this.pool) {
    const oauthAccounts = { [provider]: oauthProfile };
    const { rows } = await client.query(
      `INSERT INTO members (email, full_name, avatar_url, oauth_accounts, status, email_verified, created_at)
       VALUES (lower($1), $2, $3, $4::jsonb, 'active', true, COALESCE($5::timestamptz, now()))
       ON CONFLICT DO NOTHING
       RETURNING ${MEMBER_AUTH_SELECT}`,
      [email?.trim() ?? null, fullName ?? null, avatarUrl ?? null, JSON.stringify(oauthAccounts), createdAt],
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
       SET email_verified = true, updated_at = now()
       WHERE id = $1
       RETURNING id, email, email_verified AS "emailVerified"`,
      [memberId],
    );
    const verifiedMember = rows[0] ?? null;
    if (verifiedMember?.email) {
      await client.query(
        `UPDATE guardian_links
            SET email_verified = true, email_verified_at = COALESCE(email_verified_at, now()), updated_at = now()
          WHERE invite_email IS NOT NULL AND lower(invite_email) = lower($1)`,
        [verifiedMember.email],
      ).catch(() => {});
      await client.query(
        `UPDATE care_contacts
            SET email_verified = true, email_verified_at = COALESCE(email_verified_at, now())
          WHERE email IS NOT NULL AND lower(email) = lower($1)`,
        [verifiedMember.email],
      ).catch(() => {});
    }
    return verifiedMember ? { id: verifiedMember.id, emailVerified: verifiedMember.emailVerified } : null;
  }

  async markTermsAccepted(memberId, client = this.pool) {
    await client.query(
      'UPDATE members SET terms_accepted_at = COALESCE(terms_accepted_at, now()) WHERE id = $1',
      [memberId],
    );
  }

  async recordLogin(memberId, loginAt = null, client = this.pool) {
    const ts = loginAt ?? new Date();
    await client.query(
      'UPDATE members SET last_login_at = $2::timestamptz WHERE id = $1',
      [memberId, ts],
    );
    // Any pending today doses/meals whose window or due time was before this login start are skipped so past-window alerts do not fire.
    await client.query(
      `UPDATE care_tasks ct
          SET status = 'skipped',
              metadata = ct.metadata || '{"skipReason":"before_login"}'::jsonb,
              updated_at = now()
         FROM members m
        WHERE m.id = ct.member_id
          AND ct.member_id = $1
          AND ct.status = 'pending'
          AND ct.kind IN ('medication', 'meal')
          AND ct.for_date = timezone(COALESCE(NULLIF(m.timezone, ''), 'Asia/Kolkata'), $2::timestamptz)::date
          AND (
            (ct.kind = 'medication' AND ct.due_at < $2::timestamptz)
            OR (
              ct.kind = 'meal'
              AND ((ct.for_date + COALESCE(NULLIF(ct.metadata ->> 'end', '')::time, (ct.due_at AT TIME ZONE COALESCE(NULLIF(m.timezone, ''), 'Asia/Kolkata'))::time + interval '60 minutes'))
                   AT TIME ZONE COALESCE(NULLIF(m.timezone, ''), 'Asia/Kolkata')) <= $2::timestamptz
            )
          )`,
      [memberId, ts],
    ).catch(() => {});
  }

  async findContactById(memberId, client = this.pool) {
    const { rows } = await client.query(
      'SELECT email, full_name AS "fullName" FROM members WHERE id = $1',
      [memberId],
    );
    return rows[0] ?? null;
  }

  async saveVerificationToken(memberId, tokenHash, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members SET verification_token = $2, updated_at = now() WHERE id = $1 RETURNING id`,
      [memberId, tokenHash],
    );
    return rows[0] ?? null;
  }

  async consumeVerificationToken(tokenHash, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members
          SET verification_token = NULL, email_verified = true, updated_at = now()
        WHERE verification_token = $1
      RETURNING id AS "memberId"`,
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  /* ─── Password-reset code (6 digits, stored hashed, short-lived, limited attempts) ─── */

  async saveResetCode(memberId, codeHash, ttlSeconds, client = this.pool) {
    await client.query(
      `UPDATE members
          SET reset_password_token = $2, reset_password_attempts = 0,
              reset_password_expires_at = now() + make_interval(secs => $3), updated_at = now()
        WHERE id = $1`,
      [memberId, codeHash, ttlSeconds],
    );
  }

  /** Counts one guess against the live code. Returns null once the code is missing, expired or out of attempts. */
  async claimResetAttempt(email, maxAttempts, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members SET reset_password_attempts = reset_password_attempts + 1
        WHERE lower(email) = lower($1) AND reset_password_token IS NOT NULL
          AND reset_password_expires_at > now() AND reset_password_attempts < $2
        RETURNING id AS "memberId", reset_password_token AS "codeHash", password_hash AS "passwordHash"`,
      [email.trim(), maxAttempts],
    );
    return rows[0] ?? null;
  }

  async clearResetCode(memberId, client = this.pool) {
    await client.query(
      `UPDATE members SET reset_password_token = NULL, reset_password_expires_at = NULL, reset_password_attempts = 0
        WHERE id = $1`,
      [memberId],
    );
  }

  /* ─── Session version: bumping it invalidates every refresh token the member holds ─── */

  async getSessionVersion(memberId, client = this.pool) {
    const { rows } = await client.query('SELECT session_version AS "version", status, primary_role AS "primaryRole" FROM members WHERE id = $1', [memberId]);
    return rows[0] ?? null;
  }

  async revokeAllSessions(memberId, client = this.pool) {
    await client.query('UPDATE members SET session_version = session_version + 1 WHERE id = $1', [memberId]);
  }

  async saveSignupIdentity(memberId, { avatarUrl, identity }, client = this.pool) {
    await client.query(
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
