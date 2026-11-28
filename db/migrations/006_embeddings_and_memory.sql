-- 006_embeddings_and_memory.sql
-- Streamlined vector embeddings and clinical memory stores

CREATE TABLE IF NOT EXISTS clinical_embeddings (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id         UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  document_id        UUID REFERENCES health_documents(id) ON DELETE SET NULL,
  clinical_record_id UUID REFERENCES clinical_records(id) ON DELETE SET NULL,
  health_event_id    UUID,
  page_number        INT,
  section            TEXT,
  content_text       TEXT NOT NULL,
  embedding          FLOAT8[],
  created_at         TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_clinical_emb_patient ON clinical_embeddings USING btree (patient_id);

CREATE TABLE IF NOT EXISTS guideline_embeddings (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name  TEXT NOT NULL DEFAULT 'clinical_guideline',
  title        TEXT,
  section      TEXT,
  content_text TEXT NOT NULL,
  embedding    FLOAT8[],
  created_at   TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS patient_memory (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id  UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  memory_type TEXT NOT NULL,
  key_phrase  TEXT NOT NULL,
  content     TEXT NOT NULL,
  confidence  DOUBLE PRECISION DEFAULT 1.0,
  created_at  TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_patient_memory_pid ON patient_memory USING btree (patient_id);
