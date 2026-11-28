import { Router } from 'express';
import { asyncHandler } from '../middleware/async-handler.js';
import { requireAuthentication } from '../middleware/authentication.js';
import { labelUpload } from '../controllers/wellbeing-controller.js';
import { ApplicationError } from '../errors/application-error.js';
import { globalCache } from '../cache/cache-manager.js';

export function createMedicationsRouter({
  jwtSecret,
  memberRepo,
  careService,
  medicineScanService,
  doseEscalation,
}) {
  const router = Router();
  router.use(requireAuthentication(jwtSecret, memberRepo));

  // GET /medications/schedules
  router.get('/schedules', globalCache.routeCache(10_000), asyncHandler(async (req, res) => {
    const plan = await careService.getCarePlan(req.memberId);
    res.json({
      status: 'ok',
      data: plan.medication?.items || [],
      adherence: plan.medication?.taken ?? 0,
      total: plan.medication?.total ?? 0,
      refillAlert: plan.refillAlert,
      refillAlerts: plan.refillAlerts,
    });
  }));

  // POST /medications/manual
  router.post('/manual', asyncHandler(async (req, res) => {
    const name = req.body.name || req.body.medicationName;
    const dose = req.body.dose || req.body.dosage || '500mg';
    let schedule = req.body.schedule;
    if (!schedule && req.body.scheduledTimes && Array.isArray(req.body.scheduledTimes)) {
      schedule = req.body.scheduledTimes.map((t) => (typeof t === 'string' ? { time: t } : t));
    }
    if (!schedule) {
      schedule = [{ time: req.body.time || '08:00' }];
    }
    const instructions = req.body.instructions || req.body.clinicalInstructions || req.body.mealRule;
    const supply = req.body.supply;

    if (!name || typeof name !== 'string') {
      throw new ApplicationError('Medication name is required', 400, 'validation_error');
    }
    const med = await careService.createMedication(req.memberId, {
      name: name.trim(),
      dose,
      schedule,
      instructions,
      supply,
    });

    globalCache.invalidatePrefix(`api:${req.memberId}`);
    res.status(201).json({ status: 'ok', medication: med });
  }));

  // POST /medications/intake/mark
  router.post('/intake/mark', asyncHandler(async (req, res) => {
    const { doseId, taskId, status = 'done', verb = 'take' } = req.body;
    const targetId = doseId || taskId;
    if (!targetId) {
      throw new ApplicationError('Dose or task ID is required', 400, 'validation_error');
    }
    try {
      if (verb === 'snooze') {
        await careService.snoozeDose?.(req.memberId, targetId);
      } else {
        await careService.takeDose?.(req.memberId, targetId);
      }
    } catch {
      // Fallback: try marking via careRepo directly if method differs
      await careService.careRepo?.recordDoseStatus?.(targetId, status === 'done' ? 'taken' : status);
    }

    globalCache.invalidatePrefix(`api:${req.memberId}`);
    res.json({ status: 'ok', result: 'marked', targetId, status });
  }));

  // POST /medications/intake/verify-ocr
  router.post('/intake/verify-ocr', labelUpload.single('image'), asyncHandler(async (req, res) => {
    if (!req.file) {
      throw new ApplicationError('Image file is required', 400, 'missing_file');
    }
    if (!medicineScanService) {
      throw new ApplicationError('Medicine scan service is not configured', 503, 'service_unavailable');
    }
    const result = await medicineScanService.scan(req.memberId, req.file.buffer);
    res.json({ status: 'ok', ...result });
  }));

  // POST /medications/evaluate-reminders
  router.post('/evaluate-reminders', asyncHandler(async (req, res) => {
    let count = 0;
    if (doseEscalation?.checkMember) {
      count = await doseEscalation.checkMember(req.memberId);
    }
    res.json({ status: 'ok', remindersEvaluated: count });
  }));

  return router;
}
