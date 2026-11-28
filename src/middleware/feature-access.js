import { Router } from 'express';
import multer from 'multer';
import { requireAuthentication } from './authentication.js';

/** A router that requires a signed-in member and, when given, the clinical-consent gate. */
export function createAuthedRouter({ jwtSecret, memberRepo, consentGate = null }) {
  const router = Router();
  router.use(requireAuthentication(jwtSecret, memberRepo));
  if (consentGate) router.use(consentGate);
  return router;
}

/** In-memory upload of one photo (labels, meals, medicine boxes), limited to 10 MB. */
export const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
