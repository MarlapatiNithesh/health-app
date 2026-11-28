import { ApplicationError } from '../../errors/application-error.js';
import { renderAnalyticsPdf, renderDossierPdf } from '../../integrations/pdf/pdf-report.js';
import { detectFileType } from '../../util/file-type.js';
import { idParam, parse } from '../../validation/schemas.js';
import {
  analyticsQuery, calibrateBody, dossierQuery, historyBody, historyQuery, identityBody, settingsPrefsBody,
} from './profile.validation.js';

const ok = (res, body, status = 200) => res.status(status).json({ status: 'ok', ...body });

export class ProfileController {
  constructor({ identity, analytics, settings, devices, medicineScan, wearableService }) {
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
  addDevice = async (req, res) => {
    if (!this.wearableService) {
      throw new ApplicationError('Wearable service unavailable', 503, 'service_unavailable');
    }
    const device = await this.wearableService.addDevice(req.memberId, req.body);
    ok(res, { device, ...device }, 201);
  };
  calibrate = async (req, res) => ok(res, await this.devices.calibrate(req.memberId, parse(idParam, req.params).id, parse(calibrateBody, req.body)));

  scanMedicine = async (req, res) => {
    if (!req.file?.buffer?.length) throw new ApplicationError('Attach a photo in the "image" field', 400, 'invalid_upload');
    const type = detectFileType(req.file.buffer);
    if (!type || !type.mime.startsWith('image/')) throw new ApplicationError('Only JPEG, PNG or TIFF photos are accepted', 415, 'unsupported_media_type');
    ok(res, await this.medicineScan.scan(req.memberId, req.file.buffer));
  };
}
