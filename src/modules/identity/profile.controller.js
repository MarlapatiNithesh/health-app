import { createHash } from 'node:crypto';
import { ApplicationError } from '../../errors/application-error.js';
import { renderAnalyticsPdf, renderDossierPdf } from '../../integrations/pdf/pdf-report.js';
import { detectFileType } from '../../util/file-type.js';
import { globalS3Storage } from '../../integrations/storage/s3.storage.js';
import { idParam, parse } from '../../validation/schemas.js';
import {
  analyticsQuery, calibrateBody, dossierQuery, historyBody, historyQuery, identityBody, settingsPrefsBody,
} from './profile.validation.js';

const ok = (res, body, status = 200) => res.status(status).json({ status: 'ok', ...body });

export class ProfileController {
  constructor({ identity, analytics, settings, devices, medicineScan, wearableService, memberRepo = null }) {
    this.memberRepo = memberRepo;
    Object.assign(this, { identity, analytics, settings, devices, medicineScan, wearableService });
  }

  getHub = async (req, res) => ok(res, await this.identity.getHub(req.memberId));
  saveIdentity = async (req, res) => ok(res, await this.identity.saveIdentity(req.memberId, parse(identityBody, req.body)));
  listHistory = async (req, res) => ok(res, await this.identity.listHistory(req.memberId, parse(historyQuery, req.query).kind));
  addHistory = async (req, res) => ok(res, await this.identity.addHistory(req.memberId, parse(historyBody, req.body)), 201);
  removeHistory = async (req, res) => ok(res, await this.identity.removeHistory(req.memberId, parse(idParam, req.params).id));
  getDossier = async (req, res) => ok(res, { dossier: await this.identity.getDossier(req.memberId, parse(dossierQuery, req.query).detail) });
  getAnalytics = async (req, res) => ok(res, { analytics: await this.analytics.getOverview(req.memberId, parse(analyticsQuery, req.query).days) });

  #sendPdf = (res, buffer, filename) => {
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Content-Length': buffer.length, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    res.send(buffer);
  };

  analyticsPdf = async (req, res) => {
    const days = parse(analyticsQuery, req.query).days;
    const [analytics, name] = await Promise.all([this.analytics.getOverview(req.memberId, days), this.identity.getDisplayName(req.memberId)]);
    this.#sendPdf(res, await renderAnalyticsPdf({ name, analytics }), `fitsure-analytics-${days}d.pdf`);
  };

  dossierPdf = async (req, res) => {
    const dossier = await this.identity.getDossier(req.memberId, parse(dossierQuery, req.query).detail);
    this.#sendPdf(res, await renderDossierPdf({ dossier }), 'fitsure-clinical-dossier.pdf');
  };

  getSettings = async (req, res) => ok(res, { settings: await this.settings.get(req.memberId) });
  updateSettings = async (req, res) => ok(res, { settings: await this.settings.updatePrefs(req.memberId, parse(settingsPrefsBody, req.body)) });
  exportFhir = async (req, res) => {
    const bundle = await this.settings.exportFhir(req.memberId);
    res.set({ 'Content-Type': 'application/fhir+json; charset=utf-8', 'Content-Disposition': 'attachment; filename="fitsure-health-record.fhir.json"', 'Cache-Control': 'private, no-store' });
    res.send(JSON.stringify(bundle));
  };

  listDevices = async (req, res) => ok(res, await this.devices.list(req.memberId));
  saveWatch = async (req, res) => {
    const body = req.body ?? {};
    if (typeof body.bleId !== 'string' || !body.bleId.trim()) throw new ApplicationError('The watch id is required', 400, 'invalid_input');
    ok(res, await this.devices.saveWatch(req.memberId, body));
  };
  // Profile photo: kept in the document storage (S3, with a local copy) and shown through a link that holds the file's own hash
  uploadAvatar = async (req, res) => {
    const buffer = req.file?.buffer;
    const type = detectFileType(buffer);
    if (!buffer?.length || !type || !type.mime.startsWith('image/') || type.mime === 'image/tiff') throw new ApplicationError('Choose a JPG, PNG or WEBP photo', 400, 'invalid_upload');
    if (buffer.length > 5 * 1024 * 1024) throw new ApplicationError('That photo is too large. Choose one under 5 MB', 413, 'too_large');
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    await globalS3Storage.uploadDocument({ patientId: req.memberId, sha256: `avatar-${sha256}`, filename: `avatar${type.ext}`, buffer, mimeType: type.mime });
    const avatarUrl = `/v1/shared/avatar/${req.memberId}/${sha256}${type.ext}`;
    await this.memberRepo.updateProfile(req.memberId, { avatarUrl });
    ok(res, { avatarUrl });
  };
  avatarFile = async (req, res) => {
    const { memberId, file } = req.params;
    const m = /^([a-f0-9]{64})(\.[a-z]+)$/.exec(file);
    if (!m || !/^[0-9a-f-]{36}$/.test(memberId)) throw new ApplicationError('Not found', 404, 'not_found');
    const mime = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }[m[2]];
    if (!mime) throw new ApplicationError('Not found', 404, 'not_found');
    let buffer;
    try { buffer = await globalS3Storage.getDocumentBuffer(`s3://${globalS3Storage.bucket}/documents/${memberId}/avatar-${m[1]}.gz`); } catch { buffer = null; }
    if (!buffer) throw new ApplicationError('Not found', 404, 'not_found');
    res.set({ 'Content-Type': mime, 'Cache-Control': 'public, max-age=31536000, immutable' });
    res.send(buffer);
  };
  forgetWatch = async (req, res) => ok(res, await this.devices.forgetWatch(req.memberId));
  addDevice = async (req, res) => {
    if (!this.wearableService) {
      throw new ApplicationError('Wearable service unavailable', 503, 'service_unavailable');
    }
    const device = await this.wearableService.addDevice(req.memberId, req.body);
    ok(res, { device, ...device }, 201);
  };
  calibrate = async (req, res) => ok(res, await this.devices.calibrate(req.memberId, parse(idParam, req.params).id, parse(calibrateBody, req.body)));

  scanMedicine = async (req, res) => {
    // a typed name instead of a photo: look up the usual pack size
    if (!req.file && typeof req.body?.name === 'string' && req.body.name.trim()) {
      return ok(res, await this.medicineScan.packSize(req.body.name.trim(), String(req.body.dose ?? ''), String(req.body.form ?? 'tablet')));
    }
    if (!req.file?.buffer?.length) throw new ApplicationError('Attach a photo or a PDF in the "image" field', 400, 'invalid_upload');
    const type = detectFileType(req.file.buffer);
    if (!type || !(type.mime.startsWith('image/') || type.mime === 'application/pdf')) {
      throw new ApplicationError('Only JPEG, PNG, TIFF or PDF files are accepted', 415, 'unsupported_media_type');
    }
    ok(res, await this.medicineScan.scan(req.memberId, req.file.buffer, type.mime));
  };
}
