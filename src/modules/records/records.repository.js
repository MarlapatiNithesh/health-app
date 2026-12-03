export class RecordsRepository {
  constructor(pool) {
    this.pool = pool;
  }

  // What the phone and the person logged between two dates: movement, heart, sleep, sugar, oxygen, water and food.
  async getActivityBetween(memberId, from, to) {
    const q = (sql, params) => this.pool.query(sql, params).then((r) => r.rows);
    const [steps, avgs, meals, body] = await Promise.all([
      q(`SELECT count(*)::int AS days, COALESCE(sum(total),0)::float8 AS total, COALESCE(avg(total),0)::float8 AS avg, COALESCE(max(total),0)::float8 AS best FROM (
           SELECT local_date, max(prov_total) AS total FROM (
             SELECT local_date, provider, COALESCE(max(value) FILTER (WHERE aggregation = 'daily_total'), sum(value) FILTER (WHERE aggregation <> 'daily_total')) AS prov_total
               FROM timeseries WHERE member_id = $1 AND metric_type = 'steps' AND local_date BETWEEN $2::date AND $3::date GROUP BY local_date, provider
           ) x GROUP BY local_date) d WHERE total > 0`, [memberId, from, to]),
      q(`SELECT metric_type AS metric, count(*)::int AS n, avg(value)::float8 AS avg, min(value)::float8 AS min, max(value)::float8 AS max
           FROM timeseries WHERE member_id = $1 AND metric_type IN ('heart_rate','blood_glucose','spo2','sleep','blood_pressure_systolic','blood_pressure_diastolic') AND local_date BETWEEN $2::date AND $3::date
          GROUP BY metric_type`, [memberId, from, to]),
      q(`SELECT count(DISTINCT for_date)::int AS days, count(*)::int AS meals, COALESCE(sum(calories),0)::float8 AS calories, COALESCE(sum(protein_g),0)::float8 AS protein,
                COALESCE(sum(carbs_g),0)::float8 AS carbs, COALESCE(sum(fat_g),0)::float8 AS fat
           FROM meal_logs WHERE member_id = $1 AND for_date BETWEEN $2::date AND $3::date`, [memberId, from, to]),
      q(`SELECT height_cm::float8 AS "heightCm", weight_kg::float8 AS "weightKg", blood_group AS "bloodGroup", dob::text AS dob FROM members WHERE id = $1`, [memberId]).catch(() => []),
    ]);
    const water = await q(`SELECT count(*)::int AS days, COALESCE(avg(total),0)::float8 AS avg FROM (
        SELECT local_date, sum(value) AS total FROM timeseries WHERE member_id = $1 AND metric_type = 'hydration' AND local_date BETWEEN $2::date AND $3::date GROUP BY local_date) d`, [memberId, from, to]);
    return { steps: steps[0], metrics: Object.fromEntries(avgs.map((r) => [r.metric, r])), meals: meals[0], body: body[0] ?? null, water: water[0] };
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
      `SELECT cr.id, cr.name, cr.status, cr.severity, cr.start_at AS "startAt", cr.details, d.title AS "sourceTitle"
         FROM clinical_records cr
         LEFT JOIN health_documents d ON d.id = cr.document_id AND d.deleted_at IS NULL
        WHERE cr.patient_id = $1 AND cr.record_type = 'condition' AND cr.status = 'active' AND cr.deleted_at IS NULL
        ORDER BY cr.start_at, cr.name`,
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

  // Every document added on a day in [from, to] (YYYY-MM-DD, in the member's time zone).
  // A record is filed on the day it was added; the date printed on the paper is kept as documentDate.
  async listDocumentsBetween(patientId, from, to, timeZone = 'UTC') {
    const { rows } = await this.pool.query(
      `SELECT d.id, d.doc_type AS "docType",
              COALESCE(d.title, d.original_filename) AS title,
              d.document_date::text AS "documentDate",
              (d.uploaded_at AT TIME ZONE $4)::date::text AS "filedDate",
              to_char(d.uploaded_at AT TIME ZONE $4, 'HH24:MI') AS "filedTime",
              d.summary, d.meta, d.extraction_status AS "extractionStatus",
              d.error_code AS "errorCode", d.ocr_engine AS "ocrEngine"
         FROM health_documents d
        WHERE d.patient_id = $1 AND d.deleted_at IS NULL
          AND (d.uploaded_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
        ORDER BY d.uploaded_at DESC, d.id DESC
        LIMIT 200`,
      [patientId, from, to, timeZone],
    );
    return rows;
  }

  // The structured reading of a paper (meta.reading) and what the document is
  async getDocumentReading(patientId, documentId, timeZone = 'UTC') {
    const { rows } = await this.pool.query(
      `SELECT d.id, d.doc_type AS "docType", COALESCE(d.title, d.original_filename) AS title,
              COALESCE(d.document_date, (d.uploaded_at AT TIME ZONE 'UTC')::date)::text AS "documentDate",
              (d.uploaded_at AT TIME ZONE $3)::date::text AS "filedDate",
              d.meta -> 'reading' AS reading,
              d.extraction_status AS "extractionStatus",
              d.summary,
              d.error_code AS "errorCode",
              d.ocr_engine AS "ocrEngine"
         FROM health_documents d
        WHERE d.id = $2 AND d.patient_id = $1 AND d.deleted_at IS NULL`,
      [patientId, documentId, timeZone],
    );
    if (rows[0]) return rows[0];

    const dupRes = await this.pool.query(
      `SELECT p.id, p.doc_type AS "docType", COALESCE(p.title, p.original_filename) AS title,
              COALESCE(p.document_date, (p.uploaded_at AT TIME ZONE 'UTC')::date)::text AS "documentDate",
              (p.uploaded_at AT TIME ZONE $3)::date::text AS "filedDate",
              p.meta -> 'reading' AS reading,
              p.extraction_status AS "extractionStatus",
              p.summary,
              p.error_code AS "errorCode",
              p.ocr_engine AS "ocrEngine",
              true AS "isDuplicate"
         FROM health_documents d
         JOIN health_documents p
           ON p.id::text = (d.diff_summary ->> 'parentDocumentId')
          AND p.patient_id = $1
          AND p.deleted_at IS NULL
        WHERE d.id = $2
          AND d.patient_id = $1
          AND d.change_classification = 'EXACT_DUPLICATE'`,
      [patientId, documentId, timeZone],
    );
    return dupRes.rows[0] ?? null;
  }

  async setDocumentReading(patientId, documentId, reading) {
    const { rowCount } = await this.pool.query(
      `UPDATE health_documents
          SET meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object('reading', $3::jsonb), updated_at = now()
        WHERE id = $2 AND patient_id = $1 AND deleted_at IS NULL`,
      [patientId, documentId, JSON.stringify(reading)],
    );
    return rowCount > 0;
  }

  // Conditions filed on a day in [from, to]: those from a saved paper count on the day the paper was added
  async listConditionsBetween(patientId, from, to, timeZone = 'UTC') {
    const { rows } = await this.pool.query(
      `SELECT cr.id, cr.name, cr.status, cr.severity, cr.start_at AS "startAt", cr.details,
              d.title AS "sourceTitle", d.id AS "sourceId",
              (COALESCE(d.uploaded_at, cr.created_at) AT TIME ZONE $4)::date::text AS "filedDate"
         FROM clinical_records cr
         LEFT JOIN health_documents d ON d.id = cr.document_id AND d.deleted_at IS NULL
        WHERE cr.patient_id = $1 AND cr.record_type = 'condition' AND cr.deleted_at IS NULL
          AND (COALESCE(d.uploaded_at, cr.created_at) AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
        ORDER BY cr.start_at, cr.name`,
      [patientId, from, to, timeZone],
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
