-- 002_wearables_and_timeseries.sql
-- Wearable connections, timeseries biometrics, workouts, sleep, and health scores

CREATE TABLE IF NOT EXISTS wearable_links (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id        UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  provider         TEXT NOT NULL,
  connection_type  TEXT DEFAULT 'oauth'::text NOT NULL,
  status           TEXT DEFAULT 'disconnected'::text NOT NULL,
  model            TEXT,
  battery_pct      SMALLINT,
  metrics_provided TEXT[] DEFAULT '{}',
  metadata         JSONB DEFAULT '{}'::jsonb NOT NULL,
  sync_cursor      TEXT,
  connected_at     TIMESTAMPTZ,
  disconnected_at  TIMESTAMPTZ,
  last_sync_at     TIMESTAMPTZ,
  last_data_at     TIMESTAMPTZ,
  error_detail     TEXT,
  created_at       TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at       TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT uq_wearable UNIQUE (member_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_wearable_member ON wearable_links USING btree (member_id);
CREATE INDEX IF NOT EXISTS idx_wearable_status ON wearable_links USING btree (member_id, status);

CREATE TABLE IF NOT EXISTS sync_logs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id       UUID REFERENCES members(id) ON DELETE CASCADE,
  provider        TEXT NOT NULL,
  data_type       TEXT NOT NULL,
  source          TEXT,
  event_type      TEXT,
  idempotency_key TEXT,
  batch_id        UUID,
  records_read    INT DEFAULT 0 NOT NULL,
  records_saved   INT DEFAULT 0 NOT NULL,
  status          TEXT DEFAULT 'pending'::text NOT NULL,
  error_message   TEXT,
  duration_ms     INT,
  response        JSONB,
  raw_payload     JSONB,
  retry_count     INT DEFAULT 0 NOT NULL,
  next_retry_at   TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at      TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT uq_sync_logs_member_idempotency UNIQUE (member_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_sync_logs_member ON sync_logs USING btree (member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_logs_status ON sync_logs USING btree (status, next_retry_at);

CREATE TABLE IF NOT EXISTS timeseries (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id    UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  provider     TEXT NOT NULL,
  device_key   TEXT DEFAULT ''::text NOT NULL,
  source_record_id TEXT,
  metric_type  TEXT NOT NULL,
  aggregation  TEXT DEFAULT 'instant'::text NOT NULL,
  recorded_at  TIMESTAMPTZ NOT NULL,
  ended_at     TIMESTAMPTZ,
  local_date   DATE,
  value        DOUBLE PRECISION NOT NULL,
  unit         TEXT NOT NULL,
  quality_flag TEXT DEFAULT 'good'::text NOT NULL,
  metadata     JSONB DEFAULT '{}'::jsonb NOT NULL,
  created_at   TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT uq_timeseries UNIQUE (member_id, provider, device_key, metric_type, aggregation, recorded_at)
);

CREATE INDEX IF NOT EXISTS idx_timeseries_member_metric_time ON timeseries USING btree (member_id, metric_type, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_timeseries_member_date ON timeseries USING btree (member_id, local_date);

CREATE TABLE IF NOT EXISTS workouts (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id          UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  provider           TEXT NOT NULL,
  source_record_id   TEXT NOT NULL,
  activity_type      TEXT NOT NULL,
  label              TEXT,
  started_at         TIMESTAMPTZ NOT NULL,
  ended_at           TIMESTAMPTZ,
  duration_secs      INTEGER,
  moving_time_secs   INTEGER,
  distance_m         NUMERIC(10,2),
  steps_count        INTEGER,
  energy_burned_kcal NUMERIC(8,2),
  heart_rate_avg     INTEGER,
  heart_rate_max     INTEGER,
  heart_rate_min     INTEGER,
  average_speed      NUMERIC(8,3),
  max_speed          NUMERIC(8,3),
  average_cadence    NUMERIC(8,2),
  average_watts      NUMERIC(8,2),
  max_watts          NUMERIC(8,2),
  total_elevation_gain NUMERIC(8,2),
  intensity          TEXT,
  created_at         TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at         TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT uq_workouts_source UNIQUE (member_id, provider, source_record_id)
);

CREATE INDEX IF NOT EXISTS idx_workouts_member_time ON workouts USING btree (member_id, started_at DESC);

CREATE TABLE IF NOT EXISTS sleep_sessions (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id                UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  provider                 TEXT NOT NULL,
  source_record_id         TEXT NOT NULL,
  started_at               TIMESTAMPTZ NOT NULL,
  ended_at                 TIMESTAMPTZ NOT NULL,
  sleep_total_duration_mins INTEGER,
  sleep_time_in_bed_minutes INTEGER,
  sleep_rem_minutes        INTEGER,
  sleep_deep_minutes       INTEGER,
  sleep_light_minutes      INTEGER,
  sleep_awake_minutes      INTEGER,
  sleep_efficiency_score   NUMERIC(5,2),
  is_nap                   BOOLEAN DEFAULT false NOT NULL,
  sleep_stages             JSONB DEFAULT '[]'::jsonb NOT NULL,
  created_at               TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at               TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT uq_sleep_source UNIQUE (member_id, provider, source_record_id)
);

CREATE INDEX IF NOT EXISTS idx_sleep_member_time ON sleep_sessions USING btree (member_id, started_at DESC);

CREATE TABLE IF NOT EXISTS health_scores (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id        UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  provider         TEXT NOT NULL,
  source_record_id TEXT,
  score_type       TEXT NOT NULL,
  score            NUMERIC(5,2),
  qualifier        TEXT,
  components       JSONB DEFAULT '{}'::jsonb NOT NULL,
  trend            TEXT,
  calculated_at    TIMESTAMPTZ NOT NULL,
  created_at       TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at       TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT uq_health_scores UNIQUE (member_id, provider, score_type, calculated_at)
);

CREATE INDEX IF NOT EXISTS idx_health_scores_member_type ON health_scores USING btree (member_id, score_type, calculated_at DESC);

CREATE TABLE IF NOT EXISTS womens_health (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id                   UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  provider                    TEXT NOT NULL DEFAULT 'manual',
  source_record_id            TEXT NOT NULL DEFAULT '',
  current_phase               TEXT,
  current_phase_type          TEXT,
  cycle_length                INT,
  day_in_cycle                INT,
  period_length               INT,
  days_until_next_phase       INT,
  length_of_current_phase     INT,
  predicted_cycle_length      INT,
  is_predicted_cycle          BOOLEAN DEFAULT false,
  has_specified_cycle_length  BOOLEAN DEFAULT false,
  has_specified_period_length BOOLEAN DEFAULT false,
  fertile_window_start        TIMESTAMPTZ,
  length_of_fertile_window    INT,
  last_updated_at             TIMESTAMPTZ,
  pregnancy_snapshot          JSONB DEFAULT '{}'::jsonb NOT NULL,
  metadata                    JSONB DEFAULT '{}'::jsonb NOT NULL,
  symptoms                    JSONB DEFAULT '[]'::jsonb NOT NULL,
  flow                        TEXT,
  recorded_at                 TIMESTAMPTZ DEFAULT now() NOT NULL,
  created_at                  TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at                  TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT uq_womens_health UNIQUE (member_id, provider, source_record_id)
);

CREATE INDEX IF NOT EXISTS idx_womens_health_member ON womens_health USING btree (member_id, recorded_at DESC);
