-- 011_guardian_mode_and_pharmacy.sql
-- Guardian Mode user role, verified guardian links, patient delivery addresses,
-- alert acknowledgements, access audit logs, preferred pharmacies, and multi-item refill orders.

-- 1. Member role + phone_e164 lookup support
ALTER TABLE members
  ADD COLUMN IF NOT EXISTS primary_role TEXT NOT NULL DEFAULT 'patient',
  ADD COLUMN IF NOT EXISTS phone_e164 TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'members_primary_role_check'
  ) THEN
    ALTER TABLE members
      ADD CONSTRAINT members_primary_role_check
      CHECK (primary_role IN ('patient', 'guardian', 'doctor', 'admin'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_members_phone_e164
  ON members (phone_e164)
  WHERE phone_e164 IS NOT NULL;

-- Backfill phone_e164 where an E.164 phone already exists in identity->>'phone'
UPDATE members
   SET phone_e164 = NULLIF(regexp_replace(COALESCE(identity->>'phone', ''), '[^0-9+]', '', 'g'), '')
 WHERE phone_e164 IS NULL
   AND COALESCE(identity->>'phone', '') ~ '^\+?[1-9][0-9]{7,14}$';

-- 2. Verified guardian_links table (email OR phone E.164 + invite/acceptance + scopes)
CREATE TABLE IF NOT EXISTS guardian_links (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id         UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  guardian_member_id UUID REFERENCES members(id) ON DELETE SET NULL,
  care_contact_id    UUID REFERENCES care_contacts(id) ON DELETE SET NULL,
  guardian_name      TEXT NOT NULL,
  relationship       TEXT,
  access_level       TEXT NOT NULL DEFAULT 'clinical'
                       CHECK (access_level IN ('primary', 'clinical', 'standard')),
  invite_email       TEXT,
  invite_phone_e164  TEXT,
  invite_token_hash  TEXT,
  status             TEXT NOT NULL DEFAULT 'active'
                       CHECK (status IN ('invited', 'active', 'paused', 'revoked')),
  alert_channels     TEXT[] NOT NULL DEFAULT ARRAY['email', 'push']::text[],
  accepted_at        TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_guardian_links_patient
  ON guardian_links (patient_id, status);
CREATE INDEX IF NOT EXISTS idx_guardian_links_guardian
  ON guardian_links (guardian_member_id, status)
  WHERE guardian_member_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_guardian_links_email
  ON guardian_links (lower(invite_email))
  WHERE invite_email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_guardian_links_phone
  ON guardian_links (invite_phone_e164)
  WHERE invite_phone_e164 IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_guardian_links_token_hash
  ON guardian_links (invite_token_hash)
  WHERE invite_token_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_guardian_links_care_contact
  ON guardian_links (care_contact_id)
  WHERE care_contact_id IS NOT NULL;

-- Backfill existing active guardians from care_contacts
INSERT INTO guardian_links (
  patient_id, guardian_member_id, care_contact_id, guardian_name, relationship,
  access_level, invite_email, invite_phone_e164, status, alert_channels, accepted_at
)
SELECT
  c.member_id,
  gm.id,
  c.id,
  c.name,
  c.relationship,
  CASE WHEN c.access_level IN ('primary', 'clinical', 'standard') THEN c.access_level ELSE 'clinical' END,
  NULLIF(lower(trim(c.email)), ''),
  NULLIF(regexp_replace(COALESCE(c.phone, ''), '[^0-9+]', '', 'g'), ''),
  'active',
  COALESCE(c.alert_channels, ARRAY['email']::text[]),
  CASE WHEN gm.id IS NOT NULL THEN c.created_at ELSE NULL END
FROM care_contacts c
LEFT JOIN members gm
  ON gm.status = 'active'
 AND gm.id <> c.member_id
 AND (
   (c.email IS NOT NULL AND gm.email IS NOT NULL AND lower(gm.email) = lower(c.email))
   OR (c.phone IS NOT NULL AND gm.phone_e164 IS NOT NULL AND gm.phone_e164 = regexp_replace(c.phone, '[^0-9+]', '', 'g'))
 )
WHERE c.is_guardian = TRUE
ON CONFLICT (care_contact_id) WHERE care_contact_id IS NOT NULL DO NOTHING;

-- 3. Patient Delivery Addresses
CREATE TABLE IF NOT EXISTS member_addresses (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id             UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  label                 TEXT NOT NULL DEFAULT 'Home',
  recipient_name        TEXT NOT NULL,
  recipient_phone       TEXT NOT NULL,
  line1                 TEXT NOT NULL,
  line2                 TEXT,
  landmark              TEXT,
  city                  TEXT NOT NULL,
  state                 TEXT NOT NULL,
  pincode               TEXT NOT NULL,
  lat                   NUMERIC(9,6),
  lng                   NUMERIC(9,6),
  delivery_instructions TEXT,
  is_default            BOOLEAN NOT NULL DEFAULT FALSE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_member_addresses_member
  ON member_addresses (member_id, is_default DESC, created_at DESC);

-- 4. Preferred / Nearby Medical Stores saved per Patient
CREATE TABLE IF NOT EXISTS patient_preferred_pharmacies (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id        UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  store_name        TEXT NOT NULL,
  store_type        TEXT NOT NULL DEFAULT 'local_chemist'
                      CHECK (store_type IN ('local_chemist', 'apollo', 'jan_aushadhi', 'other')),
  phone             TEXT,
  whatsapp_number   TEXT,
  address           TEXT,
  pincode           TEXT,
  lat               NUMERIC(9,6),
  lng               NUMERIC(9,6),
  is_favorite       BOOLEAN NOT NULL DEFAULT TRUE,
  external_place_id TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_preferred_pharmacies_patient
  ON patient_preferred_pharmacies (patient_id, is_favorite DESC, created_at DESC);

-- 5. Multi-sibling Alert Acknowledgements & Lock
CREATE TABLE IF NOT EXISTS guardian_alert_acknowledgements (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id         UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  alert_key          TEXT NOT NULL,
  guardian_member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  guardian_name      TEXT NOT NULL,
  note               TEXT,
  acknowledged_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_guardian_acks_patient_key
  ON guardian_alert_acknowledgements (patient_id, alert_key, acknowledged_at DESC);

-- 6. Immutable Guardian Access Audit Log (DPDP compliance)
CREATE TABLE IF NOT EXISTS guardian_access_logs (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id         UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  guardian_member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  resource_type      TEXT NOT NULL,
  resource_id        TEXT,
  action             TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_guardian_access_logs_patient
  ON guardian_access_logs (patient_id, created_at DESC);

-- 7. Upgrade guardian_refill_requests + add multi-item refill_order_items
ALTER TABLE guardian_refill_requests
  ADD COLUMN IF NOT EXISTS delivery_address_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS pharmacy_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS prescription_document_id UUID REFERENCES health_documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ordered_by_guardian_id UUID REFERENCES members(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS estimated_total_inr NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS tracking_url TEXT,
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS restocked_at TIMESTAMPTZ;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'guardian_refill_requests_ordered_channel_check'
  ) THEN
    ALTER TABLE guardian_refill_requests
      DROP CONSTRAINT guardian_refill_requests_ordered_channel_check;
  END IF;
  ALTER TABLE guardian_refill_requests
    ADD CONSTRAINT guardian_refill_requests_ordered_channel_check
    CHECK (
      ordered_channel IS NULL
      OR ordered_channel IN ('jan_aushadhi', 'online_pharmacy', 'local_chemist', '1mg', 'apollo', 'ondc', 'other')
    );
END $$;

CREATE TABLE IF NOT EXISTS refill_order_items (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  refill_request_id      UUID NOT NULL REFERENCES guardian_refill_requests(id) ON DELETE CASCADE,
  medication_id          UUID,
  medicine_name          TEXT NOT NULL,
  generic_name           TEXT,
  dosage                 TEXT,
  cdsco_schedule         TEXT NOT NULL DEFAULT 'OTC',
  pack_quantity          INT NOT NULL DEFAULT 1 CHECK (pack_quantity >= 1),
  units_per_pack         INT NOT NULL DEFAULT 10 CHECK (units_per_pack >= 1),
  jan_aushadhi_mrp_inr   NUMERIC(10,2),
  brand_mrp_inr          NUMERIC(10,2),
  use_generic_substitute BOOLEAN NOT NULL DEFAULT FALSE,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_refill_order_items_req
  ON refill_order_items (refill_request_id);
