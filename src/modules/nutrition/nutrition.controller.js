import { ApplicationError } from '../../errors/application-error.js';
import { detectFileType } from '../../util/file-type.js';
import { idParam, parse } from '../../validation/schemas.js';
import { saveMealPhoto } from './meal-photo.store.js';
import { ok } from '../../middleware/async-handler.js';
import {
  barcodeBody, calculateBody, dayQuery, dietPlanUpdateBody, historyQuery, mealCreateBody, mealUpdateBody, statsQuery, waterBody,
} from './nutrition.validation.js';

export class NutritionController {
  constructor(service) { this.service = service; }

  getDay = async (req, res) => ok(res, await this.service.getDay(req.memberId, parse(dayQuery, req.query).date));
  listDietPlans = async (req, res) => ok(res, await this.service.listDietPlans(req.memberId));
  saveDietPlan = async (req, res) => ok(res, await this.service.saveDietPlan(req.memberId, parse(dietPlanUpdateBody, req.body)));
  getHistory = async (req, res) => ok(res, await this.service.getHistory(req.memberId, parse(historyQuery, req.query).days));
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
    if (file) {
      const result = await this.service.scanPhoto(req.memberId, file.buffer, type.mime, hint);
      // keep the photo with the estimate so the meal can be logged with its picture
      const photoUrl = result?.status === 'needs_review' ? await saveMealPhoto(file.buffer) : null;
      return ok(res, photoUrl ? { ...result, photoUrl } : result);
    }
    if (hint) return ok(res, await this.service.analyzeDishText(req.memberId, hint));
    throw new ApplicationError('Attach a meal photo in the "image" field', 400, 'invalid_upload');
  };
}
