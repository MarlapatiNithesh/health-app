import { withTransaction } from '../../database/pool.js';

const CONTACT_SELECT = `
  id, name, role, specialty, email, phone, created_at AS "createdAt"
`;

const GUARDIAN_SELECT = `
  id, name, role, relationship, phone, email, access_level AS "accessLevel",
  alert_channels AS "alertChannels", created_at AS "createdAt"
`;

export const MAX_GUARDIANS = 5;

/** The people around the member: care contacts (doctors, carers), the guardians among them, and the alerts sent to guardians. */
export class CaregiverRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async listContacts(memberId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${CONTACT_SELECT}
         FROM care_contacts
        WHERE member_id = $1
        ORDER BY CASE role WHEN 'doctor' THEN 0 WHEN 'caregiver' THEN 1 ELSE 2 END, name`,
      [memberId],
    );
    return rows;
  }

  async getContactsByIds(memberId, ids, client = this.pool) {
    if (ids.length === 0) return [];
    const { rows } = await client.query(
      `SELECT ${CONTACT_SELECT} FROM care_contacts WHERE member_id = $1 AND id = ANY($2::uuid[])`,
      [memberId, ids],
    );
    return rows;
  }

  async createContact(memberId, contact, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO care_contacts (member_id, name, role, specialty, email, phone)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${CONTACT_SELECT}`,
      [memberId, contact.name, contact.role, contact.specialty ?? null, contact.email ?? null, contact.phone ?? null],
    );
    return rows[0];
  }

  async deleteContact(memberId, contactId, client = this.pool) {
    const { rowCount } = await client.query(
      'DELETE FROM care_contacts WHERE member_id = $1 AND id = $2',
      [memberId, contactId],
    );
    return rowCount > 0;
  }

  async listGuardians(memberId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${GUARDIAN_SELECT} FROM care_contacts WHERE member_id = $1 AND is_guardian
        ORDER BY CASE access_level WHEN 'primary' THEN 0 WHEN 'clinical' THEN 1 ELSE 2 END, name`,
      [memberId],
    );
    return rows;
  }

  async getGuardian(memberId, id, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${GUARDIAN_SELECT} FROM care_contacts WHERE member_id = $1 AND id = $2 AND is_guardian`, [memberId, id],
    );
    return rows[0] ?? null;
  }

  /** Serialised per member so two parallel requests cannot both take the last of the five slots. */
  async enrolGuardian(memberId, input, client) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 7))', [memberId]);
    const { rows: [{ n }] } = await client.query(
      'SELECT count(*)::int AS n FROM care_contacts WHERE member_id = $1 AND is_guardian', [memberId],
    );
    if (n >= MAX_GUARDIANS) return { full: true };
    if (input.contactId) {
      const { rows } = await client.query(
        `UPDATE care_contacts SET is_guardian = TRUE, relationship = COALESCE($3, relationship),
                access_level = $4, alert_channels = $5
          WHERE member_id = $1 AND id = $2 RETURNING ${GUARDIAN_SELECT}`,
        [memberId, input.contactId, input.relationship ?? null, input.accessLevel, input.alertChannels],
      );
      return { guardian: rows[0] ?? null };
    }
    const { rows } = await client.query(
      `INSERT INTO care_contacts (member_id, name, role, email, phone, relationship, is_guardian, access_level, alert_channels)
       VALUES ($1, $2, 'caregiver', $3, $4, $5, TRUE, $6, $7) RETURNING ${GUARDIAN_SELECT}`,
      [memberId, input.name, input.email ?? null, input.phone ?? null, input.relationship ?? null, input.accessLevel, input.alertChannels],
    );
    return { guardian: rows[0] };
  }

  async updateGuardian(memberId, id, patch, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE care_contacts SET relationship = COALESCE($3, relationship), access_level = COALESCE($4, access_level),
              alert_channels = COALESCE($5, alert_channels)
        WHERE member_id = $1 AND id = $2 AND is_guardian RETURNING ${GUARDIAN_SELECT}`,
      [memberId, id, patch.relationship ?? null, patch.accessLevel ?? null, patch.alertChannels ?? null],
    );
    return rows[0] ?? null;
  }

  /** The contact stays in the care team; it just stops being alerted automatically. */
  async unenrolGuardian(memberId, id, client = this.pool) {
    const { rowCount } = await client.query(
      `UPDATE care_contacts SET is_guardian = FALSE WHERE member_id = $1 AND id = $2 AND is_guardian`, [memberId, id],
    );
    return rowCount > 0;
  }

  async listMemberIdsWithGuardians(limit, afterId = null, client = this.pool) {
    const { rows } = await client.query(
      `SELECT DISTINCT c.member_id AS id FROM care_contacts c JOIN members m ON m.id = c.member_id
        WHERE c.is_guardian AND m.status = 'active' AND ($2::uuid IS NULL OR c.member_id > $2::uuid)
        ORDER BY c.member_id LIMIT $1`,
      [limit, afterId],
    );
    return rows.map((r) => r.id);
  }

  /** Atomic claim: succeeds for exactly one caller per member+trigger within the cool-down. */
  async claimGuardianAlert(memberId, key, detail, now, cooldownMs) {
    return withTransaction(this.pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 11))', [`${memberId}:${key}`]);
      const { rows } = await client.query(
        `INSERT INTO guardian_alert_log (member_id, trigger_key, detail, sent_at)
         SELECT $1, $2, $3, $4::timestamptz
          WHERE NOT EXISTS (SELECT 1 FROM guardian_alert_log WHERE member_id = $1 AND trigger_key = $2 AND sent_at > $5::timestamptz)
         RETURNING id`,
        [memberId, key, detail, now, new Date(now.getTime() - cooldownMs)],
      );
      return rows[0]?.id ?? null;
    });
  }

  async recordGuardianAlertRecipients(id, recipients, client = this.pool) {
    await client.query('UPDATE guardian_alert_log SET recipients = $2::jsonb WHERE id = $1', [id, JSON.stringify(recipients)]);
  }

  async releaseGuardianAlert(id, client = this.pool) {
    await client.query('DELETE FROM guardian_alert_log WHERE id = $1', [id]);
  }

  async listGuardianAlerts(memberId, limit, client = this.pool) {
    const { rows } = await client.query(
      `SELECT id, trigger_key AS "triggerKey", detail, recipients, sent_at AS "sentAt"
         FROM guardian_alert_log WHERE member_id = $1 ORDER BY sent_at DESC LIMIT $2`,
      [memberId, limit],
    );
    return rows;
  }

  async findContactName(memberId, contactId) {
    if (!contactId) return null;
    const { rows } = await this.pool.query('SELECT id, name FROM care_contacts WHERE member_id = $1 AND id = $2', [memberId, contactId]);
    return rows[0] ?? null;
  }

  // ── Guardian Refill & Urgency Requests ────────────────────────────────────

  async createRefillRequest(patientId, { token, urgency, medicines, patientSummary, expiresAt }, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO guardian_refill_requests
         (patient_id, token, urgency, medicines, patient_summary, expires_at)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)
       RETURNING id, token, urgency, medicines, patient_summary AS "patientSummary", status, expires_at AS "expiresAt", created_at AS "createdAt"`,
      [patientId, token, urgency, JSON.stringify(medicines), JSON.stringify(patientSummary), expiresAt],
    );
    return rows[0];
  }

  async getRefillRequestByToken(token, client = this.pool) {
    const { rows } = await client.query(
      `SELECT r.id, r.patient_id AS "patientId", r.token, r.urgency, r.medicines,
              r.patient_summary AS "patientSummary", r.status, r.ordered_by_name AS "orderedByName",
              r.ordered_channel AS "orderedChannel", r.delivery_eta AS "deliveryEta",
              r.notes, r.ordered_at AS "orderedAt", r.expires_at AS "expiresAt", r.created_at AS "createdAt",
              COALESCE(m.full_name, 'Family Member') AS "patientName",
              COALESCE(m.identity->>'phone', '') AS "patientPhone",
              m.email AS "patientEmail"
         FROM guardian_refill_requests r
         JOIN members m ON m.id = r.patient_id
        WHERE r.token = $1`,
      [token],
    );
    return rows[0] ?? null;
  }

  async confirmRefillRequest(token, { orderedByName, orderedChannel, deliveryEta, notes }, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE guardian_refill_requests
          SET status = 'ordered',
              ordered_by_name = COALESCE($2, ordered_by_name),
              ordered_channel = COALESCE($3, ordered_channel),
              delivery_eta = COALESCE($4, delivery_eta),
              notes = COALESCE($5, notes),
              ordered_at = NOW(),
              updated_at = NOW()
        WHERE token = $1
        RETURNING id, token, status, ordered_by_name AS "orderedByName", ordered_channel AS "orderedChannel", delivery_eta AS "deliveryEta", ordered_at AS "orderedAt"`,
      [token, orderedByName, orderedChannel, deliveryEta, notes],
    );
    return rows[0] ?? null;
  }

  async listRefillRequests(patientId, limit = 10, client = this.pool) {
    const { rows } = await client.query(
      `SELECT id, token, urgency, medicines, status, ordered_by_name AS "orderedByName",
              ordered_channel AS "orderedChannel", delivery_eta AS "deliveryEta",
              ordered_at AS "orderedAt", expires_at AS "expiresAt", created_at AS "createdAt"
         FROM guardian_refill_requests
        WHERE patient_id = $1
        ORDER BY created_at DESC
        LIMIT $2`,
      [patientId, limit],
    );
    return rows;
  }

  /** Linked FitSure accounts for a patient's enrolled guardians (matched by email). */
  async listGuardianAccounts(patientId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT DISTINCT ON (gm.id)
              c.id AS "contactId", c.name, c.email, gm.id AS "guardianMemberId", gm.full_name AS "guardianAccountName"
         FROM care_contacts c
         JOIN members gm ON gm.email IS NOT NULL AND c.email IS NOT NULL AND lower(gm.email) = lower(c.email)
        WHERE c.member_id = $1 AND c.is_guardian AND gm.status = 'active' AND gm.id <> $1
        ORDER BY gm.id, c.created_at DESC`,
      [patientId],
    );
    return rows;
  }

  /** Patients who have enrolled the given FitSure member as their guardian (matched by email). */
  async listGuardedPatients(guardianMemberId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT DISTINCT ON (c.member_id)
              c.member_id AS "patientId",
              COALESCE(m.full_name, m.email, 'Family Member') AS "patientName",
              m.email AS "patientEmail",
              c.relationship,
              c.access_level AS "accessLevel",
              c.id AS "contactId",
              c.created_at AS "addedAt"
         FROM members gm
         JOIN care_contacts c ON c.email IS NOT NULL AND gm.email IS NOT NULL AND lower(c.email) = lower(gm.email)
         JOIN members m ON m.id = c.member_id
        WHERE gm.id = $1
          AND c.is_guardian = TRUE
          AND m.status = 'active'
          AND c.member_id <> $1
        ORDER BY c.member_id, c.created_at DESC`,
      [guardianMemberId],
    );
    return rows;
  }
}
