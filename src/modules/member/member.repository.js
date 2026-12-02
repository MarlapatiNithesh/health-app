import { withTransaction } from '../../database/pool.js';
import { tierFor } from '../../domain/wellness-score.js';

const MEMBER_SELECT = `
  id,
  email,
  email_verified         AS "emailVerified",
  status,
  full_name              AS "fullName",
  avatar_url             AS "avatarUrl",
  dob::text              AS dob,
  gender,
  blood_group            AS "bloodGroup",
  height_cm              AS "heightCm",
  weight_kg              AS "weightKg",
  wellness_score         AS "wellnessScore",
  ow_user_id             AS "owUserId",
  timezone,
  health_consent_at      AS "healthConsentAt",
  health_consent_version AS "healthConsentVersion",
  wellness_updated_at    AS "wellnessUpdatedAt",
  health_baseline        AS "healthBaseline",
  identity->>'goal'      AS "goal",
  identity->>'activityLevel' AS "activityLevel",
  primary_role           AS "primaryRole",
  phone_e164             AS "phoneE164",
  last_login_at          AS "lastLoginAt",
  created_at             AS "createdAt",
  updated_at             AS "updatedAt"
`;

const toNumber = (value) => (value != null ? Number(value) : null);

export class MemberRepository {
  constructor(pool) {
    this.pool = pool;
  }

