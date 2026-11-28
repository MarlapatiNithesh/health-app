import { Router } from 'express';
import { asyncHandler } from '../middleware/async-handler.js';
import { requireAuthentication } from '../middleware/authentication.js';
import { rateLimit } from '../middleware/rate-limit.js';
import { labelUpload } from '../controllers/wellbeing-controller.js';

const base = ({ jwtSecret, memberRepo, consentGate }) => {
  const router = Router();
  router.use(requireAuthentication(jwtSecret, memberRepo));
  if (consentGate) router.use(consentGate);
  return router;
};

export function createNutritionRouter(controller, access) {
  const router = base(access);
  const scanLimit = rateLimit({ keyPrefix: 'nutrition-scan', windowMs: 60_000, max: 20 });
  router.get('/', asyncHandler(controller.getDay));
  router.get('/day', asyncHandler(controller.getDay));
  router.get('/history', asyncHandler(controller.getHistory));
  router.get('/stats', asyncHandler(controller.getStats));
  router.post('/meals', asyncHandler(controller.logMeal));
  router.patch('/meals/:id', asyncHandler(controller.updateMeal));
  router.delete('/meals/:id', asyncHandler(controller.deleteMeal));
  router.post('/water', asyncHandler(controller.logWater));
  router.get('/search', asyncHandler(controller.searchFoods));
  router.post('/calculate', asyncHandler(controller.calculate));
  const acceptImage = labelUpload.fields([{ name: 'image', maxCount: 1 }, { name: 'photo', maxCount: 1 }]);
  router.post('/scan/label', scanLimit, acceptImage, asyncHandler(controller.scanLabel));
  router.post(['/scan/photo', '/scan/food', '/analyze-photo'], scanLimit, acceptImage, asyncHandler(controller.scanPhoto));
  router.post('/scan/barcode', scanLimit, asyncHandler(controller.scanBarcode));
  return router;
}

// Setup is reachable before the member has given clinical consent: it is part of signing up.
export function createSetupRouter(controller, access) {
  const router = base({ ...access, consentGate: null });
  router.get('/baseline', asyncHandler(controller.getBaseline));
  router.put('/baseline', asyncHandler(controller.saveBaseline));
  router.get('/onboarding', asyncHandler(controller.getOnboarding));
  router.post('/onboarding/complete', asyncHandler(controller.complete));
  router.get('/onboarding/handoff', asyncHandler(controller.getHandoff));
  return router;
}

export function createAlarmRouter(controller, access) {
  const router = base(access);
  router.get('/', asyncHandler(controller.get));
  router.put('/', asyncHandler(controller.update));
  return router;
}

export function createGuardianRouter(controller, access) {
  const router = base({ ...access, consentGate: null });
  router.get('/', asyncHandler(controller.get));
  router.get('/status', asyncHandler(controller.status));
  router.get('/alerts', asyncHandler(controller.alerts));
  router.post('/preview', asyncHandler(controller.preview));
  router.post('/', asyncHandler(controller.enrol));
  router.put('/triggers', asyncHandler(controller.setTriggers));
  router.patch('/:id', asyncHandler(controller.update));
  router.delete('/:id', asyncHandler(controller.remove));
  return router;
}
