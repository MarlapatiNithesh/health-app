-- 004_chat_and_triage.sql
-- Streamlined AI chat sessions, tool calls, model telemetry, and notifications

CREATE TABLE IF NOT EXISTS chat_sessions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id    UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  intent        TEXT,
  status        TEXT DEFAULT 'in_progress'::text NOT NULL,
  risk_level    TEXT DEFAULT 'low'::text NOT NULL,
  flagged_for_review BOOLEAN DEFAULT false NOT NULL,
  model_version TEXT,
  summary       TEXT,
  symptom_state JSONB DEFAULT '{}'::jsonb NOT NULL,
  started_at    TIMESTAMPTZ DEFAULT now() NOT NULL,
  ended_at      TIMESTAMPTZ,
  created_at    TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at    TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_patient ON chat_sessions USING btree (patient_id, started_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  role       TEXT NOT NULL,
  content    TEXT NOT NULL,
  meta       JSONB DEFAULT '{}'::jsonb NOT NULL,
  latency_ms INT,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_msg_session ON chat_messages USING btree (session_id, created_at);

CREATE TABLE IF NOT EXISTS chat_feedback (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id    UUID NOT NULL,
  patient_id    UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  encounter_id  UUID REFERENCES chat_sessions(id) ON DELETE SET NULL,
  rating        TEXT NOT NULL CHECK (rating IN ('thumbs_up', 'thumbs_down')),
  feedback_text TEXT,
  tags          TEXT[] NOT NULL DEFAULT '{}',
  created_at    TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tool_calls (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  tool_name  TEXT NOT NULL,
  arguments  JSONB DEFAULT '{}'::jsonb NOT NULL,
  result     JSONB,
  status     TEXT DEFAULT 'success'::text NOT NULL,
  latency_ms INT,
  error_msg  TEXT,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tool_calls_session ON tool_calls USING btree (session_id, created_at);

CREATE TABLE IF NOT EXISTS model_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id    UUID NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  model_name    TEXT NOT NULL,
  model_version TEXT,
  prompt_hash   TEXT,
  input_tokens  INT,
  output_tokens INT,
  latency_ms    INT,
  finish_reason TEXT,
  created_at    TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_model_runs_session ON model_runs USING btree (session_id, created_at);

CREATE TABLE IF NOT EXISTS notifications (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id       UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  category        VARCHAR(60) NOT NULL,
  priority        VARCHAR(20) DEFAULT 'normal'::varchar NOT NULL,
  status          VARCHAR(20) DEFAULT 'pending'::varchar NOT NULL,
  title           TEXT NOT NULL,
  body            TEXT NOT NULL,
  image_url       TEXT,
  deep_link       TEXT,
  action_label    TEXT,
  action_url      TEXT,
  source_type     TEXT,
  source_ref_id   TEXT,
  rules_triggered JSONB,
  metadata        JSONB DEFAULT '{}'::jsonb NOT NULL,
  scheduled_at    TIMESTAMPTZ,
  sent_at         TIMESTAMPTZ,
  delivered_at    TIMESTAMPTZ,
  read_at         TIMESTAMPTZ,
  expires_at      TIMESTAMPTZ,
  idempotency_key TEXT,
  created_at      TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at      TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT uq_notifications_idempotency UNIQUE (member_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_notifications_member_created ON notifications USING btree (member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_member_status ON notifications USING btree (member_id, status);
