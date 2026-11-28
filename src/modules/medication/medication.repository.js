import { withTransaction } from '../../database/pool.js';

const TASK_SELECT = `
  id,
  kind,
  title,
  subtitle,
  status,
  priority,
  for_date::text   AS "forDate",
  due_at           AS "dueAt",
  progress_current AS "progressCurrent",
  progress_target  AS "progressTarget",
  progress_unit    AS "progressUnit",
  action_label     AS "actionLabel",
  metadata,
  completed_at     AS "completedAt"
`;

const MEDICATION_SELECT = `
  id, name, dose, frequency, route, code, start_at AS "startAt", end_at AS "endAt", details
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
         updated_at = now()
   WHERE id = $1 AND patient_id = $2
     AND jsonb_typeof(details #> '{supply,remaining}') = 'number'`;

export class CareRepository {
  constructor(pool) {
    this.pool = pool;
  }

  /* ── generic tasks (Today dashboard) ───────────────────────────── */

  async listTasksForDate(memberId, date, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${TASK_SELECT}
         FROM care_tasks
        WHERE member_id = $1 AND for_date = $2
        ORDER BY
          CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
          due_at NULLS LAST, created_at`,
      [memberId, date],
    );
    return rows;
  }

  async getTask(memberId, taskId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${TASK_SELECT} FROM care_tasks WHERE member_id = $1 AND id = $2`,
      [memberId, taskId],
    );
    return rows[0] ?? null;
  }

  async markStatus(memberId, taskId, status, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE care_tasks
          SET status = $3,
              completed_at = CASE WHEN $3 = 'done' THEN now() ELSE NULL END,
              updated_at = now()
        WHERE member_id = $1 AND id = $2
        RETURNING ${TASK_SELECT}`,
      [memberId, taskId, status],
    );
    return rows[0] ?? null;
  }

  async createTask(memberId, task, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO care_tasks
         (member_id, kind, title, subtitle, status, priority, for_date, due_at,
          progress_current, progress_target, progress_unit, action_label, metadata)
       VALUES ($1,$2,$3,$4,COALESCE($5,'pending'),COALESCE($6,'normal'),
               COALESCE($7,CURRENT_DATE),$8,$9,$10,$11,$12,COALESCE($13::jsonb,'{}'::jsonb))
       RETURNING ${TASK_SELECT}`,
      [
        memberId, task.kind, task.title, task.subtitle ?? null, task.status ?? null,
        task.priority ?? null, task.forDate ?? null, task.dueAt ?? null,
        task.progressCurrent ?? null, task.progressTarget ?? null, task.progressUnit ?? null,
        task.actionLabel ?? null, JSON.stringify(task.metadata ?? {}),
      ],
    );
    return rows[0] ?? null;
  }

  // Idempotent per (member, sourceKey): used for tasks derived from an event,
  // such as an accepted wellbeing suggestion.
  async createSourcedTask(memberId, task, sourceKey, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO care_tasks
         (member_id, kind, title, subtitle, status, priority, for_date,
          progress_current, progress_target, progress_unit, source_key, metadata)
       VALUES ($1, $2, $3, $4, 'pending', 'normal', $5::date, 0, $6, $7, $8, $9::jsonb)
       ON CONFLICT (member_id, source_key) WHERE source_key IS NOT NULL DO NOTHING
       RETURNING ${TASK_SELECT}`,
      [
        memberId, task.kind, task.title, task.subtitle ?? null, task.forDate,
        task.progressTarget ?? null, task.progressUnit ?? null, sourceKey, JSON.stringify(task.metadata ?? {}),
      ],
    );
    return rows[0] ?? null;
  }

  async findBySourceKey(memberId, sourceKey, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${TASK_SELECT} FROM care_tasks WHERE member_id = $1 AND source_key = $2`,
      [memberId, sourceKey],
    );
    return rows[0] ?? null;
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
            CROSS JOIN LATERAL (
              SELECT e AS entry,
                     CASE WHEN e ->> 'time' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN e ->> 'time' END AS slot_time
                FROM jsonb_array_elements(
                       CASE WHEN jsonb_typeof(cr.details -> 'schedule') = 'array'
                            THEN cr.details -> 'schedule' ELSE '[]'::jsonb END) AS e
            ) s
            CROSS JOIN LATERAL generate_series(
              GREATEST($2::date, (cr.created_at AT TIME ZONE $4::text)::date)::timestamp,
              $3::date::timestamp,
              interval '1 day'
            ) AS d(day)
            WHERE cr.patient_id = $1 AND cr.record_type = 'medication'
              AND cr.status = 'active' AND cr.deleted_at IS NULL
              AND s.slot_time IS NOT NULL
              AND cr.start_at < (($3::date + 1)::timestamp AT TIME ZONE $4::text)
              AND (cr.end_at IS NULL OR cr.end_at >= ($2::date)::timestamp AT TIME ZONE $4::text)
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
  // one transaction. A repeat call finds the dose already done and changes nothing.
  async takeDose(memberId, doseId, takenAt) {
    return withTransaction(this.pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE care_tasks
            SET status = 'done', completed_at = $3, metadata = metadata - 'snoozedUntil', updated_at = now()
          WHERE member_id = $1 AND id = $2 AND kind = 'medication' AND status <> 'done'
          RETURNING ${TASK_SELECT}`,
        [memberId, doseId, takenAt],
      );
      const dose = rows[0] ?? null;
      if (dose?.metadata?.medicationId) {
        await client.query(DECREMENT_SUPPLY_SQL, [dose.metadata.medicationId, memberId]);
      }
      return { dose, transitioned: Boolean(dose) };
    });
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
  async listOverdueDoses(now, { maxAgeMinutes, limit }, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ct.id, ct.member_id AS "memberId", ct.title, ct.subtitle, ct.due_at AS "dueAt", ct.metadata,
              m.timezone, m.full_name AS "fullName", m.care_settings #> '{missedDose}' AS "missedDose"
         FROM care_tasks ct
         JOIN members m ON m.id = ct.member_id
        WHERE ct.kind = 'medication' AND ct.status = 'pending'
          AND ct.due_at <= $1::timestamptz
          AND ct.due_at > $1::timestamptz - make_interval(mins => $2::int)
          AND COALESCE(m.care_settings #>> '{missedDose,enabled}', 'true') <> 'false'
          AND m.status = 'active'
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
              metadata = COALESCE(metadata, '{}'::jsonb) || '{"suppressReason":"dose_resolved"}'::jsonb,
              updated_at = now()
        WHERE member_id = $1 AND source_type = 'care_task' AND source_ref_id = $2
          AND status IN ('pending', 'scheduled', 'deferred')`,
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

  async listMedications(patientId, now, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${MEDICATION_SELECT}
         FROM clinical_records
        WHERE patient_id = $1 AND record_type = 'medication' AND status = 'active'
          AND deleted_at IS NULL AND start_at <= $2::timestamptz
          AND (end_at IS NULL OR end_at > $2::timestamptz)
        ORDER BY start_at, name`,
      [patientId, now],
    );
    return rows;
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

  async mergeMedicationDetails(patientId, medicationId, patch, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE clinical_records
          SET details = details || $3::jsonb, updated_at = now()
        WHERE patient_id = $1 AND id = $2 AND record_type = 'medication' AND deleted_at IS NULL
        RETURNING ${MEDICATION_SELECT}`,
      [patientId, medicationId, JSON.stringify(patch)],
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

  async createAppointment(memberId, appointment, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO care_tasks
         (member_id, kind, title, subtitle, status, priority, for_date, due_at, metadata)
       VALUES ($1, 'appointment', $2, $3, 'upcoming', 'normal', $4::date, $5, $6::jsonb)
       RETURNING ${TASK_SELECT}`,
      [
        memberId, appointment.title, appointment.subtitle ?? null,
        appointment.forDate, appointment.startsAt, JSON.stringify(appointment.metadata ?? {}),
      ],
    );
    return rows[0];
  }

  async listAppointments(memberId, { scope = 'upcoming', limit = 20, now }, client = this.pool) {
    const upcoming = scope === 'upcoming';
    const { rows } = await client.query(
      `SELECT ${TASK_SELECT}
         FROM care_tasks
        WHERE member_id = $1 AND kind = 'appointment'
          AND ${upcoming
    ? `status = 'upcoming' AND (due_at >= $2::timestamptz OR due_at IS NULL)`
    : `(due_at < $2::timestamptz OR status <> 'upcoming')`}
        ORDER BY ${upcoming ? 'due_at ASC NULLS LAST, for_date ASC' : 'due_at DESC NULLS LAST'}
        LIMIT $3`,
      [memberId, now, limit],
    );
    return rows;
  }

  async getAppointment(memberId, appointmentId, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${TASK_SELECT} FROM care_tasks WHERE member_id = $1 AND id = $2 AND kind = 'appointment'`,
      [memberId, appointmentId],
    );
    return rows[0] ?? null;
  }

  async updateAppointment(memberId, appointmentId, patch, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE care_tasks
          SET title      = COALESCE($3, title),
              subtitle   = COALESCE($4, subtitle),
              due_at     = COALESCE($5::timestamptz, due_at),
              for_date   = COALESCE($6::date, for_date),
              metadata   = metadata || $7::jsonb,
              updated_at = now()
        WHERE member_id = $1 AND id = $2 AND kind = 'appointment' AND status = 'upcoming'
        RETURNING ${TASK_SELECT}`,
      [
        memberId, appointmentId, patch.title ?? null, patch.subtitle ?? null,
        patch.startsAt ?? null, patch.forDate ?? null, JSON.stringify(patch.metadata ?? {}),
      ],
    );
    return rows[0] ?? null;
  }

  async cancelAppointment(memberId, appointmentId, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE care_tasks SET status = 'skipped', updated_at = now()
        WHERE member_id = $1 AND id = $2 AND kind = 'appointment' AND status = 'upcoming'
        RETURNING ${TASK_SELECT}`,
      [memberId, appointmentId],
    );
    return rows[0] ?? null;
  }

  async suppressAppointmentReminders(memberId, appointmentId, client = this.pool) {
    await client.query(
      `UPDATE notifications
          SET status = 'suppressed',
              metadata = COALESCE(metadata, '{}'::jsonb) || '{"suppressReason":"appointment_changed"}'::jsonb,
              updated_at = now()
        WHERE member_id = $1 AND source_type = 'appointment' AND source_ref_id = $2
          AND status IN ('pending', 'scheduled', 'deferred')`,
      [memberId, appointmentId],
    );
  }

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
