import { asyncHandler } from '../../middleware/async-handler.js';
import { createAuthedRouter } from '../../middleware/feature-access.js';

/** The care team: doctors, family and carers the member can contact. */
export function createContactRouter(controller, access) {
  const router = createAuthedRouter(access);
  router.get('/', asyncHandler(controller.list));
  router.post('/', asyncHandler(controller.create));
  router.delete('/:id', asyncHandler(controller.remove));
  return router;
}
