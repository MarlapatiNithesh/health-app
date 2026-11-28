import multer from 'multer';
import { ApplicationError } from '../../errors/application-error.js';
import { detectFileType } from '../../util/file-type.js';
import { historyDaysQuery, idParam, parse } from '../../validation/schemas.js';
import { clampInt } from '../../util/paging.js';
import {
  alarmSettingsBody, barcodeBody, baselineBody, dayQuery, guardianBody, guardianTriggersBody, guardianUpdateBody,
  calculateBody, mealCreateBody, mealUpdateBody, statsQuery, waterBody,
} from './nutrition.validation.js';

export const labelUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

const ok = (res, body, status = 200) => res.status(status).json({ status: 'ok', ...body });

export class NutritionController {
  constructor(service) { this.service = service; }

  getDay = async (req, res) => ok(res, await this.service.getDay(req.memberId, parse(dayQuery, req.query).date));
  getHistory = async (req, res) => ok(res, await this.service.getHistory(req.memberId, parse(historyDaysQuery, req.query).days));
  getStats = async (req, res) => ok(res, await this.service.getStats(req.memberId, parse(statsQuery, req.query).days));
  logMeal = async (req, res) => ok(res, await this.service.logMeal(req.memberId, parse(mealCreateBody, req.body)), 201);
  updateMeal = async (req, res) => ok(res, await this.service.updateMeal(req.memberId, parse(idParam, req.params).id, parse(mealUpdateBody, req.body)));
  deleteMeal = async (req, res) => ok(res, await this.service.deleteMeal(req.memberId, parse(idParam, req.params).id));
  logWater = async (req, res) => ok(res, await this.service.logWater(req.memberId, parse(waterBody, req.body)), 201);
  scanBarcode = async (req, res) => ok(res, await this.service.scanBarcode(req.memberId, parse(barcodeBody, req.body).code));
  calculate = async (req, res) => ok(res, await this.service.calculate(req.memberId, parse(calculateBody, req.body).foods));
  searchFoods = async (req, res) => ok(res, await this.service.searchFoods(req.memberId, req.query?.q || ''));

  #imageUpload(req) {
    const file = req.file || req.files?.image?.[0] || req.files?.photo?.[0];
    if (!file?.buffer?.length) return { file: null, type: null };
    const type = detectFileType(file.buffer);
    if (!type || !type.mime.startsWith('image/')) throw new ApplicationError('Only JPEG, PNG or TIFF photos are accepted', 415, 'unsupported_media_type');
    return { file, type };
  }

  scanLabel = async (req, res) => {
    const { file } = this.#imageUpload(req);
    if (!file) throw new ApplicationError('Attach a photo in the "image" field', 400, 'invalid_upload');
    ok(res, await this.service.scanLabel(req.memberId, file.buffer));
  };

  // A meal photo (optionally with a short description). With no photo, the description alone is estimated.
  scanPhoto = async (req, res) => {
    const { file, type } = this.#imageUpload(req);
    const hint = typeof req.body?.dishHint === 'string' ? req.body.dishHint.trim().slice(0, 300) : '';
    if (file) return ok(res, await this.service.scanPhoto(req.memberId, file.buffer, type.mime, hint));
    if (hint) return ok(res, await this.service.analyzeDishText(req.memberId, hint));
    throw new ApplicationError('Attach a meal photo in the "image" field', 400, 'invalid_upload');
  };
}

export class SetupController {
  constructor(baselineService) { this.service = baselineService; }

  getBaseline = async (req, res) => ok(res, await this.service.getBaseline(req.memberId));
  saveBaseline = async (req, res) => ok(res, await this.service.saveBaseline(req.memberId, parse(baselineBody, req.body)));
  getOnboarding = async (req, res) => ok(res, { onboarding: await this.service.getOnboarding(req.memberId) });
  complete = async (req, res) => ok(res, await this.service.complete(req.memberId));
  getHandoff = async (req, res) => ok(res, { handoff: await this.service.getHandoff(req.memberId) });
}

export class AlarmController {
  constructor(service) { this.service = service; }

  get = async (req, res) => ok(res, { alarms: await this.service.get(req.memberId) });
  update = async (req, res) => ok(res, { alarms: await this.service.update(req.memberId, parse(alarmSettingsBody, req.body)) });
}

export class GuardianController {
  constructor(service) { this.service = service; }

  get = async (req, res) => ok(res, await this.service.get(req.memberId));
  status = async (req, res) => ok(res, await this.service.getStatus(req.memberId));
  preview = async (req, res) => ok(res, { preview: await this.service.preview(req.memberId) });
  alerts = async (req, res) => ok(res, await this.service.listAlerts(req.memberId, clampInt(req.query.limit, { min: 1, max: 50, fallback: 20 })));
  enrol = async (req, res) => ok(res, await this.service.enrol(req.memberId, parse(guardianBody, req.body)), 201);
  update = async (req, res) => ok(res, await this.service.update(req.memberId, parse(idParam, req.params).id, parse(guardianUpdateBody, req.body)));
  remove = async (req, res) => ok(res, await this.service.remove(req.memberId, parse(idParam, req.params).id));
  setTriggers = async (req, res) => ok(res, await this.service.setTriggers(req.memberId, parse(guardianTriggersBody, req.body)));
}
