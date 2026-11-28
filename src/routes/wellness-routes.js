import { Router } from 'express';
import { requireAuthentication } from '../middleware/authentication.js';
import { globalCache } from '../cache/cache-manager.js';

export function createWellnessRouter(controller, { jwtSecret, memberRepo }) {
  const router = Router();
  router.use(requireAuthentication(jwtSecret, memberRepo));

  router.get('/metabolic-summary', globalCache.routeCache(10_000), controller.metabolicSummary);
  router.post('/meals/log', controller.logMeal);
  router.post('/water/log', controller.logWater);
  router.post('/exercise/recalculate', controller.recalculateExercise);

  return router;
}
