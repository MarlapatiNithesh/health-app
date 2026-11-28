const CONTACT_SELECT = `
  id, name, role, specialty, email, phone, created_at AS "createdAt"
`;

const SHARE_SELECT = `
  id,
  contact_id      AS "contactId",
  recipient_name  AS "recipientName",
  recipient_email AS "recipientEmail",
  includes,
  expires_at      AS "expiresAt",
  viewed_at       AS "viewedAt",
  revoked_at      AS "revokedAt",
  created_at      AS "createdAt"
`;

export class ShareRepository {
  constructor(pool) {
    this.pool = pool;
  }

  /* ── care team ─────────────────────────────────────────────────── */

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

  /* ── handoff links ─────────────────────────────────────────────── */

  // One row per recipient so each link can be revoked independently.
  async createShares(memberId, recipients, { includes, snapshot, expiresAt }, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO record_shares
         (member_id, contact_id, recipient_name, recipient_email, token_hash, includes, snapshot, expires_at)
       SELECT $1, t.contact_id, t.name, t.email, t.token_hash, $6::text[], $7::jsonb, $8::timestamptz
         FROM unnest($2::uuid[], $3::text[], $4::text[], $5::text[])
              AS t(contact_id, name, email, token_hash)
       RETURNING ${SHARE_SELECT}, token_hash AS "tokenHash"`,
      [
        memberId,
        recipients.map((r) => r.contactId ?? null),
        recipients.map((r) => r.name),
        recipients.map((r) => r.email),
        recipients.map((r) => r.tokenHash),
        includes,
        JSON.stringify(snapshot),
        expiresAt,
      ],
    );
    return rows;
  }

  async listShares(memberId, limit = 50, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${SHARE_SELECT} FROM record_shares
        WHERE member_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [memberId, limit],
    );
    return rows;
  }

  async revokeShare(memberId, shareId, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE record_shares SET revoked_at = COALESCE(revoked_at, now())
        WHERE member_id = $1 AND id = $2
        RETURNING ${SHARE_SELECT}`,
      [memberId, shareId],
    );
    return rows[0] ?? null;
  }

  // The single UPDATE is what makes the link one-time: concurrent opens race on
  // `viewed_at IS NULL` and exactly one wins.
  async consumeShare(tokenHash, now, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE record_shares SET viewed_at = $2::timestamptz
        WHERE token_hash = $1 AND viewed_at IS NULL AND revoked_at IS NULL AND expires_at > $2::timestamptz
        RETURNING recipient_name AS "recipientName", snapshot,
                  expires_at AS "expiresAt", created_at AS "createdAt"`,
      [tokenHash, now],
    );
    return rows[0] ?? null;
  }

  async getShareState(tokenHash, client = this.pool) {
    const { rows } = await client.query(
      `SELECT viewed_at AS "viewedAt", revoked_at AS "revokedAt", expires_at AS "expiresAt"
         FROM record_shares WHERE token_hash = $1`,
      [tokenHash],
    );
    return rows[0] ?? null;
  }
}
