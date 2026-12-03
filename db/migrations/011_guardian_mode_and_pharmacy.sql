-- 011_guardian_mode_and_pharmacy.sql
-- Verified guardian links, patient delivery addresses, preferred pharmacies,
-- multi-sibling alert acknowledgements, access audit logs, and refill order items.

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
  email_verified     BOOLEAN NOT NULL DEFAULT FALSE,
  email_verified_at  TIMESTAMPTZ,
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
