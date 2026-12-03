export const TASK_SELECT = `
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

/** Generic daily to-do items (care_tasks): the list shown on the Today screen. */
export class TaskRepository {
  constructor(pool) {
    this.pool = pool;
  }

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

  /* ── Scheduled meal tasks ──────────────────────────────────────── */

  async ensureMealTasks(memberId, forDate, timeZone, mealWindows, client = this.pool) {
    const entries = Object.entries(mealWindows || {}).filter(([, w]) => w?.start && w?.end);
    if (entries.length === 0) return;
    const tz = timeZone || 'UTC';
    const names = [];
    const subtitles = [];
    const starts = [];
    const ends = [];
    const sourceKeys = [];
    const metas = [];
    for (const [mealType, win] of entries) {
      names.push(`${mealType[0].toUpperCase()}${mealType.slice(1)}`);
      subtitles.push(win.note || `Scheduled ${win.start} – ${win.end}`);
      starts.push(win.start);
      ends.push(win.end);
      sourceKeys.push(`meal:${mealType}:${forDate}`);
      metas.push(JSON.stringify({
        taskKind: 'meal',
        mealType,
        start: win.start,
        end: win.end,
        reminderMinutesBefore: win.reminderMinutesBefore ?? 15,
      }));
    }

    // Only create pending meal slots whose window has NOT already ended before the member's
    // signup or latest login on `forDate` (so logging in at lunch never schedules breakfast).
    await client.query(
      `WITH member_since AS (
         SELECT GREATEST(
                  CASE WHEN (created_at AT TIME ZONE $6::text)::date = $4::date THEN created_at ELSE '-infinity'::timestamptz END,
                  CASE WHEN last_login_at IS NOT NULL AND (last_login_at AT TIME ZONE $6::text)::date = $4::date THEN last_login_at ELSE '-infinity'::timestamptz END
                ) AS since
           FROM members
          WHERE id = $1
       ),
       slots AS (
         SELECT t.title, t.subtitle, t.start_str, t.end_str, t.source_key, t.metadata,
                ($4::date + t.start_str::time) AT TIME ZONE $6::text AS slot_start,
                ($4::date + t.end_str::time) AT TIME ZONE $6::text AS slot_end,
                COALESCE(ms.since, '-infinity'::timestamptz) AS since
           FROM unnest($2::text[], $3::text[], $5::text[], $7::text[], $8::text[], $9::jsonb[])
                AS t(title, subtitle, start_str, end_str, source_key, metadata)
           LEFT JOIN member_since ms ON TRUE
       )
       INSERT INTO care_tasks
         (member_id, kind, title, subtitle, status, priority, for_date, due_at, action_label, source_key, metadata)
       SELECT $1, 'meal', s.title, s.subtitle, 'pending', 'normal', $4::date,
              GREATEST(s.slot_start, s.since), 'Mark Meal Done', s.source_key, s.metadata
         FROM slots s
        WHERE s.slot_end > s.since
       ON CONFLICT (member_id, source_key) WHERE source_key IS NOT NULL DO NOTHING`,
      [memberId, names, subtitles, forDate, starts, tz, ends, sourceKeys, metas],
    );

    // Auto-complete any pending meal tasks today whose mealType was already logged in meal_logs
    const { rows: doneRows } = await client.query(
      `UPDATE care_tasks ct
          SET status = 'done',
              completed_at = COALESCE(ct.completed_at, now()),
              metadata = ct.metadata - 'snoozedUntil',
              updated_at = now()
        WHERE ct.member_id = $1
          AND ct.kind = 'meal'
          AND ct.for_date = $2::date
          AND ct.status = 'pending'
          AND EXISTS (
            SELECT 1 FROM meal_logs ml
             WHERE ml.member_id = ct.member_id
               AND ml.for_date = ct.for_date
               AND lower(ml.meal_type) = lower(ct.metadata ->> 'mealType')
          )
        RETURNING ct.id`,
      [memberId, forDate],
    );
    for (const row of doneRows) {
      await this.suppressTaskReminders(memberId, row.id, client);
    }
  }

  async listPendingMealsForDate(memberId, forDate, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${TASK_SELECT} FROM care_tasks
        WHERE member_id = $1 AND kind = 'meal' AND for_date = $2::date AND status = 'pending'
        ORDER BY due_at ASC`,
      [memberId, forDate],
    );
    return rows;
  }

  async listOverdueMealTasks(now, { maxAgeMinutes = 360, limit = 500 } = {}, client = this.pool) {
    const { rows } = await client.query(
      `WITH m_active AS (
         SELECT id,
                COALESCE(NULLIF(timezone, ''), 'Asia/Kolkata') AS tz,
                full_name,
                GREATEST(
                  CASE WHEN (created_at AT TIME ZONE COALESCE(NULLIF(timezone, ''), 'Asia/Kolkata'))::date = timezone(COALESCE(NULLIF(timezone, ''), 'Asia/Kolkata'), $1::timestamptz)::date
                       THEN created_at ELSE '-infinity'::timestamptz END,
                  CASE WHEN last_login_at IS NOT NULL AND (last_login_at AT TIME ZONE COALESCE(NULLIF(timezone, ''), 'Asia/Kolkata'))::date = timezone(COALESCE(NULLIF(timezone, ''), 'Asia/Kolkata'), $1::timestamptz)::date
                       THEN last_login_at ELSE '-infinity'::timestamptz END
                ) AS active_since
           FROM members
          WHERE status = 'active'
       )
       SELECT ct.id, ct.member_id AS "memberId", ct.title, ct.subtitle, ct.for_date::text AS "forDate",
              GREATEST(ct.due_at, m.active_since) AS "dueAt", ct.metadata,
              m.tz AS timezone, m.full_name AS "fullName",
              a.guardian_triggers AS "guardianTriggers",
              EXISTS (
                SELECT 1 FROM meal_logs ml
                 WHERE ml.member_id = ct.member_id
                   AND ml.for_date = ct.for_date
                   AND lower(ml.meal_type) = lower(ct.metadata ->> 'mealType')
              ) AS "alreadyLogged"
         FROM care_tasks ct
         JOIN m_active m ON m.id = ct.member_id
         LEFT JOIN alarm_settings a ON a.member_id = ct.member_id
        WHERE ct.kind = 'meal' AND ct.status = 'pending'
          AND ct.for_date = timezone(m.tz, $1::timestamptz)::date
          AND GREATEST(ct.due_at, m.active_since) <= $1::timestamptz
          AND GREATEST(ct.due_at, m.active_since) > $1::timestamptz - make_interval(mins => $2::int)
          AND ((ct.for_date + COALESCE(NULLIF(ct.metadata ->> 'end', '')::time, (ct.due_at AT TIME ZONE m.tz)::time + interval '60 minutes')) AT TIME ZONE m.tz) > m.active_since
        ORDER BY GREATEST(ct.due_at, m.active_since) ASC
        LIMIT $3`,
      [now, maxAgeMinutes, limit],
    );
    return rows;
  }

  async completeMealTask(memberId, taskId, completedAt = new Date(), client = this.pool) {
    const { rows } = await client.query(
      `UPDATE care_tasks
          SET status = 'done',
              completed_at = COALESCE(completed_at, $3::timestamptz),
              metadata = metadata - 'snoozedUntil',
              updated_at = now()
        WHERE member_id = $1 AND id = $2 AND kind = 'meal'
        RETURNING ${TASK_SELECT}`,
      [memberId, taskId, completedAt],
    );
    if (rows[0]) await this.suppressTaskReminders(memberId, taskId, client);
    return rows[0] ?? null;
  }

  async snoozeMealTask(memberId, taskId, until, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE care_tasks
          SET metadata = metadata || jsonb_build_object('snoozedUntil', $3::timestamptz),
              updated_at = now()
        WHERE member_id = $1 AND id = $2 AND kind = 'meal' AND status = 'pending'
        RETURNING ${TASK_SELECT}`,
      [memberId, taskId, until],
    );
    if (rows[0]) await this.suppressTaskReminders(memberId, taskId, client);
    return rows[0] ?? null;
  }

  async skipMealTask(memberId, taskId, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE care_tasks
          SET status = 'skipped', completed_at = NULL, metadata = metadata - 'snoozedUntil', updated_at = now()
        WHERE member_id = $1 AND id = $2 AND kind = 'meal' AND status = 'pending'
        RETURNING ${TASK_SELECT}`,
      [memberId, taskId],
    );
    if (rows[0]) await this.suppressTaskReminders(memberId, taskId, client);
    return rows[0] ?? null;
  }

  async markMealCompletedForDate(memberId, forDate, mealType, completedAt = new Date(), client = this.pool) {
    if (!mealType) return null;
    const { rows } = await client.query(
      `UPDATE care_tasks
          SET status = 'done',
              completed_at = COALESCE(completed_at, $4::timestamptz),
              metadata = metadata - 'snoozedUntil',
              updated_at = now()
        WHERE member_id = $1 AND kind = 'meal' AND for_date = $2::date
          AND lower(metadata ->> 'mealType') = lower($3)
          AND status = 'pending'
        RETURNING ${TASK_SELECT}`,
      [memberId, forDate, mealType, completedAt],
    );
    for (const row of rows) {
      await this.suppressTaskReminders(memberId, row.id, client);
    }
    return rows[0] ?? null;
  }

  async suppressTaskReminders(memberId, taskId, client = this.pool) {
    await client.query(
      `UPDATE notifications
          SET status = 'suppressed',
              metadata = COALESCE(metadata, '{}'::jsonb) || '{"suppressReason":"task_resolved"}'::jsonb,
              updated_at = now()
        WHERE member_id = $1 AND source_type = 'care_task' AND source_ref_id = $2
          AND status NOT IN ('dismissed', 'suppressed')`,
      [memberId, taskId],
    );
  }
}
