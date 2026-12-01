import { asyncHandler } from '../../middleware/async-handler.js';
import { createAuthedRouter } from '../../middleware/feature-access.js';

export function createGuardianRouter(controller, access) {
  const router = createAuthedRouter({ ...access, consentGate: null });
  router.get('/', asyncHandler(controller.get));
  router.get('/status', asyncHandler(controller.status));
  router.get('/alerts', asyncHandler(controller.alerts));
  router.get('/refill-requests', asyncHandler(controller.listRefills));
  router.post('/refill-dispatch', asyncHandler(controller.dispatchRefill));
  router.get('/watching', asyncHandler(controller.watching));
  router.post('/watching/:patientId/refill', asyncHandler(controller.startWatchingRefill));
  router.post('/preview', asyncHandler(controller.preview));
  router.post('/', asyncHandler(controller.enrol));
  router.put('/triggers', asyncHandler(controller.setTriggers));
  router.patch('/:id', asyncHandler(controller.update));
  router.delete('/:id', asyncHandler(controller.remove));
  return router;
}
