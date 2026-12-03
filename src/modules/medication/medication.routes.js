import { Router } from 'express';
import { asyncHandler } from '../../middleware/async-handler.js';
import { requireAuthentication } from '../../middleware/authentication.js';

export function createMedicationRouter(controller, { jwtSecret, memberRepo, consentGate }) {
  const router = Router();
  router.use(requireAuthentication(jwtSecret, memberRepo), consentGate);

  router.get('/plan', asyncHandler(controller.getPlan));
  router.get('/settings', asyncHandler(controller.getSettings));
  router.put('/settings', asyncHandler(controller.updateSettings));
  router.post('/refills', asyncHandler(controller.requestRefills));

  router.post('/doses/:id/take', asyncHandler(controller.takeDose));
  router.post('/doses/:id/snooze', asyncHandler(controller.snoozeDose));
  router.post('/doses/:id/skip', asyncHandler(controller.skipDose));

  router.post('/meals/:id/complete', asyncHandler(controller.completeMeal));
  router.post('/meals/:id/snooze', asyncHandler(controller.snoozeMeal));
  router.post('/meals/:id/skip', asyncHandler(controller.skipMeal));

  router.get('/history', asyncHandler(controller.getDoseHistory));
  router.get('/medications', asyncHandler(controller.listMedications));
  router.post('/medications', asyncHandler(controller.createMedication));
  router.get('/medications/:id/adherence', asyncHandler(controller.getMedicationAdherence));
  router.post('/medications/:id/side-effects', asyncHandler(controller.logMedicationSideEffect));
  router.patch('/medications/:id', asyncHandler(controller.updateMedication));
  router.delete('/medications/:id', asyncHandler(controller.stopMedication));
  router.post('/medications/:id/refill', asyncHandler(controller.requestRefill));
  router.post('/medications/:id/continuation', asyncHandler(controller.respondToContinuation));
  router.post('/medications/:id/renew', asyncHandler(controller.renewPrescription));


  return router;
}
