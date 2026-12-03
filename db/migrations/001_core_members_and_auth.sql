-- 001_core_members_and_auth.sql
-- Members, login sessions, consents and body-measurement history.

-- ── members ────────────────────────────────────────────────────────────────
-- One row per person. Everything the other tables hang off.
CREATE TABLE IF NOT EXISTS members (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Account & sign-in
  email                     TEXT NOT NULL,
  password_hash             TEXT,                                  -- NULL for social-only accounts
  primary_role              TEXT DEFAULT 'patient' NOT NULL CHECK (primary_role IN ('patient', 'guardian', 'doctor', 'admin')),
  phone_e164                TEXT,
  email_verified            BOOLEAN DEFAULT false NOT NULL,
  verification_token        TEXT,                                  -- hash of the email-verification token
  reset_password_token      TEXT,                                  -- hash of the 6-digit password-reset code
  reset_password_expires_at TIMESTAMPTZ,
  reset_password_attempts   INT DEFAULT 0 NOT NULL,                -- wrong-code guesses against the live reset code
  oauth_accounts            JSONB DEFAULT '{}'::jsonb NOT NULL,    -- { google: {...}, facebook: {...} }
  status                    TEXT DEFAULT 'active' NOT NULL,
  last_login_at             TIMESTAMPTZ,
  session_version           INT DEFAULT 0 NOT NULL,                -- bump to sign the member out everywhere

  -- Profile
  full_name                 TEXT,
  avatar_url                TEXT,
  dob                       DATE,
  gender                    TEXT,
  blood_group               TEXT,
  height_cm                 NUMERIC(5,2),
  weight_kg                 NUMERIC(5,2),
  timezone                  TEXT DEFAULT 'Asia/Kolkata' NOT NULL,
  identity                  JSONB DEFAULT '{}'::jsonb NOT NULL,    -- sign-up extras: phone, goal, signup method

  -- Consent & compliance
  terms_accepted_at         TIMESTAMPTZ,
  health_consent_at         TIMESTAMPTZ,
  health_consent_version    TEXT,
  deletion_at               TIMESTAMPTZ,

  -- Wellness score (0-100). The tier is derived from it, never stored.
  wellness_score            NUMERIC(5,2) DEFAULT 0,
  wellness_updated_at       TIMESTAMPTZ,

  -- Preferences and integrations
  health_baseline           JSONB DEFAULT '{}'::jsonb NOT NULL,
  care_settings             JSONB DEFAULT '{}'::jsonb NOT NULL,
  notification_preferences  JSONB DEFAULT '{}'::jsonb NOT NULL,
  device_tokens             JSONB DEFAULT '[]'::jsonb NOT NULL,    -- push-notification tokens
  ow_user_id                TEXT,                                  -- Open Wearables user id

  created_at                TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at                TIMESTAMPTZ DEFAULT now() NOT NULL,

  CONSTRAINT members_status_check CHECK (status IN ('active', 'pending_verification', 'suspended', 'deleted'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_members_email ON members (lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS uq_members_ow_user_id ON members (ow_user_id) WHERE ow_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_members_phone_e164 ON members (phone_e164) WHERE phone_e164 IS NOT NULL;

-- ── member_consents ────────────────────────────────────────────────────────
-- Per-scope consent (data_access, ai_processing, document_upload, wearable_sync).
CREATE TABLE IF NOT EXISTS member_consents (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id  UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  scope      TEXT NOT NULL,
  granted    BOOLEAN NOT NULL,
  granted_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT uq_member_consent_scope UNIQUE (member_id, scope)
);

-- ── member_biometric_history ───────────────────────────────────────────────
-- Height/weight changes over time (powers the weight-progress view).
CREATE TABLE IF NOT EXISTS member_biometric_history (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id      UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  height_cm      NUMERIC(5,2),
  weight_kg      NUMERIC(5,2),
  weight_trend   TEXT,
  changed_fields TEXT[],
  change_source  TEXT,
  recorded_at    TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_biometric_member ON member_biometric_history (member_id, recorded_at DESC);
