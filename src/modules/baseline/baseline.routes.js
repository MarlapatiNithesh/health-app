import { asyncHandler } from '../../middleware/async-handler.js';
import { createAuthedRouter } from '../../middleware/feature-access.js';

// Setup is reachable before the member has given clinical consent: it is part of signing up.
export function createBaselineRouter(controller, access) {
  const router = createAuthedRouter({ ...access, consentGate: null });
  router.get('/baseline', asyncHandler(controller.getBaseline));
  router.put('/baseline', asyncHandler(controller.saveBaseline));
  router.get('/onboarding', asyncHandler(controller.getOnboarding));
  router.post('/onboarding/complete', asyncHandler(controller.complete));
  router.get('/onboarding/handoff', asyncHandler(controller.getHandoff));
  return router;
}
