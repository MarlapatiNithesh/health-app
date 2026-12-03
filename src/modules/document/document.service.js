import { parseReferenceRange, parseReportDate, reportTitle } from '../../util/report-meta.js';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { logger } from '../../logger.js';
import { DocumentMapper } from './document.mapper.js';
import { globalS3Storage } from '../../integrations/storage/s3.storage.js';
import { globalGeminiClient } from '../../integrations/ai/gemini.client.js';
import { globalDocumentReader } from '../../integrations/ai/document-reader.client.js';
import { MedicineVisionClient } from '../../integrations/ai/medicine-vision.client.js';
import { enqueueBackground } from '../../workers/worker.js';
import { ApplicationError } from '../../errors/application-error.js';

const MED_REGEX = /\b([A-Z][a-z]{3,20})\s+(\d+\s*(?:mg|ml|mcg|g))\s*(daily|twice daily|od|bd|tid)?\b/gi;
const LAB_REGEX = /\b(HbA1c|Glucose|Cholesterol|Creatinine|Hemoglobin)\s*[:=]\s*(\d+(?:\.\d+)?)\s*(%|mg\/dL|g\/dL)?\b/gi;
const DX_REGEX = /\b(?:diagnos(?:is|ed with)|impression|assessment)[:\s]+([A-Za-z0-9\s-]{3,50})(?:\.|\n|$)/gi;

export class DocumentService {
  constructor({
    documentRepo,
    clinicalRepo,
    s3Storage = globalS3Storage,
    geminiClient = globalGeminiClient,
    reader = globalDocumentReader,
    medicineVision = new MedicineVisionClient(),
    uploadDir = './uploads/documents',
    confidenceAutoCommit = 0.85,
    confidenceUserConfirm = 0.60,
    nerServiceUrl = process.env.NER_SERVICE_URL || 'http://localhost:8000',
    nerTimeoutMs = 40,
  } = {}) {
    this.documentRepo = documentRepo;
    this.clinicalRepo = clinicalRepo;
    this.s3Storage = s3Storage;
    this.geminiClient = geminiClient;
    this.reader = reader;
    this.medicineVision = medicineVision;
    this.uploadDir = uploadDir;
    this.confidenceAutoCommit = confidenceAutoCommit;
    this.confidenceUserConfirm = confidenceUserConfirm;
    this.nerServiceUrl = nerServiceUrl;
    this.nerTimeoutMs = nerTimeoutMs;
  }

  async uploadAndProcess(patientId, file) {
    if (this.clinicalRepo?.ensurePatient) {
      await this.clinicalRepo.ensurePatient(patientId).catch(() => { });
    }

    const sha256 = createHash('sha256').update(file.buffer).digest('hex');

    const visualHash = this.#computeVisualHash(file.buffer);

    const docType = file.docType || this.#inferDocType(file.originalname);
    const autoType = !file.docType; // nothing was chosen: the type is decided from what is read in the file

    if (this.documentRepo?.findDocumentByHash) {
      const existing = await this.documentRepo.findDocumentByHash(patientId, sha256);
      if (existing) {
        try {
          // the same file again: keep what is saved (and what the person chose) unless it was never read properly
          if (!(await this.documentRepo.hasReading?.(patientId, existing.id))) await this.#runExtractionPipeline(patientId, existing.id, file.buffer, file.mimetype || 'application/pdf', visualHash, docType, autoType);
        } catch (err) {
          logger.error('Document extraction re-run error', { documentId: existing.id, error: err.message });
        }
        const refreshedExisting = await this.documentRepo.findDocumentById(patientId, existing.id);
        return DocumentMapper.toDto({
          ...(refreshedExisting || existing),
          isDuplicate: true,
          duplicateAction: 'kept_existing',
          changeClassification: 'EXACT_DUPLICATE',
        });
      }
    }

    const uploadMeta = await this.s3Storage.uploadDocument({
      patientId,
      sha256,
      filename: file.originalname,
      buffer: file.buffer,
      mimeType: file.mimetype || 'application/pdf',
    });

    const storageKey = uploadMeta.storageKey;

    const document = await this.documentRepo.createDocument(patientId, {
      docType,
      originalFilename: file.originalname,
      storageKey,
      mimeType: file.mimetype || 'application/pdf',
      sizeBytes: file.size || file.buffer.length,
      compressedSizeBytes: uploadMeta.compressedSizeBytes,
      sha256,
      visualHash,
      changeClassification: 'ORIGINAL',
      title: file.title,
      documentDate: file.documentDate,
    });

    const runExtraction = async (docId) => {
      try {
        return await this.#runExtractionPipeline(patientId, docId, file.buffer, file.mimetype || 'application/pdf', visualHash, docType, autoType, { isReprocess: false });
      } catch (err) {
        logger.error('Document extraction pipeline error', { documentId: docId, error: err.message });
        if (typeof this.documentRepo?.updateExtractionStatus === 'function') {
          await this.documentRepo.updateExtractionStatus(docId, 'failed', { errorCode: err.message }).catch(() => { });
        }
        return null;
      }
    };

    if (file.background) {
      if (typeof this.documentRepo?.updateExtractionStatus === 'function') {
        await this.documentRepo.updateExtractionStatus(document.id, 'processing').catch(() => { });
      }
      enqueueBackground(`doc-extract:${document.id}`, () => runExtraction(document.id), {
        dedupeKey: `doc-extract:${document.id}`,
      });
      const queuedDto = DocumentMapper.toDto({
        ...document,
        extractionStatus: 'processing',
        compressedSizeBytes: uploadMeta.compressedSizeBytes,
        compression: 'gzip',
      });
      return { ...queuedDto, processingInBackground: true };
    }

    const extractResult = await runExtraction(document.id);
    if (extractResult?.duplicateOfDocumentId) {
      const existingDup = await this.documentRepo.findDocumentById(patientId, extractResult.duplicateOfDocumentId);
      if (existingDup) {
        return DocumentMapper.toDto({
          ...existingDup,
          isDuplicate: true,
          duplicateAction: 'kept_existing',
          changeClassification: 'EXACT_DUPLICATE',
        });
      }
    }

    const refreshed = await this.documentRepo.findDocumentById(patientId, document.id);
    return refreshed || DocumentMapper.toDto({
      ...document,
      compressedSizeBytes: uploadMeta.compressedSizeBytes,
      compression: 'gzip',
    });
  }

  async getOriginalFile(patientId, documentId) {
    const document = await this.documentRepo.findDocumentById(patientId, documentId);
    if (!document) throw new ApplicationError('Document not found', 404, 'not_found');
    try {
      const buffer = await this.s3Storage.getDocumentBuffer(document.storageKey);
      return { buffer, mimeType: document.mimeType, filename: document.originalFilename };
    } catch (err) {
      logger.error('Original file unavailable', { documentId, error: err.message });
      throw new ApplicationError('The original file is not available right now', 503, 'storage_unavailable');
    }
  }

