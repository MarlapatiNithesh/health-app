import { Router } from 'express';
import { asyncHandler } from '../../middleware/async-handler.js';
import { requireAuthentication } from '../../middleware/authentication.js';
import { rateLimit } from '../../middleware/rate-limit.js';

export function createVitalsRouter(controller, { jwtSecret, memberRepo, consentGate }) {
  const router = Router();
  router.use(requireAuthentication(jwtSecret, memberRepo), consentGate);

  const logLimit = rateLimit({ keyPrefix: 'vitals-log', windowMs: 60_000, max: 60 });

  router.get('/', asyncHandler(controller.getDashboard));
  router.get('/sleep', asyncHandler(controller.getSleep));
  router.get('/history', asyncHandler(controller.getHistory));
  router.get('/series', asyncHandler(controller.getSeries));
  router.get('/readings', asyncHandler(controller.listReadings));
  router.post('/readings', logLimit, asyncHandler(controller.logReading));
  router.post('/insight/accept', asyncHandler(controller.acceptInsight));

  return router;
}
