import { withTransaction } from '../../database/pool.js';
import { normalizePhoneE164 } from '../../util/phone.js';
import { randomBytes, createHash } from 'node:crypto';

const CONTACT_SELECT = `
  id, name, role, specialty, email, phone, created_at AS "createdAt"
`;

const GUARDIAN_SELECT = `
  id, name, role, relationship, phone, email, access_level AS "accessLevel",
  alert_channels AS "alertChannels", created_at AS "createdAt"
`;

const ADDRESS_SELECT = `
  id, member_id AS "memberId", label, recipient_name AS "recipientName",
  recipient_phone AS "recipientPhone", line1, line2, landmark, city, state,
  pincode, lat::float8 AS lat, lng::float8 AS lng,
  delivery_instructions AS "deliveryInstructions", is_default AS "isDefault",
  created_at AS "createdAt", updated_at AS "updatedAt"
`;

export const MAX_GUARDIANS = 5;

const sha256Hex = (val) => createHash('sha256').update(String(val)).digest('hex');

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
    const cleanEmail = contact.email ? contact.email.trim().toLowerCase() : null;
    const { rows } = await client.query(
      `INSERT INTO care_contacts (member_id, name, role, specialty, email, phone, email_verified, email_verified_at)
       VALUES (
         $1, $2, $3, $4, $5, $6,
         EXISTS (SELECT 1 FROM members WHERE email IS NOT NULL AND lower(email) = $7 AND email_verified = TRUE),
         CASE WHEN EXISTS (SELECT 1 FROM members WHERE email IS NOT NULL AND lower(email) = $7 AND email_verified = TRUE) THEN now() ELSE NULL END
       )
       RETURNING ${CONTACT_SELECT}`,
      [memberId, contact.name, contact.role, contact.specialty ?? null, contact.email ?? null, contact.phone ?? null, cleanEmail],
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
      `SELECT c.id, c.name, c.role, c.relationship, c.phone, c.email,
              c.access_level AS "accessLevel", c.alert_channels AS "alertChannels",
              c.created_at AS "createdAt",
              gl.guardian_member_id AS "guardianMemberId",
              (gl.guardian_member_id IS NOT NULL) AS linked,
              COALESCE(c.email_verified, false) OR COALESCE(gl.email_verified, false) AS "emailVerified"
         FROM care_contacts c
         LEFT JOIN guardian_links gl ON gl.care_contact_id = c.id AND gl.status = 'active'
        WHERE c.member_id = $1 AND c.is_guardian
        ORDER BY CASE c.access_level WHEN 'primary' THEN 0 WHEN 'clinical' THEN 1 ELSE 2 END, c.name`,
      [memberId],
    );
    return rows;
  }

  async getGuardian(memberId, id, client = this.pool) {
    const { rows } = await client.query(
      `SELECT c.id, c.name, c.role, c.relationship, c.phone, c.email,
              c.access_level AS "accessLevel", c.alert_channels AS "alertChannels",
              c.created_at AS "createdAt",
              gl.guardian_member_id AS "guardianMemberId",
              (gl.guardian_member_id IS NOT NULL) AS linked,
              COALESCE(c.email_verified, false) OR COALESCE(gl.email_verified, false) AS "emailVerified"
         FROM care_contacts c
         LEFT JOIN guardian_links gl ON gl.care_contact_id = c.id AND gl.status = 'active'
        WHERE c.member_id = $1 AND c.id = $2 AND c.is_guardian`,
      [memberId, id],
    );
    return rows[0] ?? null;
  }

  async #findMatchingMemberId({ email, phoneE164, excludeMemberId }, client) {
    if (!email && !phoneE164) return null;
    const { rows } = await client.query(
      `SELECT id
         FROM members
        WHERE status = 'active'
          AND id <> $1
          AND (
            ($2::text IS NOT NULL AND email IS NOT NULL AND lower(email) = lower($2::text))
            OR ($3::text IS NOT NULL AND phone_e164 IS NOT NULL AND phone_e164 = $3::text)
          )
        ORDER BY created_at ASC
        LIMIT 1`,
      [excludeMemberId, email ? email.trim().toLowerCase() : null, phoneE164 ?? null],
    );
    return rows[0]?.id ?? null;
  }

  async #syncGuardianLink(patientId, contactRow, client) {
    if (!contactRow) return null;
    const cleanEmail = contactRow.email ? contactRow.email.trim().toLowerCase() : null;
    const phoneE164 = normalizePhoneE164(contactRow.phone);
    const guardianMemberId = await this.#findMatchingMemberId(
      { email: cleanEmail, phoneE164, excludeMemberId: patientId },
      client,
    );
    const rawInviteToken = randomBytes(20).toString('base64url');
    const tokenHash = sha256Hex(rawInviteToken);
    const access = ['primary', 'clinical', 'standard'].includes(contactRow.accessLevel)
      ? contactRow.accessLevel
      : 'clinical';

    const { rows } = await client.query(
      `INSERT INTO guardian_links (
         patient_id, guardian_member_id, care_contact_id, guardian_name, relationship,
         access_level, invite_email, invite_phone_e164, invite_token_hash, status,
         alert_channels, accepted_at, email_verified, email_verified_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', $10,
         CASE WHEN $2::uuid IS NOT NULL THEN now() ELSE NULL END,
         EXISTS (SELECT 1 FROM members WHERE email IS NOT NULL AND lower(email) = $7 AND email_verified = TRUE),
         CASE WHEN EXISTS (SELECT 1 FROM members WHERE email IS NOT NULL AND lower(email) = $7 AND email_verified = TRUE) THEN now() ELSE NULL END
       )
       ON CONFLICT (care_contact_id) WHERE care_contact_id IS NOT NULL
       DO UPDATE SET
         guardian_member_id = COALESCE(guardian_links.guardian_member_id, EXCLUDED.guardian_member_id),
         guardian_name      = EXCLUDED.guardian_name,
         relationship       = COALESCE(EXCLUDED.relationship, guardian_links.relationship),
         access_level       = EXCLUDED.access_level,
         invite_email       = COALESCE(EXCLUDED.invite_email, guardian_links.invite_email),
         invite_phone_e164  = COALESCE(EXCLUDED.invite_phone_e164, guardian_links.invite_phone_e164),
         alert_channels     = EXCLUDED.alert_channels,
         status             = 'active',
         email_verified     = guardian_links.email_verified OR EXCLUDED.email_verified,
         email_verified_at  = COALESCE(guardian_links.email_verified_at, EXCLUDED.email_verified_at),
         updated_at         = now()
       RETURNING id, guardian_member_id AS "guardianMemberId", status`,
      [
        patientId,
        guardianMemberId,
        contactRow.id,
        contactRow.name,
        contactRow.relationship ?? null,
        access,
        cleanEmail,
        phoneE164,
        tokenHash,
        contactRow.alertChannels ?? ['email', 'push'],
      ],
    );
    return { link: rows[0] ?? null, inviteToken: guardianMemberId ? null : rawInviteToken };
  }

  /** Serialised per member so two parallel requests cannot both take the last of the five slots. */
  async enrolGuardian(memberId, input, client) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 7))', [memberId]);
    const { rows: [{ n }] } = await client.query(
      'SELECT count(*)::int AS n FROM care_contacts WHERE member_id = $1 AND is_guardian', [memberId],
    );
    if (n >= MAX_GUARDIANS) return { full: true };
    let guardianRow = null;
    if (input.contactId) {
      const { rows } = await client.query(
        `UPDATE care_contacts SET is_guardian = TRUE, relationship = COALESCE($3, relationship),
                access_level = $4, alert_channels = $5
          WHERE member_id = $1 AND id = $2 RETURNING ${GUARDIAN_SELECT}`,
        [memberId, input.contactId, input.relationship ?? null, input.accessLevel, input.alertChannels],
      );
      guardianRow = rows[0] ?? null;
    } else {
      const cleanEmail = input.email ? input.email.trim().toLowerCase() : null;
      const { rows } = await client.query(
        `INSERT INTO care_contacts (member_id, name, role, email, phone, relationship, is_guardian, access_level, alert_channels, email_verified, email_verified_at)
         VALUES (
           $1, $2, 'caregiver', $3, $4, $5, TRUE, $6, $7,
           EXISTS (SELECT 1 FROM members WHERE email IS NOT NULL AND lower(email) = $8 AND email_verified = TRUE),
           CASE WHEN EXISTS (SELECT 1 FROM members WHERE email IS NOT NULL AND lower(email) = $8 AND email_verified = TRUE) THEN now() ELSE NULL END
         ) RETURNING ${GUARDIAN_SELECT}`,
        [memberId, input.name, input.email ?? null, input.phone ?? null, input.relationship ?? null, input.accessLevel, input.alertChannels, cleanEmail],
      );
      guardianRow = rows[0] ?? null;
    }
    const synced = guardianRow ? await this.#syncGuardianLink(memberId, guardianRow, client).catch(() => null) : null;
    return { guardian: guardianRow, inviteToken: synced?.inviteToken ?? null, linkedMemberId: synced?.link?.guardianMemberId ?? null };
  }

  async updateGuardian(memberId, id, patch, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE care_contacts SET relationship = COALESCE($3, relationship), access_level = COALESCE($4, access_level),
              alert_channels = COALESCE($5, alert_channels)
        WHERE member_id = $1 AND id = $2 AND is_guardian RETURNING ${GUARDIAN_SELECT}`,
      [memberId, id, patch.relationship ?? null, patch.accessLevel ?? null, patch.alertChannels ?? null],
    );
    const updated = rows[0] ?? null;
    if (updated) {
      await client.query(
        `UPDATE guardian_links
            SET relationship = COALESCE($3, relationship),
                access_level = COALESCE($4, access_level),
                alert_channels = COALESCE($5, alert_channels),
                status = COALESCE($6, status),
                updated_at = now()
          WHERE patient_id = $1 AND care_contact_id = $2`,
        [memberId, id, patch.relationship ?? null, patch.accessLevel ?? null, patch.alertChannels ?? null, patch.status ?? null],
      ).catch(() => {});
    }
    return updated;
  }

  /** The contact stays in the care team; it just stops being alerted automatically. */
  async unenrolGuardian(memberId, id, client = this.pool) {
    const { rowCount } = await client.query(
      `UPDATE care_contacts SET is_guardian = FALSE WHERE member_id = $1 AND id = $2 AND is_guardian`, [memberId, id],
    );
    if (rowCount > 0) {
      await client.query(
        `UPDATE guardian_links SET status = 'revoked', updated_at = now() WHERE patient_id = $1 AND care_contact_id = $2`,
        [memberId, id],
      ).catch(() => {});
    }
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

  // ── Guardian Mode Access Scope & Audit ────────────────────────────────────

  async acceptGuardianInvite(guardianMemberId, rawToken, client = this.pool) {
    const tokenHash = sha256Hex(rawToken);
    const { rows } = await client.query(
      `UPDATE guardian_links
          SET guardian_member_id = $1,
              status = 'active',
              accepted_at = COALESCE(accepted_at, now()),
              updated_at = now()
        WHERE invite_token_hash = $2
          AND patient_id <> $1
          AND status IN ('invited', 'active')
        RETURNING id, patient_id AS "patientId", guardian_member_id AS "guardianMemberId",
                  relationship, access_level AS "accessLevel", status`,
      [guardianMemberId, tokenHash],
    );
    return rows[0] ?? null;
  }

  async getGuardianLink(guardianMemberId, patientId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT gl.id,
              gl.patient_id AS "patientId",
              gl.guardian_member_id AS "guardianMemberId",
              gl.relationship,
              gl.access_level AS "accessLevel",
              gl.status,
              COALESCE(m.full_name, m.email, 'Family Member') AS "patientName",
              m.email AS "patientEmail",
              m.phone_e164 AS "patientPhone",
              m.blood_group AS "bloodGroup",
              m.dob::text AS dob,
              m.gender,
              COALESCE(NULLIF(m.timezone, ''), 'Asia/Kolkata') AS timezone
         FROM guardian_links gl
         JOIN members m ON m.id = gl.patient_id
        WHERE gl.patient_id = $2
          AND gl.guardian_member_id = $1
          AND gl.status = 'active'
          AND m.status = 'active'
        LIMIT 1`,
      [guardianMemberId, patientId],
    );
    if (rows[0]) return rows[0];

    // Fallback check against legacy care_contacts email/phone match
    const { rows: fallback } = await client.query(
      `SELECT c.id,
              c.member_id AS "patientId",
              gm.id AS "guardianMemberId",
              c.relationship,
              CASE WHEN c.access_level IN ('primary', 'clinical', 'standard') THEN c.access_level ELSE 'clinical' END AS "accessLevel",
              'active' AS status,
              COALESCE(m.full_name, m.email, 'Family Member') AS "patientName",
              m.email AS "patientEmail",
              m.phone_e164 AS "patientPhone",
              m.blood_group AS "bloodGroup",
              m.dob::text AS dob,
              m.gender,
              COALESCE(NULLIF(m.timezone, ''), 'Asia/Kolkata') AS timezone
         FROM members gm
         JOIN care_contacts c
           ON c.member_id = $2
          AND c.is_guardian = TRUE
          AND (
            (c.email IS NOT NULL AND gm.email IS NOT NULL AND lower(c.email) = lower(gm.email))
            OR (c.phone IS NOT NULL AND gm.phone_e164 IS NOT NULL AND regexp_replace(c.phone, '[^0-9+]', '', 'g') = gm.phone_e164)
          )
         JOIN members m ON m.id = c.member_id
        WHERE gm.id = $1 AND m.status = 'active' AND c.member_id <> $1
        LIMIT 1`,
      [guardianMemberId, patientId],
    );
    return fallback[0] ?? null;
  }

  async logGuardianAccess(patientId, guardianMemberId, resourceType, resourceId, action = 'view', client = this.pool) {
    try {
      await client.query(
        `INSERT INTO guardian_access_logs (patient_id, guardian_member_id, resource_type, resource_id, action)
         VALUES ($1, $2, $3, $4, $5)`,
        [patientId, guardianMemberId, resourceType, resourceId ? String(resourceId) : null, action],
      );
    } catch {
      // non-fatal audit write
    }
  }

  async acknowledgeAlert(patientId, guardianMemberId, guardianName, alertKey, note = null, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO guardian_alert_acknowledgements (patient_id, alert_key, guardian_member_id, guardian_name, note)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, patient_id AS "patientId", alert_key AS "alertKey",
                 guardian_member_id AS "guardianMemberId", guardian_name AS "guardianName",
                 note, acknowledged_at AS "acknowledgedAt"`,
      [patientId, alertKey, guardianMemberId, guardianName || 'Guardian', note],
    );
    return rows[0];
  }

  async listRecentAcknowledgements(patientId, sinceHours = 24, client = this.pool) {
    const { rows } = await client.query(
      `SELECT id, alert_key AS "alertKey", guardian_member_id AS "guardianMemberId",
              guardian_name AS "guardianName", note, acknowledged_at AS "acknowledgedAt"
         FROM guardian_alert_acknowledgements
        WHERE patient_id = $1
          AND acknowledged_at >= now() - make_interval(hours => $2::int)
        ORDER BY acknowledged_at DESC
        LIMIT 50`,
      [patientId, sinceHours],
    );
    return rows;
  }

  // ── Patient Delivery Addresses ────────────────────────────────────────────

  async listAddresses(memberId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${ADDRESS_SELECT}
         FROM member_addresses
        WHERE member_id = $1
        ORDER BY is_default DESC, created_at DESC`,
      [memberId],
    );
    return rows;
  }

  async getDefaultAddress(memberId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${ADDRESS_SELECT}
         FROM member_addresses
        WHERE member_id = $1
        ORDER BY is_default DESC, created_at DESC
        LIMIT 1`,
      [memberId],
    );
    return rows[0] ?? null;
  }

  async createAddress(memberId, data) {
    return withTransaction(this.pool, async (client) => {
      if (data.isDefault !== false) {
        await client.query('UPDATE member_addresses SET is_default = FALSE WHERE member_id = $1', [memberId]);
      }
      const { rows } = await client.query(
        `INSERT INTO member_addresses (
           member_id, label, recipient_name, recipient_phone, line1, line2, landmark,
           city, state, pincode, lat, lng, delivery_instructions, is_default
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING ${ADDRESS_SELECT}`,
        [
          memberId,
          data.label || 'Home',
          data.recipientName,
          data.recipientPhone,
          data.line1,
          data.line2 ?? null,
          data.landmark ?? null,
          data.city,
          data.state,
          data.pincode,
          data.lat ?? null,
          data.lng ?? null,
          data.deliveryInstructions ?? null,
          data.isDefault !== false,
        ],
      );
      return rows[0];
    });
  }

  async deleteAddress(memberId, addressId, client = this.pool) {
    const { rowCount } = await client.query(
      'DELETE FROM member_addresses WHERE member_id = $1 AND id = $2',
      [memberId, addressId],
    );
    return rowCount > 0;
  }

  // ── Patient Preferred / Saved Pharmacies ──────────────────────────────────

  async listPreferredPharmacies(patientId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT id, patient_id AS "patientId", store_name AS "storeName", store_type AS "storeType",
              phone, whatsapp_number AS "whatsappNumber", address, pincode,
              lat::float8 AS lat, lng::float8 AS lng, is_favorite AS "isFavorite",
              external_place_id AS "externalPlaceId", created_at AS "createdAt"
         FROM patient_preferred_pharmacies
        WHERE patient_id = $1
        ORDER BY is_favorite DESC, created_at DESC`,
      [patientId],
    );
    return rows;
  }

  async savePreferredPharmacy(patientId, data, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO patient_preferred_pharmacies (
         patient_id, store_name, store_type, phone, whatsapp_number, address,
         pincode, lat, lng, is_favorite, external_place_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, patient_id AS "patientId", store_name AS "storeName", store_type AS "storeType",
                 phone, whatsapp_number AS "whatsappNumber", address, pincode,
                 lat::float8 AS lat, lng::float8 AS lng, is_favorite AS "isFavorite",
                 external_place_id AS "externalPlaceId", created_at AS "createdAt"`,
      [
        patientId,
        data.storeName,
        data.storeType || 'local_chemist',
        data.phone ?? null,
        data.whatsappNumber ?? data.phone ?? null,
        data.address ?? null,
        data.pincode ?? null,
        data.lat ?? null,
        data.lng ?? null,
        data.isFavorite !== false,
        data.externalPlaceId ?? null,
      ],
    );
    return rows[0];
  }

  // ── Guardian Refill & Urgency Requests ────────────────────────────────────

  async createRefillRequest(patientId, {
    token,
    urgency,
    medicines,
    patientSummary,
    expiresAt,
    deliveryAddressSnapshot = {},
    prescriptionDocumentId = null,
    orderedByGuardianId = null,
    estimatedTotalInr = null,
  }, client = this.pool) {
    return withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO guardian_refill_requests
           (patient_id, token, urgency, medicines, patient_summary, expires_at,
            delivery_address_snapshot, prescription_document_id, ordered_by_guardian_id, estimated_total_inr)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7::jsonb, $8, $9, $10)
         RETURNING id, token, urgency, medicines, patient_summary AS "patientSummary",
                   delivery_address_snapshot AS "deliveryAddressSnapshot",
                   prescription_document_id AS "prescriptionDocumentId",
                   estimated_total_inr::float8 AS "estimatedTotalInr",
                   status, expires_at AS "expiresAt", created_at AS "createdAt"`,
        [
          patientId,
          token,
          urgency,
          JSON.stringify(medicines),
          JSON.stringify(patientSummary),
          expiresAt,
          JSON.stringify(deliveryAddressSnapshot ?? {}),
          prescriptionDocumentId,
          orderedByGuardianId,
          estimatedTotalInr,
        ],
      );
      const record = rows[0];
      if (record && Array.isArray(medicines)) {
        for (const m of medicines) {
          await tx.query(
            `INSERT INTO refill_order_items (
               refill_request_id, medication_id, medicine_name, generic_name, dosage,
               cdsco_schedule, pack_quantity, units_per_pack, jan_aushadhi_mrp_inr, brand_mrp_inr, use_generic_substitute
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
              record.id,
              m.id ?? null,
              m.name,
              m.genericName ?? m.janAushadhiGeneric ?? m.name,
              m.dosage ?? null,
              m.cdscoSchedule ?? 'OTC',
              m.packQuantity ?? 1,
              m.unitsPerPack ?? 10,
              m.estimatedJanAushadhiPriceInr ?? null,
              m.estimatedBrandPriceInr ?? null,
              Boolean(m.useGenericSubstitute),
            ],
          );
        }
      }
      return record;
    });
  }

  async getRefillRequestByToken(token, client = this.pool) {
    const { rows } = await client.query(
      `SELECT r.id, r.patient_id AS "patientId", r.token, r.urgency, r.medicines,
              r.patient_summary AS "patientSummary", r.status, r.ordered_by_name AS "orderedByName",
              r.ordered_channel AS "orderedChannel", r.delivery_eta AS "deliveryEta",
              r.delivery_address_snapshot AS "deliveryAddressSnapshot",
              r.pharmacy_snapshot AS "pharmacySnapshot",
              r.prescription_document_id AS "prescriptionDocumentId",
              r.estimated_total_inr::float8 AS "estimatedTotalInr",
              r.delivered_at AS "deliveredAt", r.restocked_at AS "restockedAt",
              r.notes, r.ordered_at AS "orderedAt", r.expires_at AS "expiresAt", r.created_at AS "createdAt",
              COALESCE(m.full_name, 'Family Member') AS "patientName",
              COALESCE(m.phone_e164, m.identity->>'phone', '') AS "patientPhone",
              m.email AS "patientEmail"
         FROM guardian_refill_requests r
         JOIN members m ON m.id = r.patient_id
        WHERE r.token = $1`,
      [token],
    );
    return rows[0] ?? null;
  }

  async confirmRefillRequest(token, { orderedByName, orderedChannel, deliveryEta, notes, pharmacySnapshot = null, orderedByGuardianId = null, estimatedTotalInr = null }, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE guardian_refill_requests
          SET status = 'ordered',
              ordered_by_name = COALESCE($2, ordered_by_name),
              ordered_channel = COALESCE($3, ordered_channel),
              delivery_eta = COALESCE($4, delivery_eta),
              notes = COALESCE($5, notes),
              pharmacy_snapshot = COALESCE($6::jsonb, pharmacy_snapshot),
              ordered_by_guardian_id = COALESCE($7, ordered_by_guardian_id),
              estimated_total_inr = COALESCE($8, estimated_total_inr),
              ordered_at = COALESCE(ordered_at, NOW()),
              updated_at = NOW()
        WHERE token = $1
        RETURNING id, patient_id AS "patientId", token, status, ordered_by_name AS "orderedByName",
                  ordered_channel AS "orderedChannel", delivery_eta AS "deliveryEta",
                  pharmacy_snapshot AS "pharmacySnapshot", ordered_at AS "orderedAt"`,
      [
        token,
        orderedByName ?? null,
        orderedChannel ?? null,
        deliveryEta ?? null,
        notes ?? null,
        pharmacySnapshot ? JSON.stringify(pharmacySnapshot) : null,
        orderedByGuardianId,
        estimatedTotalInr,
      ],
    );
    return rows[0] ?? null;
  }

  /**
   * Marks a refill request delivered and automatically increments remaining supply
   * on the patient's active medications in a single transaction (idempotent via restocked_at IS NULL).
   */
  async markRefillDelivered(tokenOrId, { byId = false, guardianMemberId = null, unitsPerPackDefault = 10 } = {}) {
    return withTransaction(this.pool, async (client) => {
      const whereClause = byId ? 'id = $1::uuid' : 'token = $1';
      const { rows } = await client.query(
        `UPDATE guardian_refill_requests
            SET status = 'delivered',
                delivered_at = COALESCE(delivered_at, now()),
                ordered_by_guardian_id = COALESCE(ordered_by_guardian_id, $2),
                updated_at = now()
          WHERE ${whereClause}
            AND status IN ('pending', 'viewed', 'ordered')
         RETURNING id, patient_id AS "patientId", token, medicines, status, delivered_at AS "deliveredAt", restocked_at AS "restockedAt"`,
        [tokenOrId, guardianMemberId],
      );
      const req = rows[0] ?? null;
      if (!req) return null;

      let restocked = [];
      if (!req.restockedAt) {
        const { rows: orderItems } = await client.query(
          `SELECT medication_id AS "medicationId", medicine_name AS "medicineName", pack_quantity AS "packQuantity", units_per_pack AS "unitsPerPack"
             FROM refill_order_items
            WHERE refill_request_id = $1`,
          [req.id],
        );

        const sourceItems = orderItems.length > 0
          ? orderItems
          : (req.medicines || []).map((m) => ({
            medicationId: m.id ?? null,
            medicineName: m.name,
            packQuantity: m.packQuantity ?? 1,
            unitsPerPack: m.unitsPerPack ?? unitsPerPackDefault,
          }));

        for (const item of sourceItems) {
          if (!item.medicationId) continue;
          const addCount = Math.max(1, Number(item.packQuantity || 1) * Number(item.unitsPerPack || unitsPerPackDefault));
          const { rows: medRows } = await client.query(
            `UPDATE clinical_records
                SET details = jsonb_set(
                      COALESCE(details, '{}'::jsonb),
                      '{supply,remaining}',
                      to_jsonb(
                        COALESCE(NULLIF(details #>> '{supply,remaining}', '')::numeric, 0) + $3::numeric
                      ),
                      true
                    ),
                    updated_at = now()
              WHERE id = $1 AND patient_id = $2 AND record_type = 'medication' AND deleted_at IS NULL
                AND COALESCE((details->>'noCount')::boolean, false) = false
              RETURNING id, name, (details #>> '{supply,remaining}')::numeric AS remaining`,
            [item.medicationId, req.patientId, addCount],
          );
          if (medRows[0]) {
            restocked.push({ medicationId: medRows[0].id, name: medRows[0].name, addedUnits: addCount, newRemaining: Number(medRows[0].remaining) });
          }
        }

        await client.query(
          `UPDATE guardian_refill_requests SET restocked_at = now(), updated_at = now() WHERE id = $1`,
          [req.id],
        );
      }

      return { ...req, restocked };
    });
  }

  async listRefillRequests(patientId, limit = 10, client = this.pool) {
    const { rows } = await client.query(
      `SELECT id, token, urgency, medicines, status, ordered_by_name AS "orderedByName",
              ordered_channel AS "orderedChannel", delivery_eta AS "deliveryEta",
              delivery_address_snapshot AS "deliveryAddressSnapshot",
              pharmacy_snapshot AS "pharmacySnapshot",
              delivered_at AS "deliveredAt", restocked_at AS "restockedAt",
              ordered_at AS "orderedAt", expires_at AS "expiresAt", created_at AS "createdAt"
         FROM guardian_refill_requests
        WHERE patient_id = $1
        ORDER BY created_at DESC
        LIMIT $2`,
      [patientId, limit],
    );
    return rows;
  }

  /** Linked FitSure accounts for a patient's enrolled guardians (guardian_links + email/phone match fallback). */
  async listGuardianAccounts(patientId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT DISTINCT ON (gm.id)
              gl.care_contact_id AS "contactId",
              gl.guardian_name AS name,
              COALESCE(gm.email, gl.invite_email) AS email,
              gm.id AS "guardianMemberId",
              gm.full_name AS "guardianAccountName",
              gl.access_level AS "accessLevel"
         FROM guardian_links gl
         JOIN members gm
           ON gm.status = 'active'
          AND gm.id <> $1
          AND (
            gl.guardian_member_id = gm.id
            OR (gl.invite_email IS NOT NULL AND gm.email IS NOT NULL AND lower(gm.email) = lower(gl.invite_email))
            OR (gl.invite_phone_e164 IS NOT NULL AND gm.phone_e164 IS NOT NULL AND gm.phone_e164 = gl.invite_phone_e164)
          )
        WHERE gl.patient_id = $1 AND gl.status = 'active'
       UNION
       SELECT DISTINCT ON (gm.id)
              c.id AS "contactId", c.name, c.email, gm.id AS "guardianMemberId", gm.full_name AS "guardianAccountName",
              CASE WHEN c.access_level IN ('primary', 'clinical', 'standard') THEN c.access_level ELSE 'clinical' END AS "accessLevel"
         FROM care_contacts c
         JOIN members gm
           ON gm.status = 'active' AND gm.id <> $1
          AND (
            (c.email IS NOT NULL AND gm.email IS NOT NULL AND lower(gm.email) = lower(c.email))
            OR (c.phone IS NOT NULL AND gm.phone_e164 IS NOT NULL AND regexp_replace(c.phone, '[^0-9+]', '', 'g') = gm.phone_e164)
          )
        WHERE c.member_id = $1 AND c.is_guardian`,
      [patientId],
    );
    return rows;
  }

  /** Patients who have enrolled the given FitSure member as their guardian (matched by link ID, email, or phone_e164). */
  async listGuardedPatients(guardianMemberId, client = this.pool) {
    const { rows } = await client.query(
      `WITH matched AS (
         SELECT gl.patient_id AS "patientId",
                COALESCE(m.full_name, m.email, 'Family Member') AS "patientName",
                m.email AS "patientEmail",
                COALESCE(m.phone_e164, m.identity->>'phone') AS "patientPhone",
                m.blood_group AS "bloodGroup",
                m.dob::text AS dob,
                gl.relationship,
                gl.access_level AS "accessLevel",
                gl.care_contact_id AS "contactId",
                gl.created_at AS "addedAt"
           FROM guardian_links gl
           JOIN members gm ON gm.id = $1
           JOIN members m ON m.id = gl.patient_id
          WHERE gl.status = 'active'
            AND m.status = 'active'
            AND gl.patient_id <> $1
            AND (
              gl.guardian_member_id = $1
              OR (gl.invite_email IS NOT NULL AND gm.email IS NOT NULL AND lower(gl.invite_email) = lower(gm.email))
              OR (gl.invite_phone_e164 IS NOT NULL AND gm.phone_e164 IS NOT NULL AND gl.invite_phone_e164 = gm.phone_e164)
            )
         UNION ALL
         SELECT c.member_id AS "patientId",
                COALESCE(m.full_name, m.email, 'Family Member') AS "patientName",
                m.email AS "patientEmail",
                COALESCE(m.phone_e164, m.identity->>'phone') AS "patientPhone",
                m.blood_group AS "bloodGroup",
                m.dob::text AS dob,
                c.relationship,
                CASE WHEN c.access_level IN ('primary', 'clinical', 'standard') THEN c.access_level ELSE 'clinical' END AS "accessLevel",
                c.id AS "contactId",
                c.created_at AS "addedAt"
           FROM members gm
           JOIN care_contacts c
             ON (
               (c.email IS NOT NULL AND gm.email IS NOT NULL AND lower(c.email) = lower(gm.email))
               OR (c.phone IS NOT NULL AND gm.phone_e164 IS NOT NULL AND regexp_replace(c.phone, '[^0-9+]', '', 'g') = gm.phone_e164)
             )
           JOIN members m ON m.id = c.member_id
          WHERE gm.id = $1
            AND c.is_guardian = TRUE
            AND m.status = 'active'
            AND c.member_id <> $1
       )
       SELECT DISTINCT ON ("patientId") *
         FROM matched
        ORDER BY "patientId", "addedAt" DESC`,
      [guardianMemberId],
    );
    return rows;
  }
}
