export class RecordsRepository {
  constructor(pool) {
    this.pool = pool;
  }

  // A report is the set of lab results sharing one source document, or, for
  // manually entered labs with no document, one collection day (UTC).
  // Each result carries its previous value for the same test in one LATERAL pass.
  async getLabReportRows(patientId, documentId = null) {
    const { rows } = await this.pool.query(
      `WITH target AS (
         SELECT (start_at AT TIME ZONE 'UTC')::date AS day, document_id
           FROM clinical_records
          WHERE patient_id = $1 AND record_type = 'lab_result' AND deleted_at IS NULL
            AND ($2::uuid IS NULL OR document_id = $2::uuid)
            AND lower(name) NOT IN ('pulse rate', 'pulse', 'heart rate', 'spo2', 'oxygen saturation', 'temperature', 'body temp', 'body temperature', 'weight', 'body weight', 'height', 'blood pressure', 'bp')
          ORDER BY start_at DESC, created_at DESC
          LIMIT 1
       )
       SELECT cr.id, cr.name, cr.code, cr.value_num, cr.value_text, cr.unit,
              cr.ref_low, cr.ref_high, cr.interpretation, cr.start_at, cr.document_id,
              cr.verification_status, cr.details,
              prev.value_num AS prev_value, prev.start_at AS prev_at
         FROM target t
         JOIN clinical_records cr
           ON cr.patient_id = $1 AND cr.record_type = 'lab_result' AND cr.deleted_at IS NULL
          AND cr.document_id IS NOT DISTINCT FROM t.document_id
          AND (t.document_id IS NOT NULL OR (cr.start_at AT TIME ZONE 'UTC')::date = t.day)
          AND lower(cr.name) NOT IN ('pulse rate', 'pulse', 'heart rate', 'spo2', 'oxygen saturation', 'temperature', 'body temp', 'body temperature', 'weight', 'body weight', 'height', 'blood pressure', 'bp')
         LEFT JOIN LATERAL (
           SELECT p.value_num, p.start_at
             FROM clinical_records p
            WHERE p.patient_id = cr.patient_id AND p.record_type = 'lab_result'
              AND p.deleted_at IS NULL AND lower(p.name) = lower(cr.name)
              AND p.start_at < cr.start_at
            ORDER BY p.start_at DESC
            LIMIT 1
         ) prev ON TRUE
        ORDER BY CASE WHEN cr.details->>'position' ~ '^[0-9]+$' THEN (cr.details->>'position')::int END NULLS LAST,
                 cr.created_at, cr.name`,
      [patientId, documentId],
    );
    return rows;
  }

  async listActiveConditions(patientId) {
    const { rows } = await this.pool.query(
      `SELECT id, name, status, severity, start_at AS "startAt", details
         FROM clinical_records
        WHERE patient_id = $1 AND record_type = 'condition' AND status = 'active' AND deleted_at IS NULL
        ORDER BY start_at, name`,
      [patientId],
    );
    return rows;
  }

  // Prefix full-text search over records and documents in one round trip.
  // Both branches are served by GIN indexes on to_tsvector('simple', ...).
  async search(patientId, tsQuery, limit) {
    const { rows } = await this.pool.query(
      `(SELECT cr.record_type AS type, cr.id, cr.name AS title, cr.value_num AS "valueNum", cr.value_text AS "valueText",
              cr.unit, cr.dose, cr.frequency, cr.status,
              to_char(cr.start_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at
         FROM clinical_records cr
        WHERE cr.patient_id = $1 AND cr.deleted_at IS NULL
          AND cr.record_type IN ('lab_result', 'condition', 'medication', 'allergy')
          AND to_tsvector('simple', cr.name) @@ to_tsquery('simple', $2)
        ORDER BY cr.start_at DESC
        LIMIT $3)
       UNION ALL
       (SELECT 'document', d.id, COALESCE(d.title, d.original_filename), NULL, NULL, NULL, NULL, NULL, d.doc_type,
               COALESCE(d.document_date, (d.uploaded_at AT TIME ZONE 'UTC')::date)::text
          FROM health_documents d
         WHERE d.patient_id = $1 AND d.deleted_at IS NULL
           AND to_tsvector('simple', COALESCE(d.title, '') || ' ' || d.original_filename) @@ to_tsquery('simple', $2)
         ORDER BY COALESCE(d.document_date, (d.uploaded_at AT TIME ZONE 'UTC')::date) DESC
         LIMIT $3)`,
      [patientId, tsQuery, limit],
    );
    return rows;
  }

