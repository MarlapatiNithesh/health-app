import { withTransaction } from '../../database/pool.js';

const ALARM_SELECT = `
  smart_chimes AS "smartChimes", medication_tones AS "medicationTones", meal_windows AS "mealWindows",
  hydration, glucose_alarm AS "glucoseAlarm", guardian_triggers AS "guardianTriggers",
  sleep_schedule AS "sleepSchedule", pre_reminder_minutes AS "preReminderMinutes"
`;


/** Alarm and reminder preferences (one row per member). */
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
    if (sections.sleepSchedule !== undefined) add('sleep_schedule', JSON.stringify(sections.sleepSchedule), '::jsonb');
    if (sections.preReminderMinutes !== undefined) add('pre_reminder_minutes', sections.preReminderMinutes);
    await client.query(
      `INSERT INTO alarm_settings (${columns.join(', ')}) VALUES (${casts.join(', ')})
       ON CONFLICT (member_id) DO UPDATE SET ${updates.length ? `${updates.join(', ')}, ` : ''}updated_at = now()`,
      values,
    );
    return this.getAlarmSettings(memberId, client);
  }

}
