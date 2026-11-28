import { withTransaction } from '../../database/pool.js';

const ALARM_SELECT = `
  smart_chimes AS "smartChimes", medication_tones AS "medicationTones", meal_windows AS "mealWindows",
  hydration, glucose_alarm AS "glucoseAlarm", guardian_triggers AS "guardianTriggers"
`;

const GUARDIAN_SELECT = `
  id, name, role, relationship, phone, email, access_level AS "accessLevel",
  alert_channels AS "alertChannels", created_at AS "createdAt"
`;

export const MAX_GUARDIANS = 5;

export class AlarmRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async getAlarmSettings(memberId, client = this.pool) {
    const { rows } = await client.query(`SELECT ${ALARM_SELECT} FROM alarm_settings WHERE member_id = $1`, [memberId]);
    return rows[0] ?? null;
  }

  /** Each section is replaced by the one sent; sections that are not sent stay as they were. */
  async saveAlarmSettings(memberId, sections, client = this.pool) {
    const values = [memberId]; const columns = ['member_id']; const casts = ['$1']; const updates = [];
    const add = (column, value, cast = '') => {
      values.push(value); columns.push(column); casts.push(`$${values.length}${cast}`);
      updates.push(`${column} = EXCLUDED.${column}`);
    };
    if (sections.smartChimes !== undefined) add('smart_chimes', sections.smartChimes);
    if (sections.medicationTones !== undefined) add('medication_tones', JSON.stringify(sections.medicationTones), '::jsonb');
    if (sections.mealWindows !== undefined) add('meal_windows', JSON.stringify(sections.mealWindows), '::jsonb');
    if (sections.hydration !== undefined) add('hydration', JSON.stringify(sections.hydration), '::jsonb');
    if (sections.glucoseAlarm !== undefined) add('glucose_alarm', JSON.stringify(sections.glucoseAlarm), '::jsonb');
    if (sections.guardianTriggers !== undefined) add('guardian_triggers', JSON.stringify(sections.guardianTriggers), '::jsonb');
    await client.query(
      `INSERT INTO alarm_settings (${columns.join(', ')}) VALUES (${casts.join(', ')})
       ON CONFLICT (member_id) DO UPDATE SET ${updates.length ? `${updates.join(', ')}, ` : ''}updated_at = now()`,
      values,
    );
    return this.getAlarmSettings(memberId, client);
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

  async countConnectedDevices(memberId, client = this.pool) {
    const { rows: [{ n }] } = await client.query(
      `SELECT count(*)::int AS n FROM wearable_links WHERE member_id = $1 AND status IN ('connected','syncing')`, [memberId],
    );
    return n;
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

  async getMemberName(memberId) {
    const { rows } = await this.pool.query('SELECT full_name FROM members WHERE id = $1', [memberId]);
    return rows[0]?.full_name ?? null;
  }
}
