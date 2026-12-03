import { asyncHandler } from '../../middleware/async-handler.js';
import { createAuthedRouter, photoUpload } from '../../middleware/feature-access.js';
import { rateLimit } from '../../middleware/rate-limit.js';

export function createNutritionRouter(controller, access) {
  const router = createAuthedRouter(access);
  const scanLimit = rateLimit({ keyPrefix: 'nutrition-scan', windowMs: 60_000, max: 20 });
  const acceptImage = photoUpload.fields([{ name: 'image', maxCount: 1 }, { name: 'photo', maxCount: 1 }]);

  router.get('/', asyncHandler(controller.getDay));
  router.get('/day', asyncHandler(controller.getDay));
  router.get('/plans', asyncHandler(controller.listDietPlans));
  router.put('/plan', asyncHandler(controller.saveDietPlan));
  router.get('/history', asyncHandler(controller.getHistory));
  router.get('/stats', asyncHandler(controller.getStats));
  router.post('/meals', asyncHandler(controller.logMeal));
  router.patch('/meals/:id', asyncHandler(controller.updateMeal));
  router.delete('/meals/:id', asyncHandler(controller.deleteMeal));
  router.post('/water', asyncHandler(controller.logWater));
  router.get('/search', asyncHandler(controller.searchFoods));
  router.post('/calculate', asyncHandler(controller.calculate));
  router.post('/scan/label', scanLimit, acceptImage, asyncHandler(controller.scanLabel));
  router.post('/scan/photo', scanLimit, acceptImage, asyncHandler(controller.scanPhoto));
  router.post('/scan/barcode', scanLimit, asyncHandler(controller.scanBarcode));
  return router;
}
