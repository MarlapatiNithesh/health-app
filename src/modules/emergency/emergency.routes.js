import { Router } from 'express';
import { asyncHandler } from '../../middleware/async-handler.js';
import { requireAuthentication } from '../../middleware/authentication.js';
import { rateLimit } from '../../middleware/rate-limit.js';

// Emergency access is deliberately NOT behind the clinical consent gate: a
// patient in distress must always be able to raise an alert and see their own
// medical ID, whatever consent state they are in.
export function createEmergencyRouter(controller, { jwtSecret, memberRepo }) {
  const router = Router();
  router.use(requireAuthentication(jwtSecret, memberRepo));

  const alertLimit = rateLimit({ keyPrefix: 'emergency-alert', windowMs: 60_000, max: 10 });

  router.get('/', asyncHandler(controller.getOverview));
  router.post('/alerts', alertLimit, asyncHandler(controller.createAlert));
  router.get('/alerts', asyncHandler(controller.listAlerts));

  return router;
}
