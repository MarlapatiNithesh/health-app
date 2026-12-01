-- 010_systematic_notifications.sql
-- Adds sleep_schedule and pre_reminder_minutes to alarm_settings,
-- plus fast index on care_tasks(kind, status, due_at) for meal/dose scheduling & 60m escalation.

ALTER TABLE alarm_settings
  ADD COLUMN IF NOT EXISTS sleep_schedule JSONB DEFAULT '{}'::jsonb NOT NULL,
  ADD COLUMN IF NOT EXISTS pre_reminder_minutes INT DEFAULT 15 NOT NULL;

CREATE INDEX IF NOT EXISTS idx_care_tasks_kind_status_due
  ON care_tasks (kind, status, due_at)
  WHERE status = 'pending';
