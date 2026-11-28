import { Router } from 'express';
import multer from 'multer';
import { requireAuthentication } from '../../middleware/authentication.js';
import { requireConsent } from '../../middleware/consent-gate.js';
import { globalCache } from '../../cache/cache-manager.js';
import { logger } from '../../logger.js';
import { createChatRouter } from '../chat/chat.routes.js';
import { createDocumentRouter } from '../document/document.routes.js';
import { createEncounterRouter } from '../encounter/encounter.routes.js';
import { createClinicalRouter } from '../clinical/clinical.routes.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

function tagLogger(tag) {
  return (req, _res, next) => {
    logger.info(`[${tag}] ${req.method} ${req.baseUrl || ''}${req.path}`, {
      memberId: req.memberId,
      params: req.params,
    });
    next();
  };
}

export function createMedibotRouter({
  jwtSecret,
  memberRepo,
  clinicalRepo,
  clinicalController,
  encounterController,
  documentController,
  chatController,
  orchestratorController,
}) {
  const router = Router();
  const auth = requireAuthentication(jwtSecret, memberRepo);
  const consentGate = requireConsent(clinicalRepo);
  const activeChatCtrl = chatController || orchestratorController;

  router.get(
    '/status',
    tagLogger('TAG: STATUS'),
    globalCache.routeCache(30_000),
    (_req, res) => {
      res.json({
        status: 'ok',
        architecture: 'in_process_monolith',
        runtime: 'node_esm_javascript',
        database: 'postgresql_native',
        caching: {
          l1_api_route_cache: 'active',
          l2_server_lru_cache: 'active',
          l3_db_request_coalescing: 'active',
        },
        modules: {
          patient_service: 'active',
          encounter_service: 'active',
          document_service: 'active',
          clinical_rules: 'active',
          llm_orchestrator: 'active',
        },
        timestamp: new Date().toISOString(),
      });
    }
  );

  router.get('/history', auth, consentGate, encounterController.listConversations);

  router.use(createClinicalRouter({ authMiddleware: auth, consentMiddleware: consentGate, clinicalController }));
  router.use(createEncounterRouter({ authMiddleware: auth, consentMiddleware: consentGate, encounterController }));
  router.use(createDocumentRouter({ authMiddleware: auth, consentMiddleware: consentGate, documentController, upload }));
  router.use(createChatRouter({ authMiddleware: auth, consentMiddleware: consentGate, orchestratorController: activeChatCtrl, chatController: activeChatCtrl }));

  return router;
}

export {
  createChatRouter,
  createDocumentRouter,
  createEncounterRouter,
  createClinicalRouter,
};
