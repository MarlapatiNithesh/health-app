import path from 'node:path';
import { asyncHandler } from '../../middleware/async-handler.js';
import { ApplicationError } from '../../errors/application-error.js';
import { documentMetaBody, parse } from '../../validation/schemas.js';
import { detectFileType, safeFilename } from '../../util/file-type.js';
import { fetchPublicFile } from '../../util/safe-fetch.js';
import { clampInt } from '../../util/paging.js';

export class DocumentController {
  constructor(documentService, documentRepo) {
    this.documentService = documentService;
    this.documentProcessorService = documentService;
    this.documentRepo = documentRepo;
  }

  upload = asyncHandler(async (req, res) => {
    let file = req.file;

    // Support frontend uploading via document/image URL (public https only; see safe-fetch)
    if (!file && typeof req.body?.url === 'string') {
      const { buffer } = await fetchPublicFile(req.body.url);
      let fallbackName = 'document';
      try { fallbackName = path.basename(new URL(req.body.url).pathname) || 'document'; } catch { /* validated above */ }
      file = { originalname: typeof req.body.filename === 'string' ? req.body.filename : fallbackName, size: buffer.length, buffer };
    }

    if (!file) {
      throw new ApplicationError('No document file or URL provided', 400, 'validation_error');
    }
    if (!file.buffer?.length) {
      throw new ApplicationError('The file is empty', 400, 'empty_file');
    }
    // Trust the bytes, not the claimed type or extension.
    const detected = detectFileType(file.buffer);
    if (!detected) {
      throw new ApplicationError('Unsupported file. Upload a PDF, PNG, JPEG or TIFF.', 415, 'unsupported_media_type');
    }
    const mimeType = detected.mime;
    file.originalname = safeFilename(file.originalname, detected.ext);

    const validDocTypes = ['prescription', 'lab_report', 'discharge_summary', 'imaging', 'doctor_note', 'other'];
    const docType = req.body?.docType && validDocTypes.includes(req.body.docType)
      ? req.body.docType
      : undefined;
    const { title, documentDate } = parse(documentMetaBody, req.body);
    const background = req.query?.background === '1'
      || req.body?.background === 'true'
      || req.get('x-background-process') === 'true';

    const document = await this.documentService.uploadAndProcess(req.memberId, {
      originalname: file.originalname,
      mimetype: mimeType,
      size: file.size,
      buffer: file.buffer,
      docType,
      title,
      documentDate,
      background,
    });

    const isProcessing = Boolean(document?.processingInBackground || document?.extractionStatus === 'processing');
    res.status(isProcessing ? 202 : 201).json({
      message: isProcessing ? 'Document saved and reading in background' : 'Document uploaded and processed successfully',
      document,
    });
  });

  getDocument = asyncHandler(async (req, res) => {
    const documentId = req.params.documentId || req.params.id;
    const document = await this.documentRepo.findDocumentById(req.memberId, documentId);
    if (!document) throw new ApplicationError('Document not found', 404, 'not_found');
    res.json({ document });
  });

  listDocuments = asyncHandler(async (req, res) => {
    const limit = clampInt(req.query.limit, { min: 1, max: 100, fallback: 20 });
    const documents = await this.documentRepo.listDocuments(req.memberId, limit);
    res.json({ documents });
  });

  commitFields = asyncHandler(async (req, res) => {
    const documentId = req.params.documentId || req.params.id;
    const body = req.body || {};
    const fieldIds = Array.isArray(body.fieldIds) ? body.fieldIds : null;

    const result = await this.documentService.commitDocumentFields(req.memberId, documentId, fieldIds);
    res.json(result);
  });
}
