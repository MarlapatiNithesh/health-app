import { withTransaction } from '../../database/pool.js';
import { TASK_SELECT } from '../dashboard/task.repository.js';


const MEDICATION_SELECT = `
  id, name, dose, frequency, route, code, status,
  units_per_pack AS "unitsPerPack", prescribed_quantity AS "prescribedQuantity",
  remaining_units::float8 AS "remainingUnits", unit_label AS "unitLabel",
  duration_days AS "durationDays", course_type AS "courseType",
  document_id AS "documentId",
  start_at AS "startAt", end_at AS "endAt", details
`;

const DECREMENT_SUPPLY_SQL = `
  UPDATE clinical_records
     SET details = jsonb_set(
           details, '{supply,remaining}',
           to_jsonb(GREATEST(
             (details #>> '{supply,remaining}')::numeric
               - CASE WHEN jsonb_typeof(details #> '{supply,perDose}') = 'number'
                      THEN (details #>> '{supply,perDose}')::numeric ELSE 1 END,
             0))),
         remaining_units = GREATEST(
           COALESCE(remaining_units, (details #>> '{supply,remaining}')::numeric)
             - CASE WHEN jsonb_typeof(details #> '{supply,perDose}') = 'number'
                    THEN (details #>> '{supply,perDose}')::numeric ELSE 1 END,
           0),
         updated_at = now()
   WHERE id = $1 AND patient_id = $2
     AND (jsonb_typeof(details #> '{supply,remaining}') = 'number' OR remaining_units IS NOT NULL)`;

/** Medicines (clinical_records), their dose tasks, refill requests and adherence. */
export class MedicationRepository {
  constructor(pool) {
    this.pool = pool;
  }


  /* ── medication doses ──────────────────────────────────────────── */

  // Expands every active medication's schedule into one care_task per dose
  // slot for [fromDate, toDate]. Idempotent via the (member_id, source_key)
  // unique index. Days before the medication was added to the app are skipped
  // so adherence only counts time the schedule was actually tracked.
  async ensureDoses(memberId, fromDate, toDate, timeZone, client = this.pool) {
    await client.query(
      `INSERT INTO care_tasks
         (member_id, kind, title, subtitle, status, priority, for_date, due_at, source_key, metadata)
       SELECT $1, 'medication', slot.title, slot.note, 'pending', 'normal',
              slot.day, slot.due_at, slot.source_key,
              jsonb_build_object('medicationId', slot.medication_id, 'time', slot.slot_time)
         FROM (
           SELECT cr.id AS medication_id,
                  concat_ws(' ', cr.name, cr.dose) AS title,
                  COALESCE(NULLIF(s.entry ->> 'note', ''), NULLIF(cr.details ->> 'purpose', '')) AS note,
                  d.day::date AS day,
                  s.slot_time,
                  (d.day::date + s.slot_time::time) AT TIME ZONE $4::text AS due_at,
                  'dose:' || cr.id || ':' || d.day::date || ':' || s.slot_time AS source_key
             FROM clinical_records cr
             JOIN members m ON m.id = cr.patient_id
            CROSS JOIN LATERAL (
              SELECT e AS entry,
                     CASE WHEN e ->> 'time' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN e ->> 'time' END AS slot_time
                FROM jsonb_array_elements(
                       CASE WHEN jsonb_typeof(cr.details -> 'schedule') = 'array'
                            THEN cr.details -> 'schedule' ELSE '[]'::jsonb END) AS e
            ) s
            CROSS JOIN LATERAL generate_series(
              GREATEST(
                $2::date,
                CASE
                  WHEN cr.details #>> '{prescription,courseType}' = 'fixed'
                    AND NULLIF(cr.details #>> '{prescription,startedOn}', '') IS NOT NULL
                  THEN (cr.details #>> '{prescription,startedOn}')::date
                  ELSE (cr.created_at AT TIME ZONE $4::text)::date
                END
              )::timestamp,
              $3::date::timestamp,
              interval '1 day'
            ) AS d(day)
            WHERE cr.patient_id = $1 AND cr.record_type = 'medication'
              AND cr.status = 'active' AND cr.deleted_at IS NULL
              AND s.slot_time IS NOT NULL
              AND cr.start_at < (($3::date + 1)::timestamp AT TIME ZONE $4::text)
              AND ((d.day::date + s.slot_time::time) AT TIME ZONE $4::text) >= cr.start_at
              AND (m.last_login_at IS NULL OR (m.last_login_at AT TIME ZONE $4::text)::date <> d.day::date OR ((d.day::date + s.slot_time::time) AT TIME ZONE $4::text) >= m.last_login_at)
              AND (cr.end_at IS NULL OR cr.end_at >= ($2::date)::timestamp AT TIME ZONE $4::text)
              AND (cr.end_at IS NULL OR ((d.day::date + s.slot_time::time) AT TIME ZONE $4::text) <= cr.end_at)
         ) slot
       ON CONFLICT (member_id, source_key) WHERE source_key IS NOT NULL DO NOTHING`,
      [memberId, fromDate, toDate, timeZone],
    );
  }