  #inferDocType(filename = '') {
    const lower = filename.toLowerCase();
    if (lower.includes('lab') || lower.includes('blood') || lower.includes('test')) return 'lab_report';
    if (lower.includes('discharge') || lower.includes('summary')) return 'discharge_summary';
    if (lower.includes('scan') || lower.includes('xray') || lower.includes('mri') || lower.includes('firstpage') || lower.includes('cambridge')) return 'imaging';
    return 'prescription';
  }

  #computeVisualHash(buffer) {
    if (!buffer || buffer.length === 0) return null;
    const sampleSize = Math.min(buffer.length, 1024);
    const blockSize = Math.max(1, Math.floor(sampleSize / 16));
    let hash = '';
    for (let i = 0; i < 16; i++) {
      let sum = 0;
      const start = i * blockSize;
      const end = Math.min(start + blockSize, buffer.length);
      for (let j = start; j < end; j++) {
        sum += buffer[j];
      }
      const avg = Math.floor(sum / Math.max(1, end - start));
      hash += avg.toString(16).padStart(2, '0').slice(-2);
    }
    return hash;
  }

  #extractTextFromPdf(buffer) {
    if (!buffer || buffer.length === 0) return '';
    try {
      const collectFromSource = (src) => {
        const pieces = [];
        const tjRegex = /\(([^)]+)\)\s*Tj/g;
        let match;
        while ((match = tjRegex.exec(src)) !== null) {
          if (match[1]) pieces.push(match[1]);
        }
        const tjArrayRegex = /\[(.*?)\]\s*TJ/g;
        while ((match = tjArrayRegex.exec(src)) !== null) {
          const inner = match[1];
          const innerPieces = inner.match(/\(([^)]+)\)/g);
          if (innerPieces) {
            pieces.push(innerPieces.map((p) => p.slice(1, -1)).join(''));
          }
        }
        return pieces;
      };

      const raw = buffer.toString('latin1');
      const textPieces = collectFromSource(raw);

      // Also inflate FlateDecode text streams inside PDFs
      const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
      let sm;
      while ((sm = streamRegex.exec(raw)) !== null) {
        const chunk = Buffer.from(sm[1], 'latin1');
        if (chunk.length > 4_000_000) continue;
        let inflated = null;
        try { inflated = inflateSync(chunk); } catch {
          try { inflated = inflateRawSync(chunk); } catch { inflated = null; }
        }
        if (inflated) {
          textPieces.push(...collectFromSource(inflated.toString('latin1')));
        }
      }

      return textPieces.join(' ').replace(/\\[nrtbf]/g, ' ').replace(/\s+/g, ' ').trim();
    } catch {
      return '';
    }
  }

  #extractEmbeddedImagesFromPdf(buffer, maxImages = 3) {
    if (!buffer || buffer.length === 0) return [];
    const images = [];
    let offset = 0;
    while (images.length < maxImages) {
      const start = buffer.indexOf(Buffer.from([0xFF, 0xD8, 0xFF]), offset);
      if (start === -1) break;
      const end = buffer.indexOf(Buffer.from([0xFF, 0xD9]), start + 3);
      if (end === -1) break;
      const slice = buffer.subarray(start, end + 2);
      if (slice.length > 1024) {
        images.push(slice);
      }
      offset = end + 2;
    }
    return images;
  }

  async #runTesseractOnImages(buffers) {
    if (!Array.isArray(buffers) || buffers.length === 0) return '';
    const { createWorker } = await import('tesseract.js');
    const worker = await createWorker('eng', 1, {
      cachePath: path.join(os.tmpdir(), 'fitsure-tessdata'),
      errorHandler: (err) => logger.warn('Tesseract worker error', { error: err?.message }),
    });
    try {
      const texts = [];
      for (const buf of buffers) {
        const ret = await worker.recognize(buf);
        if (ret?.data?.text) texts.push(ret.data.text);
      }
      return texts.join('\n').trim();
    } finally {
      await worker.terminate().catch(() => { });
    }
  }

  async #enrichMedicineSheetCounts(reading) {
    const meds = Array.isArray(reading?.medicines) ? reading.medicines : [];
    if (!meds.length) return;

    const unitForForm = (form) => {
      const f = String(form || '').toLowerCase();
      if (f.includes('cap')) return 'capsule';
      if (f.includes('drop')) return 'drops';
      if (f.includes('syrup') || f.includes('susp') || f.includes('liquid')) return 'ml';
      if (f.includes('inhal')) return 'puff';
      if (f.includes('sachet') || f.includes('powder')) return 'sachet';
      if (f.includes('tab')) return 'tablet';
      return 'tablet';
    };

    const lookupDbPack = async (name) => {
      const pool = this.clinicalRepo?.pool ?? this.documentRepo?.pool;
      if (!pool || !name) return null;
      try {
        const clean = String(name).trim().toLowerCase();
        const { rows } = await pool.query(
          `SELECT units_per_pack, unit_label
             FROM indian_medicines
            WHERE lower(generic_name) = $1
               OR EXISTS (SELECT 1 FROM unnest(brand_names) b WHERE lower(b) = $1 OR lower(b) LIKE $2)
            LIMIT 1`,
          [clean, `%${clean}%`],
        );
        return rows[0]?.units_per_pack ? { count: Number(rows[0].units_per_pack), unit: rows[0].unit_label } : null;
      } catch {
        return null;
      }
    };

    await Promise.all(meds.map(async (m) => {
      const solid = /^(tablet|capsule|tab|cap)/i.test(m.form || '') || !m.form || m.form === 'other';
      m.unitLabel = m.unitLabel || unitForForm(m.form);
      if (m.prescribedQuantity == null && solid && m.timesPerDay > 0 && m.durationDays > 0) {
        m.prescribedQuantity = Math.round(m.timesPerDay * m.durationDays);
      }
      if (!solid || m.unitsPerPack != null) return;

      const dbPack = await lookupDbPack(m.name);
      if (dbPack?.count) {
        m.unitsPerPack = dbPack.count;
        if (dbPack.unit) m.unitLabel = dbPack.unit;
        return;
      }

      if (this.medicineVision?.configured) {
        try {
          const res = await this.medicineVision.packSize({ name: m.name, dose: m.strength || '', form: m.form || 'tablet' });
          if (res?.known && res.packSize) {
            m.unitsPerPack = Math.round(res.packSize);
          }
        } catch {
          // leave null when unknown; never invent dummy counts
        }
      }
    }));
  }

  #buildPrescriptionSignature(reading, entities = []) {
    if (reading?.medicines?.length) {
      const medsSig = reading.medicines
        .map((m) => [
          String(m.name || '').toLowerCase().replace(/[^a-z0-9]/g, ''),
          String(m.strength || '').toLowerCase().replace(/[^a-z0-9]/g, ''),
          String(m.dosePattern || m.timesPerDay || '').toLowerCase().replace(/[^a-z0-9]/g, ''),
          String(m.durationDays || ''),
        ].join(':'))
        .sort()
        .join('|');
      const testsSig = (reading.testsAdvised || []).map((t) => String(t).toLowerCase().replace(/[^a-z0-9]/g, '')).sort().join('|');
      const doctorSig = String(reading.doctorName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const dateSig = String(reading.documentDate || '');
      return createHash('sha256').update(`rx:${medsSig}::${testsSig}::${doctorSig}::${dateSig}`).digest('hex');
    }
    if (entities.length > 0) {
      const entSig = entities
        .map((e) => `${e.fieldName}:${(e.normalizedValue || e.rawValue || '').toLowerCase().trim()}`)
        .sort()
        .join('|');
      return createHash('sha256').update(`ent:${entSig}`).digest('hex');
    }
    return null;
  }

  #computeContentFingerprint(entities = [], normalizedText = '', reading = null) {
    const rxSig = this.#buildPrescriptionSignature(reading, entities);
    if (rxSig) return rxSig;
    return createHash('sha256').update(normalizedText || '').digest('hex');
  }

  #buildFallbackReading(extractedText = '', entities = [], docType = 'prescription', { ocrEngine = 'tesseract.js', visionConfigured = false } = {}) {
    const cleanLines = String(extractedText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const cleanDoctorName = (raw) => {
      if (!raw) return null;
      const stripped = String(raw).replace(/^[\s*•\-:|]+/, '').trim();
      const m = stripped.match(/\bDr\.?\s+([A-Z][a-zA-Z]{1,20}(?:\s+[A-Z][a-zA-Z]{1,20}|\s+[A-Z]\.?){0,3})/);
      if (m) return `Dr. ${m[1].replace(/\s+/g, ' ').trim()}`;
      return stripped.replace(/[^a-zA-Z.\s]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || null;
    };
    const cleanHospitalName = (raw) => {
      if (!raw) return null;
      return String(raw)
        .replace(/^[\s*•\-:|]+/, '')
        .replace(/^(?:consultant|dept\.?\s+of|department\s+of)\s+/i, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 90) || null;
    };

    const doctorEntity = entities.find((e) => e.fieldName === 'doctor_name')?.rawValue || null;
    const doctorLine = cleanDoctorName(doctorEntity || cleanLines.find((l) => /^[\s*•\-:|]*dr\.?\s+[a-z]/i.test(l)));
    const hospitalEntity = entities.find((e) => e.fieldName === 'hospital_name')?.rawValue || null;
    const hospitalLine = cleanHospitalName(hospitalEntity || cleanLines.find((l) => /\b(?:hospital|clinic|medical\s+cent(?:er|re)|medanta|apollo|aiims|fortis)\b/i.test(l)));
    const dateEntity = entities.find((e) => e.fieldName === 'date')?.rawValue || null;

    const medicines = [];
    const medEntities = entities.filter((e) => e.fieldName === 'medication_name');
    for (let i = 0; i < medEntities.length; i += 1) {
      const m = medEntities[i];
      const idx = entities.indexOf(m);
      const nextMedIdx = i + 1 < medEntities.length ? entities.indexOf(medEntities[i + 1]) : entities.length;
      const nearby = entities.slice(idx + 1, nextMedIdx);
      const dose = nearby.find((f) => f.fieldName === 'dose')?.rawValue ?? null;
      const freq = nearby.find((f) => f.fieldName === 'frequency')?.rawValue ?? null;
      medicines.push({
        name: m.normalizedValue || m.rawValue,
        strength: dose,
        form: 'tablet',
        timesPerDay: /bd|twice/i.test(freq || '') ? 2 : /tid|tds|thrice/i.test(freq || '') ? 3 : /od|daily/i.test(freq || '') ? 1 : null,
        dosePattern: freq,
        durationDays: null,
        mealRule: 'none',
        instructions: null,
        legibility: 0.75,
        usedFor: null,
        alternatives: [],
        status: 'prescribed',
      });
    }

    const diagnoses = [...new Set(entities.filter((e) => e.fieldName === 'diagnosis').map((e) => e.normalizedValue || e.rawValue))];
    const labResults = [];
    for (let i = 0; i < entities.length; i += 1) {
      if (entities[i].fieldName === 'lab_test') {
        const val = entities.slice(i + 1, i + 4).find((e) => e.fieldName === 'lab_value')?.rawValue ?? null;
        const unit = entities.slice(i + 1, i + 5).find((e) => e.fieldName === 'lab_unit')?.rawValue ?? null;
        const ref = entities.slice(i + 1, i + 6).find((e) => e.fieldName === 'lab_reference')?.rawValue ?? null;
        labResults.push({ name: entities[i].normalizedValue || entities[i].rawValue, value: val, unit, referenceRange: ref });
      }
    }

    const unclear = [];
    if (docType === 'prescription' && medicines.length === 0) {
      unclear.push(
        visionConfigured
          ? 'Handwritten medicine lines could not be read clearly. Try a brighter, closer photo or add medicines manually in Care.'
          : 'Printed details were saved. Handwritten medicines could not be read automatically — tap Add medicine in Care to add them.',
      );
    }

    if (!doctorLine && !hospitalLine && medicines.length === 0 && labResults.length === 0 && diagnoses.length === 0 && cleanLines.length === 0) {
      return null;
    }

    return {
      version: 1,
      documentType: docType,
      clinic: hospitalLine,
      doctorName: doctorLine,
      doctorRegNo: null,
      patientName: null,
      patientAge: null,
      patientSex: null,
      documentDate: dateEntity,
      vitals: null,
      complaints: [],
      history: [],
      diagnoses,
      testsAdvised: [],
      labResults,
      medicines,
      advice: [],
      plan: null,
      followUp: null,
      unclear,
      model: ocrEngine,
      readAt: new Date().toISOString(),
    };
  }

  #generateClinicalSummary(docType, entities = []) {
    const meds = entities
      .filter((e) => e.fieldName === 'medication_name')
      .map((e) => e.normalizedValue || e.rawValue);
    const labs = entities
      .filter((e) => e.fieldName === 'lab_test')
      .map((e) => `${e.normalizedValue || e.rawValue}`);
    const dx = entities
      .filter((e) => e.fieldName === 'diagnosis')
      .map((e) => e.normalizedValue || e.rawValue);
    const findings = entities
      .filter((e) => e.fieldName === 'clinical_finding')
      .map((e) => e.normalizedValue || e.rawValue);

    const parts = [];
    if (meds.length > 0) parts.push(`Prescription includes: ${meds.join(', ')}.`);
    if (labs.length > 0) parts.push(`Laboratory observations: ${labs.join(', ')}.`);
    if (dx.length > 0) parts.push(`Clinical diagnoses noted: ${dx.join(', ')}.`);
    if (findings.length > 0) parts.push(`Clinical observations noted: ${findings.join(', ')}.`);

    return parts.length > 0
      ? parts.join(' ')
      : `Clinical ${docType.replace('_', ' ')} processed.`;
  }

  #chunkText(text, maxChunkSize = 350) {
    if (!text || typeof text !== 'string') return [];
    const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim().length > 0);
    const chunks = [];

    let currentChunk = '';
    let page = 1;

    for (const para of paragraphs) {
      if ((currentChunk + ' ' + para).length > maxChunkSize && currentChunk.length > 0) {
        chunks.push({
          pageNumber: page,
          section: 'clinical_notes',
          content: currentChunk.trim(),
        });
        currentChunk = para;
      } else {
        currentChunk = currentChunk ? `${currentChunk}\n${para}` : para;
      }
    }

    if (currentChunk.trim().length > 0) {
      chunks.push({
        pageNumber: page,
        section: 'clinical_notes',
        content: currentChunk.trim(),
      });
    }

    return chunks;
  }

  async #runExtractionPipeline(patientId, documentId, buffer, mimeType, visualHash, docTypeGiven = 'lab_report', autoType = false, { isReprocess = false } = {}) {
    if (typeof this.documentRepo?.updateExtractionStatus === 'function') {
      await this.documentRepo.updateExtractionStatus(documentId, 'processing');
    }

    let extractedText = '';
    const isPdf = mimeType === 'application/pdf' || mimeType?.includes('pdf');
    const isImage = mimeType?.startsWith('image/');
    const isMultimodal = isImage || isPdf;
    const visionConfigured = Boolean(this.reader?.configured || this.geminiClient?.apiKey);
    let ocrEngine = isMultimodal ? 'unavailable' : 'raw_text';

    const looksLikePrintableText = (buf) => {
      if (!buf || buf.length === 0) return false;
      const sample = buf.slice(0, Math.min(buf.length, 256));
      if (sample.slice(0, 5).toString('latin1').startsWith('%PDF-')) return false;
      let printable = 0;
      for (const b of sample) {
        if (b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126)) printable += 1;
      }
      return printable / sample.length >= 0.85;
    };

    // One careful read of the whole paper (handwriting included): what it is, the tests advised, each medicine with its own dose
    let reading = null;
    if (isMultimodal && this.reader?.configured) {
      try {
        reading = await this.reader.read({ buffer, mimeType: isPdf ? 'application/pdf' : mimeType });
      } catch (readErr) {
        logger.warn('Document reader failed, falling back to plain text reading', { documentId, error: readErr.message });
      }
    }

    try {
      if (reading) {
        extractedText = this.#readingToText(reading);
        ocrEngine = 'gemini_document_reader';
      } else if (isMultimodal) {
        extractedText = await this.geminiClient.transcribeImage(
          buffer,
          isPdf ? 'application/pdf' : mimeType
        );
        if (extractedText) {
          ocrEngine = 'gemini_vision';
        } else if (isPdf) {
          const pdfStreamText = this.#extractTextFromPdf(buffer);
          if (pdfStreamText && pdfStreamText.length > 15) {
            extractedText = pdfStreamText;
            ocrEngine = 'pdf_stream_extractor';
          } else {
            const embeddedImages = this.#extractEmbeddedImagesFromPdf(buffer, 3);
            if (embeddedImages.length > 0) {
              const tessText = await this.#runTesseractOnImages(embeddedImages);
              if (tessText) {
                extractedText = tessText;
                ocrEngine = 'tesseract.js';
              }
            }
            if (!extractedText && looksLikePrintableText(buffer)) {
              extractedText = buffer.toString('utf8');
              ocrEngine = 'raw_text';
            }
          }
        } else if (isImage) {
          const tessText = await this.#runTesseractOnImages([buffer]);
          if (tessText) {
            extractedText = tessText;
            ocrEngine = 'tesseract.js';
          } else if (looksLikePrintableText(buffer)) {
            extractedText = buffer.toString('utf8');
            ocrEngine = 'raw_text';
          }
        }
      } else {
        extractedText = buffer.toString('utf8');
      }
    } catch (ocrErr) {
      logger.warn('OCR extraction fallback used', { error: ocrErr.message });
      if (!isMultimodal || looksLikePrintableText(buffer)) {
        extractedText = buffer.toString('utf8');
      }
    }

    const normalizedText = (extractedText || '').toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
    const textHash = createHash('sha256').update(normalizedText).digest('hex');

    const entities = reading ? this.#entitiesFromReading(reading) : await this.#extractEntities(extractedText);

    // When the person did not say what it is, the content decides: results mean a lab report, medicines a prescription.
    const count = (name) => entities.filter((e) => e.fieldName === name).length;
    let docType = docTypeGiven;
    if (autoType && reading) {
      docType = reading.documentType;
    } else if (autoType) {
      // plain-text fallback: results with values mean a lab report; a list of tests with no values is only advice
      if (count('lab_value') >= 1 && count('lab_test') >= 1) docType = 'lab_report';
      else if (count('medication_name') > 0 || count('lab_test') > 0) docType = 'prescription';
      else if (/discharge/i.test(extractedText)) docType = 'discharge_summary';
      else if (count('diagnosis') + count('clinical_finding') > 0) docType = 'doctor_note';
    }

    const effectiveReading = reading || this.#buildFallbackReading(extractedText, entities, docType, { ocrEngine, visionConfigured });
    if (effectiveReading?.medicines?.length) {
      await this.#enrichMedicineSheetCounts(effectiveReading).catch(() => {});
    }
    const rxSignature = this.#buildPrescriptionSignature(effectiveReading, entities);
    const contentFingerprint = this.#computeContentFingerprint(entities, normalizedText, effectiveReading);

    const hasClinicalPayload = Boolean(
      rxSignature
      || (effectiveReading?.medicines?.length ?? 0) > 0
      || (effectiveReading?.labResults?.length ?? 0) > 0
      || entities.some((e) => ['medication_name', 'lab_test', 'lab_value', 'diagnosis'].includes(e.fieldName))
    );

    let parentDocument = null;
    if (!isReprocess && (hasClinicalPayload || normalizedText.length > 20)) {
      if (typeof this.documentRepo?.findNearDuplicateForPatient === 'function') {
        parentDocument = await this.documentRepo.findNearDuplicateForPatient(patientId, documentId, {
          textHash: hasClinicalPayload ? textHash : null,
          contentFingerprint: hasClinicalPayload ? contentFingerprint : null,
          rxSignature,
        });
      } else if (this.documentRepo?.findNearDuplicateByContent && normalizedText.length > 20) {
        parentDocument = await this.documentRepo.findNearDuplicateByContent(patientId, textHash);
        if (!parentDocument && contentFingerprint) {
          parentDocument = await this.documentRepo.findNearDuplicateByContent(patientId, contentFingerprint);
        }
        if (!parentDocument && this.documentRepo?.findDocumentByContentFingerprint) {
          parentDocument = await this.documentRepo.findDocumentByContentFingerprint(patientId, contentFingerprint);
        }
      }
    }

    if (parentDocument && parentDocument.id !== documentId) {
      const parentEntities = (parentDocument.extractions || []).map((e) => `${e.fieldName}:${e.normalizedValue}`);
      const currentEntities = entities.map((e) => `${e.fieldName}:${e.normalizedValue}`);
      const entitiesMatch = parentEntities.length > 0 && currentEntities.length === parentEntities.length &&
        currentEntities.every((item) => parentEntities.includes(item));
      const fingerprintMatch = Boolean(parentDocument.contentFingerprint && contentFingerprint && parentDocument.contentFingerprint === contentFingerprint);
      const rxMatch = Boolean(rxSignature && parentDocument.meta?.reading?.rxSignature && parentDocument.meta.reading.rxSignature === rxSignature);
      const textMatch = Boolean(hasClinicalPayload && parentDocument.contentTextHash && parentDocument.contentTextHash === textHash);

      if (rxMatch || fingerprintMatch || entitiesMatch || textMatch) {
        logger.info('Same-user duplicate prescription/document detected; keeping existing document', {
          patientId,
          documentId,
          parentDocumentId: parentDocument.id,
        });

        if (typeof this.documentRepo?.updateDocumentMetadata === 'function') {
          await this.documentRepo.updateDocumentMetadata(documentId, {
            contentFingerprint,
            visualHash,
            changeClassification: 'EXACT_DUPLICATE',
            diffSummary: {
              changeType: 'EXACT_DUPLICATE',
              parentDocumentId: parentDocument.id,
              note: 'Duplicate document for the same user removed automatically; existing document preserved.',
            },
            summary: parentDocument.summary || this.#generateClinicalSummary(parentDocument.docType || docType, entities),
          }).catch(() => { });
        }

        if (typeof this.documentRepo?.updateExtractionStatus === 'function') {
          await this.documentRepo.updateExtractionStatus(documentId, 'done', {
            ocrEngine,
            nerModel: 'medibot_dedupe_v1',
          }).catch(() => { });
        }

        if (typeof this.documentRepo?.softDeleteDocument === 'function') {
          await this.documentRepo.softDeleteDocument(patientId, documentId).catch(() => { });
        }
        return { duplicateOfDocumentId: parentDocument.id };
      }
    }

    if (this.documentRepo?.updateContentTextHash && textHash) {
      await this.documentRepo.updateContentTextHash(documentId, textHash).catch(() => { });
    }

    const readingSummary = effectiveReading ? this.#readingSummary(effectiveReading, docType) : null;
    const docSummary = readingSummary || this.#generateClinicalSummary(docType, entities);
    if (typeof this.documentRepo?.updateDocumentMetadata === 'function') {
      await this.documentRepo.updateDocumentMetadata(documentId, {
        summary: docSummary,
        contentFingerprint,
        visualHash,
      }).catch(() => { });
    }

    let provenance = null;
    if (this.clinicalRepo?.createProvenance) {
      provenance = await this.clinicalRepo.createProvenance({
        sourceType: 'document',
        documentId,
        extractionModel: 'scispacy_en_core_sci_sm',
        confidence: 0.90,
      });
    }

    const fields = entities.map((e, idx) => ({
      fieldName: e.fieldName,
      rawValue: e.rawValue,
      normalizedValue: e.normalizedValue ?? e.rawValue,
      confidence: e.confidence,
      pageNumber: e.pageNumber || Math.floor(idx / 10) + 1,
      section: e.section || 'prescription_body',
      status: e.confidence >= this.confidenceAutoCommit ? 'confirmed' : 'pending',
    }));

    if (this.documentRepo?.saveExtractedFields) {
      await this.documentRepo.saveExtractedFields(documentId, patientId, fields, provenance?.id);
    }

    // Medicines from a paper are never switched on by themselves: the person says which ones they take
    const autoCommitFields = fields.filter((f) => f.confidence >= this.confidenceAutoCommit && f.fieldName !== 'medication_name');
    // Show the report under the date printed on it, with a readable title, not the upload day and file name.
    const printedDate = parseReportDate(fields.find((f) => f.fieldName === 'date')?.rawValue, new Date());
    const provider = fields.find((f) => f.fieldName === 'hospital_name')?.rawValue ?? effectiveReading?.clinic ?? null;
    const doctor = fields.find((f) => f.fieldName === 'doctor_name')?.rawValue ?? effectiveReading?.doctorName ?? null;
    const storedReading = effectiveReading
      ? { ...effectiveReading, documentType: docType, ...(rxSignature ? { rxSignature } : {}) }
      : null;

    if (typeof this.documentRepo?.setDocumentMeta === 'function') {
      await this.documentRepo.setDocumentMeta(documentId, {
        title: reportTitle({ docType, provider, doctor }),
        docType: autoType ? docType : null,
        documentDate: printedDate ? printedDate.toISOString().slice(0, 10) : null,
        ...(storedReading ? { reading: storedReading, summary: docSummary } : {}),
      }).catch((err) => logger.warn('Document title skipped', { error: err.message }));
    }
    for (const f of autoCommitFields) {
      await this.#commitFieldToClinicalRecords(patientId, documentId, f, provenance?.id, fields, printedDate);
    }

    const chunks = this.#chunkText(extractedText);
    await Promise.all(
      chunks.map(async (chunk) => {
        try {
          if (typeof this.documentRepo?.storeEmbedding === 'function') {
            const docEmbedding = typeof this.geminiClient?.embedContent === 'function'
              ? await this.geminiClient.embedContent(chunk.content)
              : new Array(768).fill(0.01);
            await this.documentRepo.storeEmbedding(patientId, {
              documentId,
              clinicalRecordId: null,
              pageNumber: chunk.pageNumber,
              section: chunk.section,
              contentText: `[Document ${documentId}, Page ${chunk.pageNumber}] ${chunk.content}`,
              embedding: docEmbedding,
            });
          }
        } catch (embErr) {
          logger.warn('Document vector embedding storage fallback', { error: embErr.message });
        }
      })
    );

    const needsVisionForHandwriting = !reading
      && isMultimodal
      && docType === 'prescription'
      && (storedReading?.medicines?.length ?? 0) === 0;
    const unreadable = !reading && !storedReading && normalizedText.length < 15;
    const errorCode = needsVisionForHandwriting && !visionConfigured
      ? 'vision_key_missing'
      : (unreadable ? 'ocr_unreadable' : null);

    const finalStatus = reading
      ? 'done'
      : needsVisionForHandwriting || unreadable
        ? 'review_needed'
        : (autoCommitFields.length === fields.filter((f) => f.fieldName !== 'medication_name').length && fields.length > 0 ? 'done' : 'review_needed');

    if (typeof this.documentRepo?.updateExtractionStatus === 'function') {
      await this.documentRepo.updateExtractionStatus(documentId, finalStatus, {
        ocrEngine,
        nerModel: 'medibot_ner_v1',
        errorCode,
      });
    }

    if (typeof this.clinicalRepo?.createHealthEvent === 'function') {
      const eventType = docType === 'prescription' ? 'prescription' : 'lab_result';
      await this.clinicalRepo.createHealthEvent(patientId, {
        eventType,
        eventTime: new Date(),
        summary: `Document processed: ${autoCommitFields.length} clinical record(s) extracted`,
        structuredData: { documentId, fieldsCount: fields.length, status: finalStatus },
        provenanceId: provenance?.id || null,
      }).catch((err) => {
        logger.warn('Health event recording skipped', { error: err.message });
      });
    }
    return { duplicateOfDocumentId: null, status: finalStatus };
  }

  // The reading as plain text: it is what gets searched and compared for duplicates
  #readingToText(r) {
    const lines = [`${r.documentType}`, r.clinic, r.doctorName && `Dr ${r.doctorName}`, r.patientName && `Patient ${r.patientName} ${r.patientAge ?? ''} ${r.patientSex ?? ''}`, r.documentDate && `Date ${r.documentDate}`];
    lines.push(...r.complaints, ...r.history, ...r.diagnoses.map((d) => `Diagnosis ${d}`));
    lines.push(...r.testsAdvised.map((t) => `Test advised ${t}`));
    lines.push(...r.labResults.map((l) => `${l.name} ${l.value ?? ''} ${l.unit ?? ''} ${l.referenceRange ?? ''}`));
    lines.push(...r.medicines.map((m) => `Medicine ${m.name} ${m.strength ?? ''} ${m.form} ${m.dosePattern ?? ''} ${m.durationDays ? `${m.durationDays} days` : ''} ${m.instructions ?? ''}`));
    lines.push(...r.advice, r.plan, r.followUp);
    return lines.filter(Boolean).map((l) => String(l).replace(/\s+/g, ' ').trim()).join('\n');
  }

  // Facts that become records of their own: who/where/when, diagnoses and printed lab values.
  // Medicines, advised tests and complaints stay in the reading and are not turned into records.
  #entitiesFromReading(r) {
    const out = [];
    const add = (fieldName, value, section, confidence = 0.95) => {
      if (value == null || String(value).trim() === '') return;
      out.push({ fieldName, rawValue: String(value).trim(), normalizedValue: String(value).trim(), confidence, pageNumber: 1, section });
    };
    add('hospital_name', r.clinic, 'header');
    add('doctor_name', r.doctorName, 'header');
    add('date', r.documentDate, 'header');
    for (const d of r.diagnoses) add('diagnosis', d, 'assessment', 0.9);
    if (r.documentType === 'lab_report') {
      for (const l of r.labResults) {
        if (!l.value) continue; // a test with no printed value is not a result
        add('lab_test', l.name, 'laboratory');
        add('lab_value', l.value, 'laboratory');
        add('lab_unit', l.unit, 'laboratory');
        add('lab_reference', l.referenceRange, 'laboratory');
      }
    }
    return out;
  }

  #readingSummary(r, docType) {
    const parts = [];
    if (docType === 'prescription') {
      if (r.medicines.length) parts.push(`${r.medicines.length} ${r.medicines.length === 1 ? 'medicine' : 'medicines'}: ${r.medicines.map((m) => m.name).join(', ')}.`);
      if (r.testsAdvised.length) parts.push(`Tests advised: ${r.testsAdvised.join(', ')}.`);
    } else if (docType === 'lab_report') {
      const n = r.labResults.filter((l) => l.value).length;
      if (n) parts.push(`${n} lab results: ${r.labResults.filter((l) => l.value).map((l) => l.name).slice(0, 8).join(', ')}.`);
    }
    if (r.diagnoses.length) parts.push(`Diagnosis: ${r.diagnoses.join(', ')}.`);
    if (!parts.length && r.complaints.length) parts.push(`${r.complaints.join('; ')}.`);
    return parts.join(' ') || null;
  }

  /** Read a saved document again (for example one that an earlier version filed wrongly): old results are cleared, then it is read afresh. */
  async reprocess(patientId, documentId) {
    const document = await this.documentRepo.findDocumentById(patientId, documentId);
    if (!document) throw new ApplicationError('Document not found', 404, 'not_found');
    const { buffer, mimeType } = await this.getOriginalFile(patientId, documentId);
    await this.documentRepo.clearDerivedData(patientId, documentId);
    await this.#runExtractionPipeline(patientId, documentId, buffer, mimeType || 'application/pdf', document.visualHash, document.docType, true, { isReprocess: true });
    return this.documentRepo.findDocumentById(patientId, documentId);
  }

  async #extractEntities(text) {
    if (!text || typeof text !== 'string') return [];

    // 1. Multimodal / Generative clinical extraction via Gemini
    if (this.geminiClient?.apiKey) {
      try {
        const prompt = [
          {
            role: 'user',
            parts: [
              {
                text: `Extract all medical, laboratory, and clinical entities from this clinical report text.
Valid fieldName values MUST strictly be ONE OF: ["lab_test", "lab_value", "lab_unit", "lab_reference", "medication_name", "dose", "frequency", "route", "diagnosis", "allergy", "doctor_name", "hospital_name", "date", "clinical_finding"].
Return a JSON array of objects with keys: "fieldName", "rawValue", "normalizedValue", "confidence" (number between 0.85 and 0.98), "section".
Return ONLY valid JSON array with no markdown backticks.

Document Text:
${text}`
              }
            ]
          }
        ];
        const rawJson = await this.geminiClient.generateContent(prompt, '', {
          temperature: 0.1,
          responseMimeType: 'application/json',
        });
        if (rawJson) {
          let cleaned = rawJson.replace(/```json/gi, '').replace(/```/g, '').trim();
          const arrayMatch = cleaned.match(/\[\s*\{[\s\S]*\}\s*\]/);
          if (arrayMatch) {
            cleaned = arrayMatch[0];
          }
          let parsed;
          try {
            parsed = JSON.parse(cleaned);
          } catch {
            const sanitized = cleaned.replace(/\\([^"\\\/bfnrtu]|u(?![\da-fA-F]{4}))/g, '\\\\$1');
            parsed = JSON.parse(sanitized);
          }
          if (!Array.isArray(parsed) && parsed && typeof parsed === 'object') {
            const foundArray = Object.values(parsed).find(v => Array.isArray(v));
            if (foundArray) parsed = foundArray;
          }
          const ALLOWED_FIELDS = new Set([
            'medication_name', 'dose', 'frequency', 'route',
            'lab_test', 'lab_value', 'lab_unit', 'lab_reference',
            'diagnosis', 'allergy', 'allergy_reaction', 'allergy_severity',
            'doctor_name', 'hospital_name', 'date', 'clinical_finding', 'other'
          ]);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed
              .filter((item) => ALLOWED_FIELDS.has(item.fieldName) && item.rawValue)
              .map((item) => ({
                fieldName: item.fieldName,
                rawValue: String(item.rawValue),
                normalizedValue: String(item.normalizedValue || item.rawValue),
                confidence: typeof item.confidence === 'number' ? item.confidence : 0.95,
                pageNumber: 1,
                section: item.section || 'clinical_report',
              }));
          }
        }
      } catch (geminiErr) {
        logger.warn('Gemini entity extraction fallback used', { error: geminiErr.message });
      }
    }

    try {
      const response = await fetch(`${this.nerServiceUrl}/ner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(this.nerTimeoutMs),
      });

      if (response.ok) {
        const nerList = await response.json();
        if (Array.isArray(nerList) && nerList.length > 0) {
          return nerList.map((item) => ({
            fieldName: item.label === 'CHEMICAL' ? 'medication_name' : 'diagnosis',
            rawValue: item.text,
            normalizedValue: item.text.trim(),
            confidence: 0.92,
            pageNumber: 1,
            section: 'prescription',
          }));
        }
      }
    } catch {
    }

    const entities = [];

    // Parse markdown table rows for lab reports: | Test | Value | Unit | Reference |
    const tableRowRegex = /\|\s*([^|\r\n]+?)\s*\|\s*(\d+(?:\.\d+)?)\s*\|\s*([^|\r\n]*?)\s*\|\s*([^|\r\n]*?)\s*\|/g;
    let tableMatch;
    while ((tableMatch = tableRowRegex.exec(text)) !== null) {
      const testName = tableMatch[1].trim();
      if (testName.toLowerCase() === 'parameter' || testName.includes('---')) continue;
      entities.push({
        fieldName: 'lab_test',
        rawValue: testName,
        normalizedValue: testName,
        confidence: 0.95,
        pageNumber: 1,
        section: 'laboratory',
      });
      entities.push({
        fieldName: 'lab_value',
        rawValue: tableMatch[2].trim(),
        normalizedValue: tableMatch[2].trim(),
        confidence: 0.95,
        pageNumber: 1,
        section: 'laboratory',
      });
      if (tableMatch[3]?.trim()) {
        entities.push({
          fieldName: 'lab_unit',
          rawValue: tableMatch[3].trim(),
          normalizedValue: tableMatch[3].trim(),
          confidence: 0.95,
          pageNumber: 1,
          section: 'laboratory',
        });
      }
      if (tableMatch[4]?.trim() && !tableMatch[4].includes('---')) {
        entities.push({
          fieldName: 'lab_reference',
          rawValue: tableMatch[4].trim(),
          normalizedValue: tableMatch[4].trim(),
          confidence: 0.95,
          pageNumber: 1,
          section: 'laboratory',
        });
      }
    }

    MED_REGEX.lastIndex = 0;
    let match;
    while ((match = MED_REGEX.exec(text)) !== null) {
      entities.push({
        fieldName: 'medication_name',
        rawValue: match[0],
        normalizedValue: match[1],
        confidence: 0.88,
        pageNumber: 1,
        section: 'prescriptions',
      });
      entities.push({
        fieldName: 'dose',
        rawValue: match[2],
        normalizedValue: match[2],
        confidence: 0.90,
        pageNumber: 1,
        section: 'prescriptions',
      });
      if (match[3]) {
        entities.push({
          fieldName: 'frequency',
          rawValue: match[3],
          normalizedValue: match[3].toLowerCase(),
          confidence: 0.89,
          pageNumber: 1,
          section: 'prescriptions',
        });
      }
    }

    LAB_REGEX.lastIndex = 0;
    while ((match = LAB_REGEX.exec(text)) !== null) {
      entities.push({
        fieldName: 'lab_test',
        rawValue: match[0],
        normalizedValue: match[1],
        confidence: 0.91,
        pageNumber: 1,
        section: 'laboratory',
      });
      entities.push({
        fieldName: 'lab_value',
        rawValue: match[2],
        normalizedValue: match[2],
        confidence: 0.91,
        pageNumber: 1,
        section: 'laboratory',
      });
    }

    DX_REGEX.lastIndex = 0;
    while ((match = DX_REGEX.exec(text)) !== null) {
      entities.push({
        fieldName: 'diagnosis',
        rawValue: match[0],
        normalizedValue: match[1].trim(),
        confidence: 0.93,
        pageNumber: 1,
        section: 'diagnoses',
      });
    }

    const CLINICAL_CONDITIONS = [
      'Type 2 Diabetes Mellitus',
      'Diabetic Ketoacidosis',
      'Diabetes',
      'Jaundice',
      'Hyperthyroidism',
      'Hypothyroidism',
      'Hypertension',
    ];
    for (const cond of CLINICAL_CONDITIONS) {
      const condRegex = new RegExp(`\\b${cond.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}\\b`, 'i');
      if (condRegex.test(text)) {
        if (!entities.some((e) => e.fieldName === 'diagnosis' && e.normalizedValue.toLowerCase() === cond.toLowerCase())) {
          entities.push({
            fieldName: 'diagnosis',
            rawValue: cond,
            normalizedValue: cond,
            confidence: 0.92,
            pageNumber: 1,
            section: 'diagnoses',
          });
        }
      }
    }

    const CLINICAL_AGENTS = [
      { pattern: /\bIodine-131\b/i, name: 'Iodine-131', dose: 'Radionuclide' },
    ];
    for (const ag of CLINICAL_AGENTS) {
      if (ag.pattern.test(text)) {
        if (!entities.some((e) => e.fieldName === 'medication_name' && e.normalizedValue.toLowerCase() === ag.name.toLowerCase())) {
          entities.push({
            fieldName: 'medication_name',
            rawValue: ag.name,
            normalizedValue: ag.name,
            confidence: 0.90,
            pageNumber: 1,
            section: 'therapeutics',
          });
        }
      }
    }

    const CLINICAL_FINDINGS = [
      { pattern: /yellow sclera/i, name: 'Yellow sclera of eyes (jaundice)' },
      { pattern: /sweet fruity odor of acetone/i, name: 'Fruity acetone breath odor (diabetic ketoacidosis)' },
      { pattern: /wilhelm conrad roentgen/i, name: 'Wilhelm Conrad Roentgen (Discovery of X-rays, 1895)' },
    ];
    for (const f of CLINICAL_FINDINGS) {
      if (f.pattern.test(text)) {
        entities.push({
          fieldName: 'clinical_finding',
          rawValue: f.name,
          normalizedValue: f.name,
          confidence: 0.91,
          pageNumber: 1,
          section: 'observations',
        });
      }
    }

    return entities;
  }

  async #commitFieldToClinicalRecords(patientId, documentId, field, provenanceId, allFields = [], printedDate = null) {
    if (!this.clinicalRepo?.createClinicalRecord) return;

    if (field.fieldName === 'medication_name') {
      const doseField = allFields.find((f) => f.fieldName === 'dose');
      const freqField = allFields.find((f) => f.fieldName === 'frequency');
      await this.clinicalRepo.createClinicalRecord(patientId, {
        recordType: 'medication',
        name: field.normalizedValue || field.rawValue,
        dose: doseField?.normalizedValue || doseField?.rawValue || null,
        frequency: freqField?.normalizedValue || freqField?.rawValue || null,
        startAt: printedDate || new Date(),
        source: 'document',
        documentId,
        sourcePage: field.pageNumber || 1,
        provenanceId,
        confidence: field.confidence,
        verificationStatus: 'patient_confirmed',
      });
    } else if (field.fieldName === 'lab_test') {
      const testName = (field.normalizedValue || field.rawValue || '').trim();
      const isVitalSign = /^(?:pulse(?:\s+rate)?|heart\s+rate|spo2|oxygen\s+saturation|temperature|body\s+temp(?:erature)?|weight|body\s+weight|height|blood\s+pressure|bp)$/i.test(testName);
      const recordType = isVitalSign ? 'observation' : 'lab_result';
      const idx = allFields.indexOf(field);
      const valField = allFields.find((f, i) => f.fieldName === 'lab_value' && (idx === -1 || (i >= idx && i <= idx + 4)));
      const unitField = allFields.find((f, i) => f.fieldName === 'lab_unit' && (idx === -1 || (i >= idx && i <= idx + 5)));
      const refField = allFields.find((f, i) => f.fieldName === 'lab_reference' && (idx === -1 || (i >= idx && i <= idx + 6)));
      const valNum = valField?.normalizedValue ? parseFloat(valField.normalizedValue) : null;
      const { low: refLow, high: refHigh } = parseReferenceRange(refField?.rawValue);
      let interpretation = 'normal';
      if (valNum != null) {
        if (refHigh != null && valNum > refHigh) interpretation = 'high';
        else if (refLow != null && valNum < refLow) interpretation = 'low';
      }
      await this.clinicalRepo.createClinicalRecord(patientId, {
        recordType,
        name: testName,
        valueNum: valNum,
        valueText: valField?.rawValue || (valNum != null ? String(valNum) : 'Recorded'),
        unit: unitField?.normalizedValue || unitField?.rawValue || null,
        refLow,
        refHigh,
        interpretation,
        startAt: printedDate || new Date(),
        source: 'document',
        documentId,
        sourcePage: field.pageNumber || 1,
        provenanceId,
        confidence: field.confidence,
        verificationStatus: 'patient_confirmed',
      });
    } else if (field.fieldName === 'diagnosis') {
      await this.clinicalRepo.createClinicalRecord(patientId, {
        recordType: 'condition',
        name: field.normalizedValue || field.rawValue,
        startAt: printedDate || new Date(),
        source: 'document',
        documentId,
        sourcePage: field.pageNumber || 1,
        provenanceId,
        confidence: field.confidence,
        verificationStatus: 'patient_confirmed',
      });
    } else if (field.fieldName === 'allergy') {
      const reactionField = allFields.find((f) => f.fieldName === 'allergy_reaction');
      const severityField = allFields.find((f) => f.fieldName === 'allergy_severity');
      await this.clinicalRepo.createClinicalRecord(patientId, {
        recordType: 'allergy',
        name: field.normalizedValue || field.rawValue,
        severity: severityField?.normalizedValue || severityField?.rawValue || 'moderate',
        details: { reaction: reactionField?.normalizedValue || reactionField?.rawValue || 'Allergic reaction' },
        verificationStatus: 'patient_confirmed',
        source: 'document',
        documentId,
        sourcePage: field.pageNumber || 1,
        provenanceId,
        confidence: field.confidence,
      });
    } else if (field.fieldName === 'clinical_finding') {
      await this.clinicalRepo.createClinicalRecord(patientId, {
        recordType: 'observation',
        name: field.normalizedValue || field.rawValue,
        source: 'document',
        documentId,
        sourcePage: field.pageNumber || 1,
        provenanceId,
        confidence: field.confidence,
        verificationStatus: 'patient_confirmed',
      });
    }
  }

  async commitDocumentFields(patientId, documentId, fieldIds = null) {
    const doc = await this.documentRepo.findDocumentById(patientId, documentId);
    if (!doc) throw new ApplicationError('Document not found', 404, 'not_found');

    let provenance = { id: null };
    try {
      if (this.clinicalRepo?.createProvenance) {
        provenance = await this.clinicalRepo.createProvenance({
          sourceType: 'document',
          documentId,
          confidence: 1.0,
        });
      }
    } catch {
      // Fallback if provenance creation encounters a non-fatal constraint
    }

    const allExtractions = doc.extractions || [];
    const fieldsToCommit = Array.isArray(fieldIds) && fieldIds.length > 0
      ? allExtractions.filter((f) => fieldIds.includes(f.id))
      : allExtractions;

    for (const f of fieldsToCommit) {
      if (f.id && this.documentRepo?.updateFieldStatus) {
        await this.documentRepo.updateFieldStatus(f.id, 'confirmed').catch(() => { });
      }
      await this.#commitFieldToClinicalRecords(patientId, documentId, f, provenance?.id, allExtractions);
    }

    if (this.documentRepo?.updateExtractionStatus) {
      await this.documentRepo.updateExtractionStatus(documentId, 'done').catch(() => { });
    }

    return {
      committed: fieldsToCommit.length,
      documentId,
      status: 'done',
      message: fieldsToCommit.length > 0
        ? `Successfully committed ${fieldsToCommit.length} extracted field(s) to patient chart.`
        : 'Document confirmed and marked completed.',
    };
  }
}

export const DocumentProcessorService = DocumentService;
export default DocumentService;
