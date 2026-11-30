-- ── 009_GUARDIAN_REFILL_ORDERS.SQL ──────────────────────────────────────────
-- Enables patients to dispatch medicine status and urgency to their guardians,
-- and empowers guardians to order medicines directly via Jan Aushadhi, 1mg, Apollo,
-- or local neighborhood chemists.

CREATE TABLE IF NOT EXISTS guardian_refill_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  urgency TEXT NOT NULL CHECK (urgency IN ('routine', 'moderate', 'critical')),
  medicines JSONB NOT NULL DEFAULT '[]'::jsonb,
  patient_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'viewed', 'ordered', 'delivered', 'cancelled')),
  ordered_by_name TEXT,
  ordered_channel TEXT CHECK (ordered_channel IS NULL OR ordered_channel IN ('jan_aushadhi', 'online_pharmacy', 'local_chemist', 'other')),
  delivery_eta TEXT,
  notes TEXT,
  ordered_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_guardian_refill_patient ON guardian_refill_requests (patient_id);
CREATE INDEX IF NOT EXISTS idx_guardian_refill_token ON guardian_refill_requests (token);
CREATE INDEX IF NOT EXISTS idx_guardian_refill_status ON guardian_refill_requests (status);
