const EVENT_SELECT = `
  id, kind, symptom, location, vitals, notified, created_at AS "createdAt"
`;

export class EmergencyRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async createEvent(memberId, { kind, symptom, location, vitals }, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO emergency_events (member_id, kind, symptom, location, vitals)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
       RETURNING ${EVENT_SELECT}`,
      [memberId, kind, symptom ?? null, location ? JSON.stringify(location) : null, JSON.stringify(vitals ?? {})],
    );
    return rows[0];
  }

  async setNotified(eventId, notified, client = this.pool) {
    const { rows } = await client.query(
      `UPDATE emergency_events SET notified = $2::jsonb WHERE id = $1 RETURNING ${EVENT_SELECT}`,
      [eventId, JSON.stringify(notified)],
    );
    return rows[0] ?? null;
  }

  async listEvents(memberId, limit, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${EVENT_SELECT} FROM emergency_events
        WHERE member_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [memberId, limit],
    );
    return rows;
  }
}
