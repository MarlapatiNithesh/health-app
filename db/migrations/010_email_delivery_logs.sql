-- 010_email_delivery_logs.sql
-- Tracks outbound transactional & alert emails to prevent duplicate deliveries cleanly.

CREATE TABLE IF NOT EXISTS email_delivery_logs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key     TEXT NOT NULL UNIQUE,
  recipient_email     TEXT NOT NULL,
  template            TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'pending',
  provider_message_id TEXT,
  error_message       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_delivery_logs_recipient
  ON email_delivery_logs (LOWER(recipient_email), created_at DESC);
