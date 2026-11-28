-- 008_api_domain_models.sql
-- Unified Domain Tables for Complete CRUD APIs across Mobile App & Health Connect

-- 1. User Profiles, Care Team & Safety
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  avatar_url TEXT,
  age INT DEFAULT 34,
  gender TEXT DEFAULT 'Not Specified',
  blood_type TEXT DEFAULT 'O+',
  primary_goal TEXT DEFAULT 'metabolic',
  medical_id TEXT,
  allergies TEXT[] DEFAULT ARRAY[]::TEXT[],
  chronic_conditions TEXT[] DEFAULT ARRAY[]::TEXT[],
  primary_physician_name TEXT DEFAULT 'Dr. Evelyn Reed',
  primary_physician_specialty TEXT DEFAULT 'Endocrinology & Internal Medicine',
  next_consult_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS caregivers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  relation TEXT NOT NULL,
  phone TEXT NOT NULL,
  sos_enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS connected_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  device_name TEXT NOT NULL,
  device_type TEXT NOT NULL DEFAULT 'HEALTH_CONNECT',
  is_connected BOOLEAN NOT NULL DEFAULT true,
  battery_level INT,
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Medications & Care Plan
CREATE TABLE IF NOT EXISTS medications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  dosage TEXT NOT NULL,
  instructions TEXT DEFAULT 'Take with food and full glass of water',
  frequency TEXT NOT NULL DEFAULT 'Once daily',
  scheduled_times TEXT[] NOT NULL DEFAULT ARRAY['08:00']::TEXT[],
  stock_count INT NOT NULL DEFAULT 30,
  low_stock_threshold INT NOT NULL DEFAULT 5,
  refill_pharmacy TEXT DEFAULT 'CVS Health #4829',
  category TEXT DEFAULT 'prescription',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS medication_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  medication_id UUID NOT NULL REFERENCES medications(id) ON DELETE CASCADE,
  scheduled_time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING, TAKEN, SNOOZED, MISSED
  taken_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Chrono-Meals & Daily Targets
CREATE TABLE IF NOT EXISTS daily_targets (
  user_id UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  calorie_target INT NOT NULL DEFAULT 2000,
  water_glasses_target INT NOT NULL DEFAULT 8,
  steps_target INT NOT NULL DEFAULT 10000,
  sleep_hours_target NUMERIC(3, 1) NOT NULL DEFAULT 8.0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS meal_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  date DATE NOT NULL DEFAULT CURRENT_DATE,
  meal_type TEXT NOT NULL, -- BREAKFAST, LUNCH, DINNER, SNACK
  title TEXT NOT NULL,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  calories INT NOT NULL DEFAULT 0,
  carbs_grams NUMERIC(6, 1) DEFAULT 0,
  protein_grams NUMERIC(6, 1) DEFAULT 0,
  fat_grams NUMERIC(6, 1) DEFAULT 0,
  glycemic_notes TEXT,
  photo_url TEXT,
  status TEXT NOT NULL DEFAULT 'LOGGED', -- PLANNED, LOGGED
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Vitals, Telemetry & Health Connect
CREATE TABLE IF NOT EXISTS vital_readings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  type TEXT NOT NULL, -- BLOOD_PRESSURE, BLOOD_GLUCOSE, HEART_RATE, SPO2, WEIGHT, STEPS, SLEEP, WATER, EXERCISE
  value_primary NUMERIC(10, 2) NOT NULL,
  value_secondary NUMERIC(10, 2), -- Diastolic for BP
  unit TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'MANUAL', -- HEALTH_CONNECT, MANUAL, BLE_DEVICE
  context_tag TEXT, -- fasting, postprandial, resting, workout
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vital_readings_user_time ON vital_readings(user_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_vital_readings_type ON vital_readings(user_id, type, recorded_at DESC);

-- 5. Clinical Records Vault
CREATE TABLE IF NOT EXISTS medical_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'LAB_REPORT', -- LAB_REPORT, BLOOD_PANEL, PRESCRIPTION, DOCTOR_NOTE
  lab_or_clinic_name TEXT DEFAULT 'Quest Diagnostics / Labcorp',
  recorded_date DATE NOT NULL DEFAULT CURRENT_DATE,
  file_url TEXT,
  extracted_biomarkers JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'VERIFIED',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Dr. MediBot AI Clinical Triage
CREATE TABLE IF NOT EXISTS dr_chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  role TEXT NOT NULL, -- USER, ASSISTANT
  content TEXT NOT NULL,
  action_protocol JSONB, -- Action cards like Rule-of-15, medication reminders, telemetry prompts
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dr_chat_messages_user_time ON dr_chat_messages(user_id, created_at ASC);
