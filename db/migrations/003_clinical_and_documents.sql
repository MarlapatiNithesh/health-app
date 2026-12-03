-- 003_clinical_and_documents.sql
-- Clinical patient profile, document vault, provenance, health events, and clinical records

CREATE TABLE IF NOT EXISTS patients (
  id                    UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  abha_id               TEXT,
  mrn                   TEXT,
  sex_at_birth          TEXT,
  ethnicity_code        TEXT,
  preferred_language    TEXT DEFAULT 'en-IN'::text NOT NULL,
  notification_channels JSONB DEFAULT '["push"]'::jsonb NOT NULL,
  units_system          TEXT DEFAULT 'metric'::text NOT NULL,
  privacy_level         TEXT DEFAULT 'standard'::text NOT NULL,
  emergency_contact     JSONB DEFAULT '{}'::jsonb NOT NULL,
  preferences           JSONB DEFAULT '{}'::jsonb NOT NULL,
  lifestyle             JSONB DEFAULT '{}'::jsonb NOT NULL,
  goals                 JSONB DEFAULT '[]'::jsonb NOT NULL,
  created_at            TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at            TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_patients_abha ON patients USING btree (abha_id) WHERE (abha_id IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_patients_mrn  ON patients USING btree (mrn) WHERE (mrn IS NOT NULL);

CREATE TABLE IF NOT EXISTS provenance (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type      TEXT NOT NULL,
  source_date      TIMESTAMPTZ DEFAULT now() NOT NULL,
  document_id      UUID,
  page_number      INT,
  extraction_model TEXT,
  model_version    TEXT,
  confidence       NUMERIC(4,3),
  created_at       TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS health_documents (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id            UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  doc_type              TEXT NOT NULL,
  original_filename     TEXT NOT NULL,
  storage_key           TEXT NOT NULL,
  mime_type             TEXT NOT NULL,
  size_bytes            BIGINT NOT NULL,
  sha256                TEXT NOT NULL,
  document_family_id    UUID DEFAULT gen_random_uuid(),
  version_number        INT DEFAULT 1 NOT NULL,
  visual_hash           TEXT,
  content_text_hash     TEXT,
  content_fingerprint   TEXT,
  revision_of           UUID,
  change_classification TEXT DEFAULT 'ORIGINAL'::text,
  diff_summary          JSONB DEFAULT '{}'::jsonb NOT NULL,
  title                 TEXT,
  summary               TEXT,
  extraction_status     TEXT DEFAULT 'pending'::text NOT NULL,
  ocr_engine            TEXT,
  ner_model             TEXT,
  error_code            TEXT,
  processed_at          TIMESTAMPTZ,
  provenance_id         UUID REFERENCES provenance(id) ON DELETE SET NULL,
  document_date         DATE,
  meta                  JSONB DEFAULT '{}'::jsonb NOT NULL,
  uploaded_at           TIMESTAMPTZ DEFAULT now() NOT NULL,
  deleted_at            TIMESTAMPTZ,
  created_at            TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at            TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT uq_document_hash UNIQUE (patient_id, sha256)
);

CREATE INDEX IF NOT EXISTS idx_documents_patient ON health_documents USING btree (patient_id, created_at DESC) WHERE (deleted_at IS NULL);

CREATE TABLE IF NOT EXISTS health_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id      UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  session_id      UUID,
  event_type      TEXT NOT NULL,
  event_time      TIMESTAMPTZ DEFAULT now() NOT NULL,
  summary         TEXT NOT NULL,
  structured_data JSONB DEFAULT '{}'::jsonb NOT NULL,
  provenance_id   UUID REFERENCES provenance(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_health_events_patient ON health_events USING btree (patient_id, event_time DESC);

CREATE TABLE IF NOT EXISTS clinical_records (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id          UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  record_type         TEXT NOT NULL,
  name                TEXT NOT NULL,
  code_system         TEXT,
  code                TEXT,
  status              TEXT DEFAULT 'active'::text NOT NULL,
  severity            TEXT,
  value_num           DOUBLE PRECISION,
  value_text          TEXT,
  unit                TEXT,
  ref_low             DOUBLE PRECISION,
  ref_high            DOUBLE PRECISION,
  interpretation      TEXT,
  dose                TEXT,
  frequency           TEXT,
  route               TEXT,
  units_per_pack      INT,
  prescribed_quantity INT,
  remaining_units     NUMERIC,
  unit_label          TEXT,
  duration_days       INT,
  course_type         TEXT CHECK (course_type IS NULL OR course_type IN ('fixed', 'ongoing', 'unconfirmed')),
  start_at            TIMESTAMPTZ NOT NULL,
  end_at              TIMESTAMPTZ,
  details             JSONB DEFAULT '{}'::jsonb NOT NULL,
  source              TEXT NOT NULL,
  document_id         UUID REFERENCES health_documents(id) ON DELETE SET NULL,
  provenance_id       UUID REFERENCES provenance(id) ON DELETE SET NULL,
  confidence          NUMERIC(4,3),
  verification_status TEXT DEFAULT 'unverified'::text NOT NULL,
  verified_at         TIMESTAMPTZ,
  deleted_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at          TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cr_patient_type ON clinical_records USING btree (patient_id, record_type, start_at DESC) WHERE (deleted_at IS NULL);

CREATE TABLE IF NOT EXISTS extracted_fields (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id      UUID NOT NULL REFERENCES health_documents(id) ON DELETE CASCADE,
  patient_id       UUID REFERENCES patients(id) ON DELETE CASCADE,
  provenance_id    UUID REFERENCES provenance(id) ON DELETE SET NULL,
  field_name       TEXT NOT NULL,
  raw_value        TEXT,
  normalized_value TEXT,
  rxnorm_code      TEXT,
  loinc_code       TEXT,
  icd_code         TEXT,
  confidence       NUMERIC(4,3),
  page_number      INT,
  section          TEXT,
  status           TEXT DEFAULT 'extracted'::text NOT NULL,
  confirmed_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at       TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_extracted_fields_doc ON extracted_fields USING btree (document_id);

CREATE OR REPLACE VIEW v_timeline AS
  SELECT patient_id, created_at AS event_time, 'document' AS event_type,
         title AS summary, id AS ref_id
    FROM health_documents
   WHERE deleted_at IS NULL
  UNION ALL
  SELECT patient_id, start_at AS event_time, record_type AS event_type,
         name AS summary, id AS ref_id
    FROM clinical_records
   WHERE deleted_at IS NULL
  UNION ALL
  -- Events that do not already appear as a clinical record (chat summaries, proactive check-ins).
  SELECT patient_id, event_time, event_type, summary, id AS ref_id
    FROM health_events
   WHERE event_type NOT IN ('diagnosis', 'medication_start', 'allergy', 'lab_result', 'prescription');
