-- 001_core_members_and_auth.sql
-- Core member authentication, profile, and security (No 2FA, no auth_tokens table, sessions & identity in JSONB)

CREATE TABLE IF NOT EXISTS members (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email                     TEXT UNIQUE NOT NULL,
  password_hash             TEXT,
  email_verified            BOOLEAN DEFAULT false NOT NULL,
  email_verified_at         TIMESTAMPTZ,
  verification_token        TEXT,
  reset_password_token      TEXT,
  reset_password_expires_at TIMESTAMPTZ,
  oauth_accounts            JSONB DEFAULT '{}'::jsonb NOT NULL,
  identity                  JSONB DEFAULT '{}'::jsonb NOT NULL,
  status                    TEXT DEFAULT 'active'::text NOT NULL,
  full_name                 TEXT,
  avatar_url                TEXT,
  dob                       DATE,
  gender                    TEXT,
  blood_group               TEXT,
  height_cm                 NUMERIC(5,2),
  weight_kg                 NUMERIC(5,2),
  wellness_score            NUMERIC(5,2) DEFAULT 0,
  wellness_updated_at       TIMESTAMPTZ,
  insurance_tier            TEXT DEFAULT 'bronze'::text NOT NULL,
  ow_user_id                TEXT,
  health_baseline           JSONB DEFAULT '{}'::jsonb NOT NULL,
  care_settings             JSONB DEFAULT '{}'::jsonb NOT NULL,
  device_tokens             JSONB DEFAULT '[]'::jsonb NOT NULL,
  notification_preferences  JSONB DEFAULT '{}'::jsonb NOT NULL,
  health_consent_at         TIMESTAMPTZ,
  health_consent_version    TEXT,
  timezone                  TEXT DEFAULT 'Asia/Kolkata'::text NOT NULL,
  terms_accepted_at         TIMESTAMPTZ,
  last_login_at             TIMESTAMPTZ,
  deletion_reason           TEXT,
  deletion_at               TIMESTAMPTZ,
  created_at                TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at                TIMESTAMPTZ DEFAULT now() NOT NULL,

  CONSTRAINT members_status_check CHECK (status = ANY (ARRAY['active'::text, 'pending_verification'::text, 'suspended'::text, 'deleted'::text]))
);

CREATE INDEX IF NOT EXISTS idx_members_status ON members USING btree (status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_members_email ON members USING btree (lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS uq_members_ow_user_id ON members (ow_user_id) WHERE ow_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS auth_sessions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id  UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ,
  user_agent TEXT,
  ip         TEXT,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_member ON auth_sessions USING btree (member_id);

CREATE TABLE IF NOT EXISTS member_consents (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id                 UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  scope                     TEXT NOT NULL,
  granted                   BOOLEAN NOT NULL,
  granted_at                TIMESTAMPTZ,
  revoked_at                TIMESTAMPTZ,
  created_at                TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at                TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT uq_member_consent_scope UNIQUE (member_id, scope)
);

CREATE INDEX IF NOT EXISTS idx_member_consents_member ON member_consents USING btree (member_id);

CREATE TABLE IF NOT EXISTS member_biometric_history (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id      UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  metric         TEXT,
  value          NUMERIC,
  unit           TEXT,
  height_cm      NUMERIC(5,2),
  weight_kg      NUMERIC(5,2),
  weight_trend   TEXT,
  changed_fields TEXT[],
  change_source  TEXT,
  recorded_at    TIMESTAMPTZ DEFAULT now() NOT NULL,
  source         TEXT DEFAULT 'manual'::text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_biometric_member ON member_biometric_history USING btree (member_id, recorded_at DESC);
