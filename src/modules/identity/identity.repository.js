import { tierFor } from '../../domain/wellness-score.js';
const HISTORY_SELECT = `
  id, kind, title, detail, relation, occurred_on::text AS "occurredOn", occurred_year AS "occurredYear"
`;

export class IdentityRepository {
  constructor(pool) {
    this.pool = pool;
  }

  // Doctors named on the prescriptions the member uploaded (newest first, once each)
  async listPaperDoctors(memberId) {
    const { rows } = await this.pool.query(
      `SELECT DISTINCT ON (lower(name)) name, clinic FROM (
         SELECT btrim(regexp_replace(meta->'reading'->>'doctorName', '^dr\.?\s+', '', 'i')) AS name, meta->'reading'->>'clinic' AS clinic, uploaded_at
           FROM health_documents WHERE patient_id = $1 AND deleted_at IS NULL AND meta->'reading'->>'doctorName' IS NOT NULL
       ) d WHERE name <> '' ORDER BY lower(name), uploaded_at DESC LIMIT 10`,
      [memberId],
    );
    return rows;
  }

  async getIdentity(memberId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT identity FROM members WHERE id = $1`,
      [memberId],
    );
    const idData = rows[0]?.identity || {};
    return {
      organDonor: idData.organDonor ?? false,
      residence: idData.residence ?? null,
      insuranceProvider: idData.insuranceProvider ?? null,
      insurancePlan: idData.insurancePlan ?? null,
      insuranceGroup: idData.insuranceGroup ?? null,
      copayAmount: idData.copayAmount != null ? Number(idData.copayAmount) : null,
      social: idData.social ?? {},
      preferences: idData.preferences ?? {},
    };
  }

  async saveIdentity(memberId, patch, client = this.pool) {
    const { rows: currentRows } = await client.query(
      `SELECT identity FROM members WHERE id = $1`,
      [memberId],
    );
    const curr = currentRows[0]?.identity || {};
    const updated = { ...curr };
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'social' && typeof v === 'object' && v !== null) {
        updated.social = { ...(curr.social || {}), ...v };
      } else if (k === 'preferences' && typeof v === 'object' && v !== null) {
        updated.preferences = { ...(curr.preferences || {}), ...v };
      } else {
        updated[k] = v;
      }
    }
    await client.query(
      `UPDATE members SET identity = $2::jsonb, updated_at = now() WHERE id = $1`,
      [memberId, JSON.stringify(updated)],
    );
    return this.getIdentity(memberId, client);
  }

  async listHistory(memberId, kind = null, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${HISTORY_SELECT} FROM history_entries
        WHERE member_id = $1 AND ($2::text IS NULL OR kind = $2)
        ORDER BY kind, occurred_year DESC NULLS LAST, title, id`,
      [memberId, kind],
    );
    return rows;
  }

  async addHistory(memberId, entry, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO history_entries (member_id, kind, title, detail, relation, occurred_on, occurred_year)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${HISTORY_SELECT}`,
      [memberId, entry.kind, entry.title, entry.detail ?? null, entry.relation ?? null, entry.occurredOn ?? null,
        entry.occurredOn ? Number(entry.occurredOn.slice(0, 4)) : (entry.occurredYear ?? null)],
    );
    return rows[0];
  }

  async removeHistory(memberId, id, client = this.pool) {
    const { rowCount } = await client.query('DELETE FROM history_entries WHERE member_id = $1 AND id = $2', [memberId, id]);
    return rowCount > 0;
  }

  async getVitalAverages(memberId, fromDate, toDate, client = this.pool) {
    const { rows } = await client.query(
      `SELECT avg(value) FILTER (WHERE metric_type = 'blood_pressure_systolic')::float8  AS systolic,
              avg(value) FILTER (WHERE metric_type = 'blood_pressure_diastolic')::float8 AS diastolic,
              avg(value) FILTER (WHERE metric_type IN ('resting_heart_rate','heart_rate'))::float8 AS "heartRate",
              count(*) FILTER (WHERE metric_type = 'blood_pressure_systolic')::int AS "bpReadings"
         FROM timeseries
        WHERE member_id = $1 AND local_date BETWEEN $2::date AND $3::date
          AND metric_type IN ('blood_pressure_systolic','blood_pressure_diastolic','resting_heart_rate','heart_rate')`,
      [memberId, fromDate, toDate],
    );
    return rows[0];
  }

  async getPatientCore(memberId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT m.full_name AS "fullName", m.dob::text AS dob, m.gender, m.blood_group AS "bloodGroup",
              m.height_cm::float8 AS "heightCm", m.weight_kg::float8 AS "weightKg", m.email, m.created_at AS "enrolledAt",
              m.wellness_score::float8 AS "wellnessScore", p.mrn
         FROM members m LEFT JOIN patients p ON p.id = m.id WHERE m.id = $1`,
      [memberId],
    );
    const { wellnessScore, ...core } = rows[0] ?? {};
    return rows[0] ? { ...core, tier: tierFor(wellnessScore ?? 50) } : null;
  }

  async getConsentInfo(memberId) {
    const { rows } = await this.pool.query('SELECT health_consent_version AS v, terms_accepted_at AS t FROM members WHERE id = $1', [memberId]);
    return rows[0] ?? null;
  }
}
