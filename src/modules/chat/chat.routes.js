import { Router } from 'express';
import multer from 'multer';
import { requireAuthentication } from '../../middleware/authentication.js';
import { logger } from '../../logger.js';

function tagLogger(tag) {
  return (req, _res, next) => {
    logger.info(`[${tag}] ${req.method} ${req.baseUrl || ''}${req.path}`, {
      memberId: req.memberId,
      params: req.params,
    });
    next();
  };
}

export function createChatRouter({
  jwtSecret,
  memberRepo = null,
  orchestratorController,
  authMiddleware = null,
  consentMiddleware = null,
}) {
  const router = Router();
  const auth = authMiddleware || requireAuthentication(jwtSecret, memberRepo);
  const consent = consentMiddleware || ((req, res, next) => next());

  router.post(
    '/chat',
    auth,
    consent,
    tagLogger('TAG: CLINICAL_TRIAGE_AI'),
    orchestratorController.chat
  );

  // any file the person wants to talk about (photo, PDF, text...), up to 15 MB
  const attachmentUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
  router.post('/chat/attachment', auth, consent, tagLogger('TAG: CLINICAL_TRIAGE_AI'), attachmentUpload.single('file'), orchestratorController.chatAttachment);

  router.post(
    '/rag',
    auth,
    consent,
    tagLogger('TAG: CLINICAL_TRIAGE_AI'),
    orchestratorController.ragQuery
  );

  router.post(
    '/rules/validate',
    auth,
    consent,
    tagLogger('TAG: CLINICAL_TRIAGE_AI'),
    orchestratorController.validateDrug
  );

  router.post(
    '/chat/feedback',
    auth,
    tagLogger('TAG: CLINICAL_TRIAGE_AI'),
    orchestratorController.submitFeedback
  );

  router.post(
    '/chat/summarize',
    auth,
    tagLogger('TAG: CLINICAL_TRIAGE_AI'),
    orchestratorController.summarizeSession
  );

  return router;
}
