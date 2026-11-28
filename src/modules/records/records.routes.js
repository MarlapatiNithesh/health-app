import { Router } from 'express';
import { asyncHandler } from '../../middleware/async-handler.js';
import { requireAuthentication } from '../../middleware/authentication.js';
import { rateLimit } from '../../middleware/rate-limit.js';

export function createRecordsRouter(controller, { jwtSecret, memberRepo, consentGate }) {
  const router = Router();
  router.use(requireAuthentication(jwtSecret, memberRepo), consentGate);

  router.get('/', asyncHandler(controller.getOverview));
  router.get('/reports/latest', asyncHandler(controller.getLatestReport));
  router.get('/reports/:id', asyncHandler(controller.getReport));
  router.get('/conditions', asyncHandler(controller.getConditions));
  router.get('/medications', asyncHandler(controller.getMedications));
  router.get('/timeline', asyncHandler(controller.getTimeline));
  router.get('/summary', asyncHandler(controller.getSummary));
  router.get('/search', asyncHandler(controller.search));
  router.post('/ask', asyncHandler(controller.ask));
  router.get('/documents/:id/file', asyncHandler(controller.getOriginalFile));

  const shareLimit = rateLimit({ keyPrefix: 'share', windowMs: 3_600_000, max: 20 });
  router.post('/handoff/preview', asyncHandler(controller.previewHandoff));
  router.post('/shares', shareLimit, asyncHandler(controller.createShares));
  router.get('/shares', asyncHandler(controller.listShares));
  router.delete('/shares/:id', asyncHandler(controller.revokeShare));

  return router;
}

export function createSharedRouter(controller) {
  const router = Router();
  const openLimit = rateLimit({ keyPrefix: 'shared-open', windowMs: 60_000, max: 30 });
  router.get('/:token', openLimit, asyncHandler(controller.resolveShared));
  return router;
}
