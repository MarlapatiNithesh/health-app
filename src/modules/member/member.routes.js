import { Router } from 'express';
import { asyncHandler } from '../../middleware/async-handler.js';
import { requireAuthentication } from '../../middleware/authentication.js';

export function createMemberRouter(controller, jwtSecret, memberRepo = null) {
  const router = Router();

  router.use(requireAuthentication(jwtSecret, memberRepo));

  router.get('/profile', asyncHandler((request, response) =>
    controller.profile(request, response)));

  router.get('/profile/history', asyncHandler((request, response) =>
    controller.profileHistory(request, response)));

  router.get('/profile/weight-progress', asyncHandler((request, response) =>
    controller.weightProgress(request, response)));

  router.patch('/profile', asyncHandler((request, response) =>
    controller.updateProfile(request, response)));

  router.put('/goal', asyncHandler((request, response) =>
    controller.setGoal(request, response)));

  router.post('/consents', asyncHandler((request, response) =>
    controller.consent(request, response)));

  router.get('/consents/:scope', asyncHandler((request, response) =>
    controller.getConsent(request, response)));

  router.delete('/', asyncHandler((request, response) =>
    controller.deleteAccount(request, response)));

  return router;
}