  async listLabTestNames(patientId) {
    const { rows } = await this.pool.query(
      `SELECT DISTINCT ON (lower(name)) name, details ->> 'shortName' AS "shortName"
         FROM clinical_records
        WHERE patient_id = $1 AND record_type = 'lab_result' AND deleted_at IS NULL
        ORDER BY lower(name), start_at DESC`,
      [patientId],
    );
    return rows;
  }

  async getLabHistory(patientId, testName, limit) {
    const { rows } = await this.pool.query(
      `SELECT id, name, value_num, value_text, unit, ref_low, ref_high, start_at, document_id, details
         FROM clinical_records
        WHERE patient_id = $1 AND record_type = 'lab_result' AND deleted_at IS NULL AND lower(name) = lower($2)
        ORDER BY start_at DESC
        LIMIT $3`,
      [patientId, testName, limit],
    );
    return rows;
  }

  async listActiveAllergies(patientId) {
    const { rows } = await this.pool.query(
      `SELECT id, name, severity
         FROM clinical_records
        WHERE patient_id = $1 AND record_type = 'allergy' AND status = 'active' AND deleted_at IS NULL
        ORDER BY name`,
      [patientId],
    );
    return rows;
  }

  async listTimeline(patientId, { type = null, limit = 20, cursor = null } = {}) {
    const { rows } = await this.pool.query(
      `SELECT d.id, d.doc_type AS "docType",
              COALESCE(d.title, d.original_filename) AS title,
              COALESCE(d.document_date, (d.uploaded_at AT TIME ZONE 'UTC')::date)::text AS "documentDate",
              d.meta, d.extraction_status AS "extractionStatus"
         FROM health_documents d
        WHERE d.patient_id = $1 AND d.deleted_at IS NULL
          AND ($2::text IS NULL OR d.doc_type = $2)
          AND ($3::date IS NULL
               OR (COALESCE(d.document_date, (d.uploaded_at AT TIME ZONE 'UTC')::date), d.id) < ($3::date, $4::uuid))
        ORDER BY COALESCE(d.document_date, (d.uploaded_at AT TIME ZONE 'UTC')::date) DESC, d.id DESC
        LIMIT $5`,
      [patientId, type, cursor?.date ?? null, cursor?.id ?? null, limit + 1],
    );
    return rows;
  }

  async getLatestDocument(patientId, docType) {
    const { rows } = await this.pool.query(
      `SELECT d.id, d.doc_type AS "docType",
              COALESCE(d.title, d.original_filename) AS title,
              COALESCE(d.document_date, (d.uploaded_at AT TIME ZONE 'UTC')::date)::text AS "documentDate",
              d.meta
         FROM health_documents d
        WHERE d.patient_id = $1 AND d.doc_type = $2 AND d.deleted_at IS NULL
        ORDER BY COALESCE(d.document_date, (d.uploaded_at AT TIME ZONE 'UTC')::date) DESC, d.id DESC
        LIMIT 1`,
      [patientId, docType],
    );
    return rows[0] ?? null;
  }

  // One round trip answers "which handoff options have data behind them".
  async getAvailability(patientId, sinceDate) {
    const { rows } = await this.pool.query(
      `SELECT
         EXISTS (SELECT 1 FROM clinical_records WHERE patient_id = $1 AND record_type = 'lab_result' AND deleted_at IS NULL) AS "hasLabs",
         EXISTS (SELECT 1 FROM clinical_records WHERE patient_id = $1 AND record_type = 'medication' AND status = 'active' AND deleted_at IS NULL) AS "hasMedications",
         EXISTS (SELECT 1 FROM clinical_records WHERE patient_id = $1 AND record_type = 'condition' AND status = 'active' AND deleted_at IS NULL) AS "hasConditions",
         EXISTS (SELECT 1 FROM health_documents WHERE patient_id = $1 AND doc_type = 'discharge_summary' AND deleted_at IS NULL) AS "hasDischarge",
         (EXISTS (SELECT 1 FROM timeseries WHERE member_id = $1 AND local_date >= $2::date)
          OR EXISTS (SELECT 1 FROM care_tasks WHERE member_id = $1 AND kind = 'medication' AND for_date >= $2::date)) AS "hasVitals"`,
      [patientId, sinceDate],
    );
    return rows[0];
  }

  async listLabResultsForExport(memberId) {
    const { rows } = await this.pool.query(
      `SELECT id, name, code, value_num, value_text, unit, start_at FROM clinical_records
        WHERE patient_id = $1 AND record_type = 'lab_result' AND deleted_at IS NULL ORDER BY start_at DESC LIMIT 500`, [memberId]);
    return rows;
  }
}
