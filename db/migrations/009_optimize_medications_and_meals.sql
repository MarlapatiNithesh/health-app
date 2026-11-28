-- 009_optimize_medications_and_meals.sql
-- Optimizes medications, medication_logs, and meal_records for elderly accessibility,
-- grouped doses, duplicate dose prevention, and monthly calendar performance.

-- 1. Enhance medication_logs with scheduled_date and duplicate prevention
ALTER TABLE medication_logs
  ADD COLUMN IF NOT EXISTS scheduled_date DATE NOT NULL DEFAULT CURRENT_DATE;

-- Create unique index to prevent duplicate dose logging for the same medication slot on the same day
CREATE UNIQUE INDEX IF NOT EXISTS uq_med_log_slot
  ON medication_logs (user_id, medication_id, scheduled_date, scheduled_time);

-- Index for retrieving today's medication schedule efficiently
CREATE INDEX IF NOT EXISTS idx_med_logs_user_date
  ON medication_logs (user_id, scheduled_date);

-- 2. Enhance medications table with refill tracking & stock query index
ALTER TABLE medications
  ADD COLUMN IF NOT EXISTS last_refill_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS total_refills INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS time_of_day TEXT[] DEFAULT ARRAY['morning']::TEXT[];

CREATE INDEX IF NOT EXISTS idx_medications_user_stock
  ON medications (user_id, stock_count, low_stock_threshold);

-- 3. Enhance meal_records with fast date and month lookup indexes
CREATE INDEX IF NOT EXISTS idx_meal_records_user_date
  ON meal_records (user_id, date DESC);

CREATE INDEX IF NOT EXISTS idx_meal_records_user_month
  ON meal_records (user_id, date);
