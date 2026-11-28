-- 007_metric_reference.sql
-- Medical history entries, meal logs, and nutrition profiles

CREATE TABLE IF NOT EXISTS history_entries (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id     UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  title         TEXT NOT NULL,
  detail        TEXT,
  relation      TEXT,
  occurred_on   DATE,
  occurred_year INT,
  created_at    TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_history_entries_member ON history_entries USING btree (member_id, kind);

CREATE TABLE IF NOT EXISTS meal_logs (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id      UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  meal_type      TEXT NOT NULL,
  title          TEXT NOT NULL,
  logged_at      TIMESTAMPTZ DEFAULT now() NOT NULL,
  for_date       DATE DEFAULT CURRENT_DATE NOT NULL,
  source         TEXT DEFAULT 'manual'::text NOT NULL,
  calories       NUMERIC,
  protein_g      NUMERIC,
  carbs_g        NUMERIC,
  fat_g          NUMERIC,
  fiber_g        NUMERIC,
  sugar_g        NUMERIC,
  sodium_mg      NUMERIC,
  glycemic_index TEXT,
  items          JSONB DEFAULT '[]'::jsonb NOT NULL,
  notes          TEXT,
  photo_url      TEXT,
  created_at     TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_meal_logs_member_date ON meal_logs USING btree (member_id, for_date DESC);

CREATE TABLE IF NOT EXISTS nutrition_profiles (
  member_id            UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  bp_target            TEXT,
  glucose_benchmark    TEXT,
  dietary_frameworks   TEXT[] DEFAULT '{}',
  allergies            TEXT[] DEFAULT '{}',
  calorie_target       INT,
  water_target_glasses INT DEFAULT 8,
  daily_calorie_target INT DEFAULT 2000,
  daily_water_ml_target INT DEFAULT 2500,
  macro_targets        JSONB DEFAULT '{}'::jsonb NOT NULL,
  macro_split          JSONB DEFAULT '{"carb": 50, "protein": 25, "fat": 25}'::jsonb NOT NULL,
  dietary_preferences  TEXT[] DEFAULT '{}',
  onboarding_step      INT DEFAULT 2,
  baseline_saved_at    TIMESTAMPTZ,
  completed_at         TIMESTAMPTZ,
  created_at           TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at           TIMESTAMPTZ DEFAULT now() NOT NULL
);