  async listDoses(memberId, date, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${TASK_SELECT}
         FROM care_tasks
        WHERE member_id = $1 AND for_date = $2 AND kind = 'medication'
        ORDER BY due_at, title`,
      [memberId, date],
    );
    return rows;
  }

  async listMedicationDosesInRange(memberId, medicationId, fromDate, toDate, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${TASK_SELECT}
         FROM care_tasks
        WHERE member_id = $1
          AND kind = 'medication'
          AND metadata ->> 'medicationId' = $2
          AND for_date >= $3::date
          AND for_date <= $4::date
        ORDER BY for_date ASC, due_at ASC`,
      [memberId, medicationId, fromDate, toDate],
    );
    return rows;
  }

  async getDose(memberId, doseId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${TASK_SELECT} FROM care_tasks WHERE member_id = $1 AND id = $2 AND kind = 'medication'`,
      [memberId, doseId],
    );
    return rows[0] ?? null;
  }

  // Marks the dose taken and draws down the medication's remaining supply in
  // one atomic SQL statement (1 DB round-trip instead of BEGIN/2xUPDATE/COMMIT).
  async takeDose(memberId, doseId, takenAt) {
    const { rows } = await this.pool.query(
      `WITH updated AS (
         UPDATE care_tasks
            SET status = 'done', completed_at = $3, metadata = metadata - 'snoozedUntil', updated_at = now()
          WHERE member_id = $1 AND id = $2 AND kind = 'medication' AND status <> 'done'
          RETURNING ${TASK_SELECT}
       ),
       dec AS (
         UPDATE clinical_records cr
            SET details = jsonb_set(
                  cr.details, '{supply,remaining}',
                  to_jsonb(GREATEST(
                    (cr.details #>> '{supply,remaining}')::numeric
                      - CASE WHEN jsonb_typeof(cr.details #> '{supply,perDose}') = 'number'
                             THEN (cr.details #>> '{supply,perDose}')::numeric ELSE 1 END,
                    0))),
                remaining_units = GREATEST(
                  COALESCE(cr.remaining_units, (cr.details #>> '{supply,remaining}')::numeric)
                    - CASE WHEN jsonb_typeof(cr.details #> '{supply,perDose}') = 'number'
                           THEN (cr.details #>> '{supply,perDose}')::numeric ELSE 1 END,
                  0),
                updated_at = now()
           FROM updated u
          WHERE (u.metadata ->> 'medicationId') ~* '^[0-9a-f-]{36}$'
            AND cr.id = (u.metadata ->> 'medicationId')::uuid
            AND cr.patient_id = $1
            AND (jsonb_typeof(cr.details #> '{supply,remaining}') = 'number' OR cr.remaining_units IS NOT NULL)
       )
       SELECT * FROM updated`,
      [memberId, doseId, takenAt],
    );
    const dose = rows[0] ?? null;
    return { dose, transitioned: Boolean(dose) };
  }

  async skipDose(memberId, doseId, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE care_tasks
          SET status = 'skipped', completed_at = NULL, metadata = metadata - 'snoozedUntil', updated_at = now()
        WHERE member_id = $1 AND id = $2 AND kind = 'medication' AND status = 'pending'
        RETURNING ${TASK_SELECT}`,
      [memberId, doseId],
    );
    return rows[0] ?? null;
  }

  async snoozeDose(memberId, doseId, until, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE care_tasks
          SET metadata = metadata || jsonb_build_object('snoozedUntil', $3::timestamptz), updated_at = now()
        WHERE member_id = $1 AND id = $2 AND kind = 'medication' AND status = 'pending'
        RETURNING ${TASK_SELECT}`,
      [memberId, doseId, until],
    );
    return rows[0] ?? null;
  }

  async resetPendingDoses(memberId, medicationId, fromDate, client = this.pool) {
    await client.query(
      `DELETE FROM care_tasks
        WHERE member_id = $1 AND kind = 'medication' AND status = 'pending'
          AND for_date >= $3::date AND metadata ->> 'medicationId' = $2`,
      [memberId, medicationId, fromDate],
    );
  }

  // Pending doses that are overdue right now, across all members, for the
  // escalation worker. Served by idx_care_tasks_due_doses (partial, on due_at).
  // Never returns doses belonging to stopped, completed, or expired prescriptions.
  async listOverdueDoses(now, { maxAgeMinutes, limit }, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ct.id, ct.member_id AS "memberId", ct.title, ct.subtitle, ct.due_at AS "dueAt", ct.metadata,
              m.timezone, m.full_name AS "fullName", m.care_settings #> '{missedDose}' AS "missedDose"
         FROM care_tasks ct
         JOIN members m ON m.id = ct.member_id
         LEFT JOIN clinical_records cr
                ON cr.id::text = ct.metadata ->> 'medicationId'
               AND cr.patient_id = ct.member_id
               AND cr.record_type = 'medication'
        WHERE ct.kind = 'medication' AND ct.status = 'pending'
          AND ct.for_date = timezone(COALESCE(NULLIF(m.timezone, ''), 'Asia/Kolkata'), $1::timestamptz)::date
          AND ct.due_at <= $1::timestamptz
          AND ct.due_at > $1::timestamptz - make_interval(mins => $2::int)
          AND COALESCE(m.care_settings #>> '{missedDose,enabled}', 'true') <> 'false'
          AND m.status = 'active'
          AND (m.last_login_at IS NULL OR (m.last_login_at AT TIME ZONE COALESCE(NULLIF(m.timezone, ''), 'Asia/Kolkata'))::date <> ct.for_date OR ct.due_at >= m.last_login_at)
          AND (cr.id IS NULL OR (cr.status = 'active' AND cr.deleted_at IS NULL AND (cr.end_at IS NULL OR cr.end_at >= ct.due_at)))
        ORDER BY ct.due_at
        LIMIT $3`,
      [now, maxAgeMinutes, limit],
    );
    return rows;
  }

  // Exactly one sweep wins the right to alert the caregiver for a given dose.
  async claimCaregiverAlert(doseId, now, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE care_tasks
          SET metadata = metadata || jsonb_build_object('caregiverAlertedAt', $2::timestamptz)
        WHERE id = $1 AND status = 'pending' AND NOT (metadata ? 'caregiverAlertedAt')
        RETURNING id`,
      [doseId, now],
    );
    return rows.length > 0;
  }

  async releaseCaregiverAlert(doseId, client = this.pool) {
    await client.query(
      `UPDATE care_tasks SET metadata = metadata - 'caregiverAlertedAt' WHERE id = $1`,
      [doseId],
    );
  }

  async suppressDoseReminders(memberId, doseId, client = this.pool) {
    await client.query(
      `UPDATE notifications
          SET status = 'suppressed',
              read_at = COALESCE(read_at, now()),
              metadata = COALESCE(metadata, '{}'::jsonb) || '{"suppressReason":"dose_resolved"}'::jsonb,
              updated_at = now()
        WHERE member_id = $1 AND source_type = 'care_task' AND source_ref_id = $2
          AND status NOT IN ('dismissed', 'suppressed')`,
      [memberId, doseId],
    );
  }

  async getAdherence(memberId, fromDate, now, client = this.pool) {
    const { rows } = await client.query(
      `SELECT count(*) FILTER (WHERE status = 'done')::int AS taken, count(*)::int AS total
         FROM care_tasks
        WHERE member_id = $1 AND kind = 'medication'
          AND for_date >= $2::date AND due_at <= $3::timestamptz`,
      [memberId, fromDate, now],
    );
    return rows[0];
  }

  /* ── medications (clinical_records) ────────────────────────────── */

  async listMedications(patientId, now, { includeInactive = false } = {}, client = this.pool) {
    const activeOnly = !includeInactive;
    const sql = activeOnly
      ? `SELECT ${MEDICATION_SELECT}
           FROM clinical_records
          WHERE patient_id = $1 AND record_type = 'medication' AND status = 'active'
            AND deleted_at IS NULL AND start_at <= $2::timestamptz
            AND (end_at IS NULL OR end_at > $2::timestamptz)
          ORDER BY start_at, name`
      : `SELECT ${MEDICATION_SELECT}
           FROM clinical_records
          WHERE patient_id = $1 AND record_type = 'medication'
            AND status IN ('active', 'completed', 'expired')
            AND deleted_at IS NULL AND start_at <= $2::timestamptz
          ORDER BY (status = 'active') DESC, start_at DESC, name`;
    const { rows } = await client.query(sql, [patientId, now]);
    return rows;
  }

  async getDoseCountsByMedication(memberId, now, today = null, client = this.pool) {
    const todayDate = today || now.toISOString().slice(0, 10);
    const { rows } = await client.query(
      `SELECT ct.metadata ->> 'medicationId' AS "medicationId",
              count(*) FILTER (WHERE ct.status = 'done')::int AS taken,
              count(*) FILTER (WHERE ct.status = 'skipped')::int AS skipped,
              count(*) FILTER (WHERE ct.status = 'pending' AND ct.for_date = $3::date)::int AS "todayPending",
              count(*) FILTER (WHERE ct.status = 'pending' AND ct.due_at >= $2::timestamptz)::int AS "futurePending"
         FROM care_tasks ct
        WHERE ct.member_id = $1 AND ct.kind = 'medication'
          AND ct.metadata ? 'medicationId'
        GROUP BY ct.metadata ->> 'medicationId'`,
      [memberId, now, todayDate],
    );
    return new Map(rows.map((r) => [r.medicationId, r]));
  }

  /**
   * Transitions expired fixed-duration prescriptions to 'completed', removes any pending
   * future doses past end_at, suppresses open notifications, and clears refill requests.
   */
  async completeExpiredMedications(now, memberId = null) {
    const { rows: expired } = await this.pool.query(
      `UPDATE clinical_records
          SET status = 'completed',
              updated_at = now()
        WHERE record_type = 'medication'
          AND status = 'active'
          AND deleted_at IS NULL
          AND end_at IS NOT NULL
          AND end_at <= $1::timestamptz
          AND ($2::uuid IS NULL OR patient_id = $2::uuid)
        RETURNING id, patient_id AS "patientId", name, dose, frequency, start_at AS "startAt", end_at AS "endAt", details`,
      [now, memberId],
    );
    if (expired.length === 0) return [];

    const ids = expired.map((m) => m.id);
    const [{ rows: deletedDoses }] = await Promise.all([
      this.pool.query(
        `DELETE FROM care_tasks
          WHERE kind = 'medication'
            AND status = 'pending'
            AND (metadata ->> 'medicationId') = ANY($1::text[])
            AND due_at > $2::timestamptz
          RETURNING id`,
        [ids, now],
      ),
      this.pool.query(
        `DELETE FROM care_tasks
          WHERE kind = 'refill'
            AND (metadata ->> 'medicationId') = ANY($1::text[])`,
        [ids],
      ),
    ]);
    const deletedDoseIds = deletedDoses.map((d) => String(d.id));
    if (deletedDoseIds.length > 0) {
      await this.pool.query(
        `UPDATE notifications
            SET status = 'suppressed',
                metadata = COALESCE(metadata, '{}'::jsonb) || '{"suppressReason":"prescription_completed"}'::jsonb,
                updated_at = now()
          WHERE source_type = 'care_task'
            AND source_ref_id = ANY($1::text[])
            AND status IN ('scheduled', 'enqueued')`,
        [deletedDoseIds],
      );
    }
    return expired;
  }

  /** Re-aligns uncompleted doses from `fromDate` forward when a user changes timezones. */
  async realignDosesForTimezone(memberId, fromDate, newTimeZone) {
    return withTransaction(this.pool, async (client) => {
      const { rows: removed } = await client.query(
        `DELETE FROM care_tasks
          WHERE member_id = $1 AND kind = 'medication' AND status = 'pending'
            AND for_date >= $2::date
          RETURNING id`,
        [memberId, fromDate],
      );
      if (removed.length > 0) {
        await client.query(
          `UPDATE notifications
              SET status = 'suppressed',
                  metadata = COALESCE(metadata, '{}'::jsonb) || '{"suppressReason":"timezone_changed"}'::jsonb,
                  updated_at = now()
            WHERE member_id = $1 AND source_type = 'care_task'
              AND source_ref_id = ANY($2::uuid[])
              AND status = 'scheduled'`,
          [memberId, removed.map((r) => r.id)],
        );
      }
      await this.ensureDoses(memberId, fromDate, fromDate, newTimeZone, client);
      return removed.length;
    });
  }

  async getMedication(patientId, medicationId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${MEDICATION_SELECT}
         FROM clinical_records
        WHERE patient_id = $1 AND id = $2 AND record_type = 'medication' AND deleted_at IS NULL`,
      [patientId, medicationId],
    );
    return rows[0] ?? null;
  }

  // A course that ends on a date (a 5-day prescription), or a medicine the person stopped
  // A stopped medicine keeps the doses already taken; its waiting and skipped ones are removed
  async removeOpenDoses(memberId, medicationId, fromDate, client = this.pool) {
    await client.query(
      `DELETE FROM care_tasks
        WHERE member_id = $1 AND kind = 'medication' AND status IN ('pending', 'skipped')
          AND for_date >= $3::date AND metadata ->> 'medicationId' = $2`,
      [memberId, medicationId, fromDate],
    );
  }

  async setMedicationEnd(patientId, medicationId, endAt, { stopped = false } = {}, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE clinical_records
          SET end_at = $3::timestamptz, status = CASE WHEN $4::boolean THEN 'stopped' ELSE status END, updated_at = now()
        WHERE patient_id = $1 AND id = $2 AND record_type = 'medication' AND deleted_at IS NULL
        RETURNING ${MEDICATION_SELECT}`,
      [patientId, medicationId, endAt, stopped],
    );
    return rows[0] ?? null;
  }

  async mergeMedicationDetails(patientId, medicationId, patch, client = this.pool) {
    const supply = patch.supply ?? {};
    const presc = patch.prescription ?? {};
    const { rows } = await client.query(
      `UPDATE clinical_records
          SET details = details || $3::jsonb,
              units_per_pack = COALESCE($4::int, units_per_pack),
              prescribed_quantity = COALESCE($5::int, prescribed_quantity),
              remaining_units = COALESCE($6::numeric, remaining_units),
              unit_label = COALESCE($7::text, unit_label),
              duration_days = COALESCE($8::int, duration_days),
              course_type = COALESCE($9::text, course_type),
              updated_at = now()
        WHERE patient_id = $1 AND id = $2 AND record_type = 'medication' AND deleted_at IS NULL
        RETURNING ${MEDICATION_SELECT}`,
      [
        patientId,
        medicationId,
        JSON.stringify(patch),
        supply.unitsPerPack ?? null,
        presc.prescribedQuantity ?? null,
        supply.remaining ?? null,
        supply.unit ?? null,
        presc.durationDays ?? null,
        presc.courseType ?? null,
      ],
    );
    return rows[0] ?? null;
  }

  /* ── refill requests ───────────────────────────────────────────── */

  async getMedicationsByIds(patientId, ids, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${MEDICATION_SELECT}
         FROM clinical_records
        WHERE patient_id = $1 AND id = ANY($2::uuid[]) AND record_type = 'medication' AND deleted_at IS NULL`,
      [patientId, ids],
    );
    return rows;
  }

  // One request per medication; returns the ids that were newly requested.
  async createRefillRequests(memberId, medications, forDate, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO care_tasks
         (member_id, kind, title, subtitle, status, priority, for_date, source_key, metadata)
       SELECT $1, 'refill', t.name, t.dose, 'pending', 'normal', $4::date,
              'refill:' || t.id, jsonb_build_object('medicationId', t.id)
         FROM unnest($2::uuid[], $3::text[], $5::text[]) AS t(id, name, dose)
       ON CONFLICT (member_id, source_key) WHERE source_key IS NOT NULL DO NOTHING
       RETURNING metadata ->> 'medicationId' AS id`,
      [memberId, medications.map((m) => m.id), medications.map((m) => m.name), forDate, medications.map((m) => m.dose ?? null)],
    );
    return new Set(rows.map((row) => row.id));
  }

  async getRefillRequestTimes(memberId, medicationIds, client = this.pool) {
    const { rows } = await client.query(
      `SELECT metadata ->> 'medicationId' AS id, created_at AS "requestedAt"
         FROM care_tasks
        WHERE member_id = $1 AND kind = 'refill' AND source_key = ANY($2::text[])`,
      [memberId, medicationIds.map((id) => `refill:${id}`)],
    );
    return new Map(rows.map((row) => [row.id, row.requestedAt]));
  }

  async listOpenRefillMedicationIds(memberId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT metadata ->> 'medicationId' AS id
         FROM care_tasks WHERE member_id = $1 AND kind = 'refill' AND status = 'pending'`,
      [memberId],
    );
    return new Set(rows.map((row) => row.id));
  }

  async clearRefillRequest(memberId, medicationId, client = this.pool) {
    await client.query(
      `DELETE FROM care_tasks WHERE member_id = $1 AND kind = 'refill' AND source_key = $2`,
      [memberId, `refill:${medicationId}`],
    );
  }

  /* ── appointments ──────────────────────────────────────────────── */

  /** Every scheduled medicine dose in a date range, newest day first. */
  async listDoseHistory(memberId, fromDate, toDate, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${TASK_SELECT}
         FROM care_tasks
        WHERE member_id = $1 AND kind = 'medication' AND for_date BETWEEN $2::date AND $3::date
        ORDER BY for_date DESC, due_at`,
      [memberId, fromDate, toDate],
    );
    return rows;
  }

}
