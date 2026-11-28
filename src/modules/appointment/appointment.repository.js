import { TASK_SELECT } from '../dashboard/task.repository.js';

/** Doctor visits (stored as care_tasks of kind appointment) and their reminders. */
export class AppointmentRepository {
  constructor(pool) {
    this.pool = pool;
  }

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
}
