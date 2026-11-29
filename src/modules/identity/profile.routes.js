import { Router } from 'express';
import { asyncHandler } from '../../middleware/async-handler.js';
import { requireAuthentication } from '../../middleware/authentication.js';
import { rateLimit } from '../../middleware/rate-limit.js';
import { photoUpload } from '../../middleware/feature-access.js';

/**
 * Profile hub, history, dossier, analytics, app settings, FHIR export, devices and "add medicine by photo".
 * Mounted under /v1/me. Identity and settings work without clinical consent; anything that reads health data needs it.
 */
export function createProfileRouter(controller, { jwtSecret, memberRepo, consentGate }) {
  const router = Router();
  const auth = requireAuthentication(jwtSecret, memberRepo);
  const clinical = [auth, consentGate];
  const scanLimit = rateLimit({ keyPrefix: 'medicine-scan', windowMs: 60_000, max: 20 });
  const exportLimit = rateLimit({ keyPrefix: 'fhir-export', windowMs: 60_000, max: 5 });

  router.get('/identity', auth, asyncHandler(controller.getHub));
  router.patch('/identity', auth, asyncHandler(controller.saveIdentity));

  router.get('/history', ...clinical, asyncHandler(controller.listHistory));
  router.post('/history', ...clinical, asyncHandler(controller.addHistory));
  router.delete('/history/:id', ...clinical, asyncHandler(controller.removeHistory));

  router.get('/dossier', ...clinical, asyncHandler(controller.getDossier));
  router.get('/analytics', ...clinical, asyncHandler(controller.getAnalytics));

  router.get('/analytics/export.pdf', ...clinical, exportLimit, asyncHandler(controller.analyticsPdf));
  router.get('/dossier/export.pdf', ...clinical, exportLimit, asyncHandler(controller.dossierPdf));

  router.get('/app-settings', auth, asyncHandler(controller.getSettings));
  router.put('/app-settings', auth, asyncHandler(controller.updateSettings));
  router.get('/export/fhir', ...clinical, exportLimit, asyncHandler(controller.exportFhir));

  router.post('/avatar', auth, photoUpload.single('image'), asyncHandler(controller.uploadAvatar));
  router.get('/devices', auth, asyncHandler(controller.listDevices));
  router.post('/devices', auth, asyncHandler(controller.addDevice));
  router.put('/devices/watch', auth, asyncHandler(controller.saveWatch));
  router.delete('/devices/watch', auth, asyncHandler(controller.forgetWatch));
  router.post('/devices/:id/calibrate', auth, asyncHandler(controller.calibrate));

  router.post('/medicine-scan', ...clinical, scanLimit, photoUpload.single('image'), asyncHandler(controller.scanMedicine));
  return router;
}
