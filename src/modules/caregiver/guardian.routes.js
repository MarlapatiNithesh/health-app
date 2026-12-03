import { asyncHandler } from '../../middleware/async-handler.js';
import { createAuthedRouter } from '../../middleware/feature-access.js';

export function createGuardianRouter(controller, access) {
  const router = createAuthedRouter({ ...access, consentGate: null });
  router.get('/', asyncHandler(controller.get));
  router.get('/status', asyncHandler(controller.status));
  router.get('/alerts', asyncHandler(controller.alerts));
  router.get('/refill-requests', asyncHandler(controller.listRefills));
  router.post('/refill-dispatch', asyncHandler(controller.dispatchRefill));
  router.post('/invites/accept', asyncHandler(controller.acceptInvite));

  router.get('/addresses', asyncHandler(controller.listAddresses));
  router.post('/addresses', asyncHandler(controller.addAddress));
  router.delete('/addresses/:id', asyncHandler(controller.removeAddress));

  router.get('/watching', asyncHandler(controller.watching));
  router.get('/watching/:patientId/overview', asyncHandler(controller.patientOverview));
  router.post('/watching/:patientId/refill', asyncHandler(controller.startWatchingRefill));
  router.post('/watching/:patientId/refills/:refillId/deliver', asyncHandler(controller.deliverWatchingRefill));
  router.post('/watching/:patientId/acknowledge', asyncHandler(controller.acknowledgeAlert));
  router.post('/watching/:patientId/doses/:doseId/take', asyncHandler(controller.assistedTakeDose));
  router.post('/watching/:patientId/meals/:mealTaskId/complete', asyncHandler(controller.assistedCompleteMeal));
  router.post('/watching/:patientId/addresses', asyncHandler(controller.addWatchingAddress));
  router.get('/watching/:patientId/pharmacies/nearby', asyncHandler(controller.nearbyPharmacies));
  router.post('/watching/:patientId/pharmacies', asyncHandler(controller.savePharmacy));

  router.post('/preview', asyncHandler(controller.preview));
  router.post('/', asyncHandler(controller.enrol));
  router.put('/triggers', asyncHandler(controller.setTriggers));
  router.patch('/:id', asyncHandler(controller.update));
  router.delete('/:id', asyncHandler(controller.remove));
  return router;
}
