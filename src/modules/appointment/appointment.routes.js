import { asyncHandler } from '../../middleware/async-handler.js';
import { createAuthedRouter } from '../../middleware/feature-access.js';

export function createAppointmentRouter(controller, access) {
  const router = createAuthedRouter(access);
  router.get('/', asyncHandler(controller.list));
  router.post('/', asyncHandler(controller.create));
  router.patch('/:id', asyncHandler(controller.update));
  router.delete('/:id', asyncHandler(controller.cancel));
  return router;
}
