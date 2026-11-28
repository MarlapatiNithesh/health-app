import { Router } from 'express';
import { asyncHandler } from '../../middleware/async-handler.js';
import { requireAuthentication } from '../../middleware/authentication.js';

export function createHealthRouter(controller, jwtSecret) {
  const router = Router();

  router.use(requireAuthentication(jwtSecret));

  router.get('/daily-summary', asyncHandler((request, response) =>
    controller.getDailySummary(request, response)));

  router.get('/phone-health/connection', asyncHandler((request, response) =>
    controller.getPhoneHealthConnection(request, response)));

  router.put('/phone-health/connection', asyncHandler((request, response) =>
    controller.updatePhoneHealthConnection(request, response)));

  router.post(['/phone-health/sync', '/sync'], asyncHandler((request, response) =>
    controller.syncPhoneHealth(request, response)));

  router.post('/health/manual', asyncHandler((request, response) =>
    controller.logManualHealth(request, response)));

  return router;
}

export default createHealthRouter;
