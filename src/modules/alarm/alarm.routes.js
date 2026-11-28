import { asyncHandler } from '../../middleware/async-handler.js';
import { createAuthedRouter } from '../../middleware/feature-access.js';

export function createAlarmRouter(controller, access) {
  const router = createAuthedRouter(access);
  router.get('/', asyncHandler(controller.get));
  router.put('/', asyncHandler(controller.update));
  return router;
}
