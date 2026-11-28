import { Router } from 'express';
import { asyncHandler } from '../../middleware/async-handler.js';
import { requireAuthentication } from '../../middleware/authentication.js';

export function createDashboardRouter(homeController, jwtSecret, memberRepo = null) {
  const router = Router();
  router.use(requireAuthentication(jwtSecret, memberRepo));

  router.get('/today', asyncHandler(homeController.getToday));
  router.patch('/today/tasks/:taskId', asyncHandler(homeController.markTask));

  return router;
}
