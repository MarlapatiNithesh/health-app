-- 005_care_and_wellness.sql
-- Care tasks, care contacts, record shares, alarms, and emergency events

CREATE TABLE IF NOT EXISTS care_tasks (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id        UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL,
  title            TEXT NOT NULL,
  subtitle         TEXT,
  status           TEXT DEFAULT 'pending'::text NOT NULL,
  priority         TEXT DEFAULT 'normal'::text NOT NULL,
  for_date         DATE DEFAULT CURRENT_DATE NOT NULL,
  due_at           TIMESTAMPTZ,
  progress_current NUMERIC,
  progress_target  NUMERIC,
  progress_unit    TEXT,
  action_label     TEXT,
  source_key       TEXT,
  metadata         JSONB DEFAULT '{}'::jsonb NOT NULL,
  completed_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at       TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_care_tasks_member_date ON care_tasks USING btree (member_id, for_date, priority);
CREATE INDEX IF NOT EXISTS idx_care_tasks_kind_status_due ON care_tasks USING btree (kind, status, due_at) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS uq_care_tasks_member_source ON care_tasks USING btree (member_id, source_key) WHERE (source_key IS NOT NULL);

CREATE TABLE IF NOT EXISTS care_contacts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id         UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  role              TEXT NOT NULL,
  specialty         TEXT,
  email             TEXT,
  email_verified    BOOLEAN DEFAULT false NOT NULL,
  email_verified_at TIMESTAMPTZ,
  phone             TEXT,
  relationship      TEXT,
  is_guardian       BOOLEAN DEFAULT false NOT NULL,
  access_level      TEXT DEFAULT 'view'::text NOT NULL,
  alert_channels    TEXT[] DEFAULT '{"email"}' NOT NULL,
  created_at        TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at        TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_care_contacts_member ON care_contacts USING btree (member_id);
CREATE INDEX IF NOT EXISTS idx_care_contacts_guardian ON care_contacts USING btree (member_id) WHERE (is_guardian = true);

CREATE TABLE IF NOT EXISTS record_shares (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id       UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  contact_id      UUID REFERENCES care_contacts(id) ON DELETE SET NULL,
  recipient_name  TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  token_hash      TEXT NOT NULL,
  includes        TEXT[] NOT NULL,
  snapshot        JSONB DEFAULT '{}'::jsonb NOT NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  viewed_at       TIMESTAMPTZ,
  revoked_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_record_shares_member ON record_shares USING btree (member_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_record_shares_token_hash ON record_shares USING btree (token_hash);

CREATE TABLE IF NOT EXISTS alarm_settings (
  member_id            UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  smart_chimes         BOOLEAN DEFAULT true NOT NULL,
  medication_tones     JSONB DEFAULT '{}'::jsonb NOT NULL,
  meal_windows         JSONB DEFAULT '{}'::jsonb NOT NULL,
  hydration            JSONB DEFAULT '{}'::jsonb NOT NULL,
  glucose_alarm        JSONB DEFAULT '{}'::jsonb NOT NULL,
  guardian_triggers    JSONB DEFAULT '{}'::jsonb NOT NULL,
  sleep_schedule       JSONB DEFAULT '{}'::jsonb NOT NULL,
  pre_reminder_minutes INT DEFAULT 15 NOT NULL,
  created_at           TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at           TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS guardian_alert_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id   UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  trigger_key TEXT NOT NULL,
  detail      TEXT,
  recipients  JSONB DEFAULT '[]'::jsonb NOT NULL,
  sent_at     TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_guardian_alert_log_member ON guardian_alert_log USING btree (member_id, sent_at DESC);

CREATE TABLE IF NOT EXISTS emergency_events (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id  UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  symptom    TEXT,
  location   JSONB,
  vitals     JSONB DEFAULT '{}'::jsonb NOT NULL,
  notified   JSONB,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_emergency_events_member ON emergency_events USING btree (member_id, created_at DESC);