  #formatMember(row) {
    if (!row) return null;
    const wellnessScore = Number(row.wellnessScore ?? 50);
    const insuranceTier = tierFor(wellnessScore);
    return {
      id: row.id,
      email: row.email ?? null,
      emailVerified: row.emailVerified ?? false,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      owUserId: row.owUserId ?? null,
      timezone: row.timezone ?? 'Asia/Kolkata',
      healthConsentAt: row.healthConsentAt ?? null,
      healthConsentVersion: row.healthConsentVersion ?? null,
      wellnessUpdatedAt: row.wellnessUpdatedAt ?? null,
      wellnessScore,
      healthScore: wellnessScore,
      insuranceTier,
      healthBaseline: row.healthBaseline ?? {},
      goal: row.goal ?? null,
      activityLevel: row.activityLevel ?? row.healthBaseline?.activityLevel ?? null,
      primaryRole: row.primaryRole ?? 'patient',
      phoneE164: row.phoneE164 ?? null,
      profile: {
        fullName: row.fullName ?? null,
        avatarUrl: row.avatarUrl ?? null,
        dob: row.dob ?? null,
        gender: row.gender ?? null,
        bloodGroup: row.bloodGroup ?? null,
        heightCm: toNumber(row.heightCm),
        weightKg: toNumber(row.weightKg),
        insuranceTier,
        wellnessScore,
        healthScore: wellnessScore,
      },
    };
  }

  async findMemberById(memberId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${MEMBER_SELECT} FROM members WHERE id = $1`,
      [memberId],
    );
    return this.#formatMember(rows[0]);
  }

  async findMemberByOwUserId(owUserId, client = this.pool) {
    if (!owUserId) return null;
    const { rows } = await client.query(
      `SELECT ${MEMBER_SELECT} FROM members WHERE ow_user_id = $1`,
      [owUserId],
    );
    return this.#formatMember(rows[0]);
  }

  // Auth middleware runs this on every request, so it reads one column only.
  async getStatus(memberId, client = this.pool) {
    const { rows } = await client.query(
      'SELECT status FROM members WHERE id = $1',
      [memberId],
    );
    return rows[0]?.status ?? null;
  }

  // Home, records and care screens need only these columns, not the full profile DTO.
  async getHomeContext(memberId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT timezone, status, full_name AS "fullName", dob, blood_group AS "bloodGroup",
              health_baseline AS "healthBaseline", care_settings AS "careSettings"
         FROM members WHERE id = $1`,
      [memberId],
    );
    return rows[0] ?? null;
  }

  // Top-level keys are replaced, so callers merge nested objects themselves.
  async mergeCareSettings(memberId, patch, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members SET care_settings = care_settings || $2::jsonb, updated_at = now()
        WHERE id = $1 RETURNING care_settings AS "careSettings"`,
      [memberId, JSON.stringify(patch)],
    );
    return rows[0]?.careSettings ?? null;
  }

  async recordLogin(memberId, client = this.pool) {
    await client.query('UPDATE members SET last_login_at = now() WHERE id = $1', [memberId]);
  }

  async updateProfile(memberId, profileData) {
    return withTransaction(this.pool, async (client) => {
      const { rows: before } = await client.query(
        `SELECT height_cm AS "heightCm", weight_kg AS "weightKg"
           FROM members WHERE id = $1 FOR UPDATE`,
        [memberId],
      );
      const prev = before[0] ?? {};

      const { rows } = await client.query(
        `UPDATE members
            SET full_name  = COALESCE($2, full_name),
                avatar_url = COALESCE($3, avatar_url),
                dob        = COALESCE($4, dob),
                gender     = COALESCE($5, gender),
                height_cm  = COALESCE($6, height_cm),
                weight_kg  = COALESCE($7, weight_kg),
                timezone   = COALESCE($8, timezone),
                blood_group = COALESCE($9, blood_group),
                identity   = COALESCE(identity, '{}'::jsonb)
                  || CASE WHEN $10::text IS NOT NULL THEN jsonb_build_object('activityLevel', $10::text) ELSE '{}'::jsonb END
                  || CASE WHEN $11::text IS NOT NULL THEN jsonb_build_object('goal', $11::text) ELSE '{}'::jsonb END,
                updated_at = now()
          WHERE id = $1
          RETURNING full_name AS "fullName", avatar_url AS "avatarUrl", dob::text AS dob, gender, blood_group AS "bloodGroup",
                    height_cm AS "heightCm", weight_kg AS "weightKg", timezone,
                    identity->>'goal' AS "goal", identity->>'activityLevel' AS "activityLevel",
                    wellness_score AS "wellnessScore"`,
        [
          memberId,
          profileData.fullName ?? null,
          profileData.avatarUrl ?? null,
          profileData.dob ?? null,
          profileData.gender ?? null,
          profileData.heightCm ?? null,
          profileData.weightKg ?? null,
          profileData.timezone ?? null,
          profileData.bloodGroup ?? null,
          profileData.activityLevel ?? null,
          profileData.goal ?? null,
        ],
      );
      const updated = rows[0] ?? null;

      if (updated) {
        await this.#writeBiometricHistory(
          client,
          memberId,
          { weightKg: toNumber(prev.weightKg), heightCm: toNumber(prev.heightCm) },
          { weightKg: profileData.weightKg ?? undefined, heightCm: profileData.heightCm ?? undefined },
        );
      }
      return updated;
    });
  }

  async #writeBiometricHistory(client, memberId, prev, next, source = 'profile_update') {
    const changedFields = [];
    let weightTrend = null;

    if (next.weightKg !== undefined && next.weightKg !== prev.weightKg) {
      changedFields.push('weight_kg');
      if (prev.weightKg == null && next.weightKg != null) {
        weightTrend = 'initial';
      } else if (next.weightKg != null) {
        const delta = next.weightKg - prev.weightKg;
        weightTrend = delta > 0 ? 'gain' : delta < 0 ? 'loss' : 'unchanged';
      }
    }
    if (next.heightCm !== undefined && next.heightCm !== prev.heightCm) {
      changedFields.push('height_cm');
    }
    if (changedFields.length === 0) return;

    await client.query(
      `INSERT INTO member_biometric_history
         (member_id, height_cm, weight_kg, weight_trend, changed_fields, change_source)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        memberId,
        next.heightCm ?? prev.heightCm ?? null,
        next.weightKg ?? prev.weightKg ?? null,
        weightTrend,
        changedFields,
        source,
      ],
    );
  }

  async getProfileHistory(memberId, { limit = 50, offset = 0 } = {}, client = this.pool) {
    const { rows } = await client.query(
      `SELECT id,
              height_cm      AS "heightCm",
              weight_kg      AS "weightKg",
              weight_trend   AS "weightTrend",
              changed_fields AS "changedFields",
              change_source  AS "changeSource",
              recorded_at    AS "recordedAt"
         FROM member_biometric_history
        WHERE member_id = $1
        ORDER BY recorded_at DESC
        LIMIT $2 OFFSET $3`,
      [memberId, Math.min(Math.max(Number(limit) || 50, 1), 100), Math.max(Number(offset) || 0, 0)],
    );
    return rows.map((row) => ({
      ...row,
      heightCm: toNumber(row.heightCm),
      weightKg: toNumber(row.weightKg),
      changedFields: row.changedFields ?? [],
    }));
  }

  async setGoal(memberId, goal, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members SET identity = identity || jsonb_build_object('goal', $2::text), updated_at = now()
        WHERE id = $1 RETURNING identity->>'goal' AS goal`,
      [memberId, goal],
    );
    return rows[0]?.goal ?? null;
  }

  async updateHealthBaseline(memberId, baseline, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members
          SET health_baseline = health_baseline || $2::jsonb, updated_at = now()
        WHERE id = $1
        RETURNING id, health_baseline AS "healthBaseline"`,
      [memberId, JSON.stringify(baseline)],
    );
    return rows[0] ?? null;
  }

  async updateWellnessScore(memberId, score, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members
          SET wellness_score = $2, wellness_updated_at = now(), updated_at = now()
        WHERE id = $1
        RETURNING id, wellness_score AS "wellnessScore", wellness_updated_at AS "wellnessUpdatedAt"`,
      [memberId, score],
    );
    return rows[0] ?? null;
  }

  async getOwUserId(memberId, client = this.pool) {
    const { rows } = await client.query(
      'SELECT ow_user_id AS "owUserId" FROM members WHERE id = $1',
      [memberId],
    );
    return rows[0]?.owUserId ?? null;
  }

  async setOwUserId(memberId, owUserId, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members
          SET ow_user_id = $2, updated_at = now()
        WHERE id = $1 AND (ow_user_id IS NULL OR ow_user_id = $2)
        RETURNING ow_user_id AS "owUserId"`,
      [memberId, owUserId],
    );
    return rows[0] ? rows[0].owUserId : this.getOwUserId(memberId, client);
  }

  async recordConsent(memberId, { version = '1.0', granted = true } = {}, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members
          SET health_consent_at      = CASE WHEN $2 THEN now() ELSE NULL END,
              health_consent_version = $3,
              updated_at             = now()
        WHERE id = $1
        RETURNING id,
                  health_consent_at      AS "healthConsentAt",
                  health_consent_version AS "healthConsentVersion"`,
      [memberId, Boolean(granted), version],
    );
    return rows[0] ?? { id: memberId, version, granted: Boolean(granted) };
  }

  async deleteMember(memberId, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE members
          SET status = 'deleted', deletion_at = now(), updated_at = now()
        WHERE id = $1
        RETURNING id, status, deletion_at AS "deletionAt"`,
      [memberId],
    );
    return rows[0] ?? null;
  }

  /** Runs `work` in a transaction holding a per-member advisory lock, so two requests cannot both create the remote user. */
  async withOwUserLock(memberId, work) {
    return withTransaction(this.pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [memberId]);
      return work(client);
    });
  }

  async getMemberName(memberId) {
    const { rows } = await this.pool.query('SELECT full_name FROM members WHERE id = $1', [memberId]);
    return rows[0]?.full_name ?? null;
  }
}
