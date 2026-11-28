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
}
