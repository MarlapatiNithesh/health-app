import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config/env.js';
import { createDatabasePool, pingDatabase } from './database/pool.js';
import { createRepositories } from './composition/repositories.js';
import { HealthService } from './modules/health/health.service.js';
import { MemberService } from './modules/member/member.service.js';
import { WearableService } from './modules/wearable/wearable.service.js';
import { WebhookService } from './modules/webhook/webhook.service.js';
import { HealthController } from './modules/health/health.controller.js';
import { MemberController } from './modules/member/member.controller.js';
import { WearableController } from './modules/wearable/wearable.controller.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { createMemberRouter } from './modules/member/member.routes.js';
import { createWearableRouter } from './modules/wearable/wearable.routes.js';
import { createWebhookRouter } from './modules/webhook/webhook.routes.js';
import { OpenWearablesClient } from './integrations/health/open-wearables.client.js';
import { ApplicationError } from './errors/application-error.js';
import { requestContext } from './middleware/request-context.js';
import { logger } from './logger.js';
import { globalCache } from './cache/cache-manager.js';
import { AuthRepository } from './modules/auth/auth.repository.js';
import { AuthService } from './modules/auth/auth.service.js';
import { EmailService } from './integrations/email/email.service.js';
import { OAuth2Service } from './integrations/oauth2/oauth2.service.js';
import { loadBrevoConfig } from './integrations/email/brevo.config.js';
import { loadOAuth2Client } from './integrations/oauth2/oauth2.client.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { CareRepository } from './modules/medication/medication.repository.js';
import { NutritionRepository } from './modules/nutrition/nutrition.repository.js';
import { AlarmRepository } from './modules/alarm/alarm.repository.js';
import { NutritionService } from './modules/nutrition/nutrition.service.js';
import { BaselineService } from './modules/baseline/baseline.service.js';
import { AlarmService } from './modules/alarm/alarm.service.js';
import { GuardianService } from './modules/caregiver/guardian.service.js';
import { NutritionController, SetupController, AlarmController, GuardianController } from './modules/nutrition/wellbeing.controller.js';
import { createNutritionRouter, createSetupRouter, createAlarmRouter, createGuardianRouter } from './modules/nutrition/wellbeing.routes.js';
import { WellnessService } from './modules/wellness/wellness.service.js';
import { WellnessRepository } from './modules/wellness/wellness.repository.js';
import { recognizeImageText } from './util/ocr.js';
import { FoodVisionClient } from './integrations/ai/food-vision.client.js';
import { UsdaFoodDatabase } from './integrations/food/usda.client.js';
import { GuardianAlertService } from './modules/caregiver/guardian-alert.service.js';
import { IdentityRepository } from './modules/identity/identity.repository.js';
import { IdentityService } from './modules/identity/identity.service.js';
import { AnalyticsService } from './modules/analytics/analytics.service.js';
import { AnalyticsRepository } from './modules/analytics/analytics.repository.js';
import { SettingsService } from './modules/settings/settings.service.js';
import { DeviceService } from './modules/device/device.service.js';
import { DeviceRepository } from './modules/device/device.repository.js';
import { MedicineScanService } from './modules/medicine-scan/medicine-scan.service.js';
import { ProfileController } from './modules/identity/profile.controller.js';
import { createProfileRouter } from './modules/identity/profile.routes.js';
import { RecordsRepository } from './modules/records/records.repository.js';
import { ShareRepository } from './modules/share/share.repository.js';
import { VitalsRepository } from './modules/vitals/vitals.repository.js';
import { EmergencyRepository } from './modules/emergency/emergency.repository.js';
import { CareSettingsService } from './modules/settings/care-settings.service.js';
import { VitalsService } from './modules/vitals/vitals.service.js';
import { EmergencyService } from './modules/emergency/emergency.service.js';
import { DoseEscalationService } from './modules/caregiver/dose-escalation.service.js';
import { DoseEscalationWorker } from './modules/caregiver/dose-escalation.worker.js';
import { VitalsController } from './modules/vitals/vitals.controller.js';
import { EmergencyController } from './modules/emergency/emergency.controller.js';
import { createVitalsRouter } from './modules/vitals/vitals.routes.js';
import { createEmergencyRouter } from './modules/emergency/emergency.routes.js';
import { CareService } from './modules/medication/medication.service.js';
import { RecordsService } from './modules/records/records.service.js';
import { ShareService } from './modules/share/share.service.js';
import { HomeService } from './modules/dashboard/dashboard.service.js';
import { CareController } from './modules/medication/medication.controller.js';
import { RecordsController } from './modules/records/records.controller.js';
import { HomeController } from './modules/dashboard/dashboard.controller.js';
import { createHomeRouter } from './modules/dashboard/dashboard.routes.js';
import { createCareRouter } from './modules/medication/medication.routes.js';
import { createRecordsRouter, createSharedRouter } from './modules/records/records.routes.js';
import { requireConsent } from './middleware/consent-gate.js';
import { cors, rejectUnsafeInput, securityHeaders } from './middleware/http-safety.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import {
  createMedibotRouter,
  createChatRouter,
  createDocumentRouter,
  createEncounterRouter,
  createClinicalRouter,
} from './modules/medibot/medibot.routes.js';
import { ClinicalRecordRepository, EncounterRepository, DocumentRepository } from './composition/repositories.js';
import { ClinicalController } from './modules/clinical/clinical.controller.js';
import { EncounterController } from './modules/encounter/encounter.controller.js';
import { DocumentController } from './modules/document/document.controller.js';
import { ChatController, OrchestratorController } from './modules/chat/chat.controller.js';
import { ClinicalService, ClinicalRulesService } from './modules/clinical/clinical.service.js';
import { DocumentService, DocumentProcessorService } from './modules/document/document.service.js';
import { LLMService } from './integrations/ai/llm.service.js';
import { ChatService, ClinicalOrchestratorService } from './modules/chat/chat.service.js';
import { setupSwaggerDocs } from './docs/openapi.js';
import { createAppContainer } from './composition/app-container.js';
import { NotificationRepository } from './modules/notification/notification.repository.js';
import {
  NotificationService,
} from './modules/notification/notification.service.js';
import { NotificationController } from './modules/notification/notification.controller.js';
import { createNotificationRouter } from './modules/notification/notification.routes.js';
import { NotificationSchedulerWorker } from './modules/notification/notification.worker.js';

/**
 * Bad client input that only the database notices (malformed id, number out of range, impossible date,
 * value too long, broken reference) is the client's mistake, not a server failure. Outages are not mapped.
 */
function databaseError(error) {
  const code = typeof error?.code === 'string' && error.code.length === 5 ? error.code : null;
  if (!code) return null;
  if (code === '23505') return new ApplicationError('This already exists', 409, 'conflict');
  if (code === '23503') return new ApplicationError('A referenced item does not exist', 422, 'invalid_reference');
  if (code.startsWith('22') || code === '23502' || code === '23514') return new ApplicationError('Invalid input', 422, 'invalid_input');
  return null;
}

/** Known app errors pass through; framework/parser errors become generic, coded responses so nothing internal is echoed. */
function toApplicationError(error) {
  if (error instanceof ApplicationError || error?.name === 'ApplicationError') return error;
  switch (error?.type) {
    case 'entity.parse.failed': return new ApplicationError('Request body must be valid JSON', 400, 'invalid_json');
    case 'entity.too.large': return new ApplicationError('Request body is too large', 413, 'payload_too_large');
    case 'encoding.unsupported':
    case 'charset.unsupported': return new ApplicationError('Unsupported encoding', 415, 'unsupported_encoding');
    default:
  }
  // multer forwards busboy's plain parser errors (broken boundaries, malformed part headers, ...)
  const MULTIPART_PARSE_ERROR = /^(Malformed part header|Malformed urlencoded form|Unexpected end of form|Multipart: |Part terminated early|Missing Content-Type|Unexpected end of file)/i;
  if (error instanceof Error && MULTIPART_PARSE_ERROR.test(error.message)) {
    return new ApplicationError('Invalid file upload', 400, 'invalid_upload');
  }
  if (error?.name === 'MulterError') {
    return error.code === 'LIMIT_FILE_SIZE'
      ? new ApplicationError('File is too large', 413, 'file_too_large')
      : new ApplicationError('Invalid file upload', 400, 'invalid_upload');
  }
  const fromDatabase = databaseError(error);
  if (fromDatabase) return fromDatabase;
  if (error instanceof SyntaxError && error.status === 400) return new ApplicationError('Request body must be valid JSON', 400, 'invalid_json');
  if (typeof error?.status === 'number' && error.status >= 400 && error.status < 500) {
    return new ApplicationError('Bad request', error.status, 'bad_request');
  }
  return new ApplicationError('Unexpected server error', 500, 'internal_error');
}

export function createApp(config = loadConfig()) {
  if (!config.jwtSecret) throw new Error('JWT_SECRET is required');

  const pool = config.pool ?? (config.databaseUrl ? createDatabasePool(config.databaseUrl) : null);
  const repositories = config.repositories ?? (pool ? createRepositories(pool) : null);

  if (!repositories) {
    throw new Error('DATABASE_URL or pre-configured repositories are required to create the app.');
  }

  const {
    memberRepo,
    wearableRepo,
    healthSampleRepo,
    timeseriesRepo = repositories.timeseriesRepo ?? null,
    syncLogRepo = repositories.syncLogRepo ?? null,
    openWearablesRepo = repositories.owRepo ?? null,
  } = repositories;

  const openWearablesClient = config.openWearablesClient ?? new OpenWearablesClient({
    baseUrl: config.openWearablesBaseUrl,
    apiKey: config.openWearablesApiKey,
  });

  const healthService = new HealthService(
    { healthSampleRepo, memberRepo, wearableRepo, openWearablesRepo },
    { batchLimit: config.healthBatchLimit },
  );
  const memberService = new MemberService(memberRepo, config.jwtSecret, openWearablesClient);

  const container = config.container ?? createAppContainer({
    ...config,
    pool,
    repositories,
    jwtSecret: config.jwtSecret,
    uploadDir: config.uploadDir || process.env.UPLOAD_DIR || './uploads/documents',
    healthBatchLimit: config.healthBatchLimit,
    openWearablesRepo,
  });

  const clinicalRepo = config.clinicalRepo ?? container.resolve('clinicalRepo');

  // ── Email / password + OAuth auth ──────────────────────────────
  const brevo = loadBrevoConfig();
  const emailService = config.emailService ?? new EmailService({
    apiKey:      brevo.apiKey,
    senderEmail: brevo.senderEmail,
    senderName:  brevo.senderName,
    baseUrl:     brevo.baseUrl,
    appUrl:      config.appUrl,
    supportEmail: config.supportEmail,
  });
  const oauth2Service = config.oauth2Service ?? new OAuth2Service(config.oauth2Client ?? loadOAuth2Client());
  const authRepo = new AuthRepository(pool);
  const authService = new AuthService(authRepo, config.jwtSecret, {
    onTermsAccepted: (memberId) => clinicalRepo.setConsent(memberId, 'global', true),
    emailService,
    oauth2Service,
    accessTtlSeconds:  config.accessTtlSeconds,
    refreshTtlSeconds: config.refreshTtlSeconds,
    isProduction:      config.isProduction,
    googleClientId:    config.googleClientId,
    facebookAppId:     config.facebookAppId,
    facebookAppSecret: config.facebookAppSecret,
  });
  const authController = new AuthController(authService);
  const wearableService = new WearableService(wearableRepo, memberRepo, openWearablesClient, openWearablesRepo);

  const webhookService = new WebhookService(pool, {
    memberRepo,
    wearableRepo,
    syncLogRepo,
    timeseriesRepo,
    openWearablesClient,
    wearableService,
  });

  const healthController = new HealthController(healthService, {
    openWearablesClient,
    memberRepo,
    openWearablesRepo,
    wearableRepo,
    webhookService,
  });
  const memberController = new MemberController(memberService);
  const wearableController = new WearableController(wearableService);

  const app = express();

  app.disable('x-powered-by');
  // Only trust X-Forwarded-For when explicitly configured; otherwise any client
  // could spoof its IP and walk around every per-IP rate limit.
  app.set('trust proxy', config.trustProxy ?? false);

  app.use(securityHeaders);
  app.use(cors({ allowedOrigins: config.corsOrigins, isProduction: config.isProduction }));

  app.use(requestContext);
  app.use(express.json({
    limit: '1mb',
    verify: (request, _response, buffer) => { request.rawBody = buffer; },
  }));
  app.use(rejectUnsafeInput);

  // Public liveness probe: registered before the authenticated routers that are also mounted under /health.
  app.get(['/health', '/v1/health'], async (_request, response) => {
    try {
      if (pool) await pingDatabase(pool);
      response.json({ status: 'ok', database: 'ok' });
    } catch {
      response.status(503).json({ status: 'degraded', database: 'unavailable' });
    }
  });


  // Automatic per-member GET cache invalidation after successful mutations
  app.use((req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      res.on('finish', () => {
        if (req.memberId && res.statusCode >= 200 && res.statusCode < 400) {
          globalCache.invalidatePrefix(`api:${req.memberId}`);
        }
      });
    }
    next();
  });

  // ── Auth routes ──────────────────────────────────────────────────
  const authRouter = createAuthRouter(authController, { jwtSecret: config.jwtSecret, memberRepo });
  app.use('/auth',    authRouter);
  app.use('/v1/auth', authRouter);

  // ── Phone OTP Auth routes ─────────────────────────────────────────

  app.use('/v1/me', createMemberRouter(memberController, config.jwtSecret, memberRepo));
  app.use('/v1/me', createHealthRouter(healthController, config.jwtSecret));
  app.use('/health', createHealthRouter(healthController, config.jwtSecret));

  const wearableRouter = createWearableRouter(wearableController, config.jwtSecret);
  app.use('/v1/me/wearables', wearableRouter);
  app.use('/v1/wearables', wearableRouter);
  app.use('/api/wearables', wearableRouter);
  app.use('/wearables', wearableRouter);

  if (config.webhookSecret) {
    const webhookRouter = createWebhookRouter(healthController, config.webhookSecret);
    app.use('/api/webhooks', webhookRouter);
    app.use('/v1/webhooks', webhookRouter);
    app.use('/api/v1', webhookRouter);
    logger.info('Webhook routes registered');
  }


  const clinicalController = config.clinicalController ?? container.resolve('clinicalController');
  const encounterController = config.encounterController ?? container.resolve('encounterController');
  const documentController = config.documentController ?? container.resolve('documentController');
  const orchestratorController = config.orchestratorController ?? container.resolve('orchestratorController');

  // ── Today, Care plan, Health records, Vitals and Emergency ───────
  const careRepo = new CareRepository(pool);
  const shareRepo = new ShareRepository(pool);
  const recordsRepo = new RecordsRepository(pool);
  const vitalsRepo = new VitalsRepository(pool);
  const emergencyRepo = new EmergencyRepository(pool);
  const notificationRepoForCare = repositories.notificationRepo ?? null;

  const settingsService = new CareSettingsService({ memberRepo, recordsRepo, shareRepo });
  const careService = new CareService({
    careRepo,
    memberRepo,
    shareRepo,
    clinicalService: container.resolve('clinicalService'),
    settingsService,
    notificationRepo: notificationRepoForCare,
    now: config.now,
  });
  const recordsService = new RecordsService({
    recordsRepo, careRepo, memberRepo, shareRepo, timeseriesRepo: vitalsRepo, now: config.now,
  });
  const shareService = new ShareService({
    shareRepo,
    recordsService,
    memberRepo,
    emailService,
    appUrl: config.appUrl,
    isProduction: config.isProduction,
    now: config.now,
  });
  const vitalsService = new VitalsService({ vitalsRepo, careRepo, settingsService, now: config.now });
  const emergencyService = new EmergencyService({
    emergencyRepo, settingsService, shareRepo, careRepo, recordsRepo, vitalsRepo, emailService, now: config.now,
  });
  const recordsController = new RecordsController({
    recordsService, shareService, documentService: container.resolve('documentService'),
  });
  const clinicalAccess = {
    jwtSecret: config.jwtSecret,
    memberRepo,
    consentGate: requireConsent(clinicalRepo, 'data_access'),
  };

  const homeService = new HomeService({
    careRepo, careService, vitalsRepo, settingsService, now: config.now,
  });
  app.use('/v1/me', createHomeRouter(
    new HomeController(homeService),
    config.jwtSecret,
    memberRepo,
  ));
  app.use('/v1/me/care', createCareRouter(new CareController(careService, settingsService), clinicalAccess));
  app.use('/v1/me/records', createRecordsRouter(recordsController, clinicalAccess));
  app.use('/v1/me/vitals', createVitalsRouter(new VitalsController(vitalsService), clinicalAccess));
  app.use('/v1/me/emergency', createEmergencyRouter(
    new EmergencyController(emergencyService), { jwtSecret: config.jwtSecret, memberRepo },
  ));
  app.use('/v1/shared', createSharedRouter(recordsController));

  // Nutrition and water, setup (baseline, onboarding), alarms and guardians.
  const nutritionRepo = new NutritionRepository(pool);
  const alarmRepo = new AlarmRepository(pool);
  const nutritionService = new NutritionService({
    nutritionRepo, vitalsRepo, settingsService, recognizeText: config.recognizeText ?? recognizeImageText,
    lookupProduct: config.lookupProduct, foodVision: config.foodVision ?? new FoodVisionClient(), foodDatabase: config.foodDatabase ?? new UsdaFoodDatabase(), now: config.now,
  });
  const baselineService = new BaselineService({ nutritionRepo, alarmRepo, vitalsRepo, memberRepo, now: config.now });
  const alarmService = new AlarmService({ alarmRepo, careRepo, vitalsRepo, nutritionRepo, settingsService, now: config.now });
  const guardianService = new GuardianService({
    alarmRepo, careRepo, vitalsRepo, nutritionRepo, shareRepo, settingsService, now: config.now,
  });
  homeService.nutritionService = nutritionService;
  app.use('/v1/me/nutrition', createNutritionRouter(new NutritionController(nutritionService), clinicalAccess));
  app.use('/v1/me/setup', createSetupRouter(new SetupController(baselineService), clinicalAccess));
  app.use('/v1/me/alarms', createAlarmRouter(new AlarmController(alarmService), clinicalAccess));
  const guardianAlerts = new GuardianAlertService({ alarmRepo, guardianService, emailService, now: config.now });
  app.locals.guardianAlerts = guardianAlerts;
  if (config.startDoseEscalation !== false) {
    app.locals.guardianAlertWorker = new DoseEscalationWorker({ escalationService: guardianAlerts, intervalMs: 5 * 60_000 }).start();
  }
  app.use(['/v1/me/guardians', '/v1/me/guardian'], createGuardianRouter(new GuardianController(guardianService), clinicalAccess));

  // Profile hub, history and dossier, analytics, app settings and export, devices, medicine scan.
  const identityRepo = new IdentityRepository(pool);
  const recognizeText = config.recognizeText ?? recognizeImageText;
  const medicineScanService = new MedicineScanService({ careRepo, recordsRepo, recognizeText, now: config.now });
  app.use('/v1/me', createProfileRouter(new ProfileController({
    identity: new IdentityService({ identityRepo, recordsRepo, careRepo, shareRepo, alarmRepo, settingsService, now: config.now }),
    analytics: new AnalyticsService({ analyticsRepo: new AnalyticsRepository(pool), settingsService, now: config.now }),
    settings: new SettingsService({ identityRepo, alarmRepo, vitalsRepo, recordsRepo, careRepo, memberRepo, now: config.now }),
    devices: new DeviceService({ deviceRepo: new DeviceRepository(pool), vitalsRepo, settingsService, now: config.now }),
    wearableService,
    medicineScan: medicineScanService,
  }), clinicalAccess));

  // Runs each member's "if a dose is missed" protocol (reminder repeats, caregiver alert).
  const doseEscalation = new DoseEscalationService({
    careRepo, shareRepo, notificationRepo: notificationRepoForCare, emailService, now: config.now,
  });
  app.locals.doseEscalation = doseEscalation;
  if (config.startDoseEscalation !== false && notificationRepoForCare) {
    app.locals.doseEscalationWorker = new DoseEscalationWorker({ escalationService: doseEscalation }).start();
  }

  // Medications and Wellness companion routes for mobile app

  const wellnessService = new WellnessService({ wellnessRepo: new WellnessRepository(pool) });
  healthService.wellnessService = wellnessService;

  const medibotRouter = createMedibotRouter({
    jwtSecret: config.jwtSecret,
    memberRepo,
    clinicalRepo,
    clinicalController,
    encounterController,
    documentController,
    orchestratorController,
  });

  app.use('/medibot', medibotRouter);
  app.use('/v1/medibot', medibotRouter);
  app.use('/v1', medibotRouter);
  logger.info('MediBot clinical routes registered');

  // ── Notification System ─────────────────────────────────────────
  const notificationRepo = config.notificationRepo ?? (pool ? new NotificationRepository(pool) : null);

  if (notificationRepo) {
    const notificationService = config.notificationService ??
      new NotificationService({
        notificationRepo,
        fcmClient: config.fcmClient ?? null,
        apnsClient: config.apnsClient ?? null,
        queue: config.notificationQueue ?? null,
      });

    healthService.notificationDispatchService = notificationService;

    const notificationController = config.notificationController ??
      new NotificationController({ notificationRepo, notificationDispatchService: notificationService });

    const notificationRouter = createNotificationRouter(
      notificationController,
      config.jwtSecret,
      memberRepo,
    );
    app.use('/notifications', notificationRouter);
    app.use('/v1/notifications', notificationRouter);
    logger.info('Notification routes registered');

    if (config.startNotificationScheduler !== false) {
      const scheduler = new NotificationSchedulerWorker({ notificationRepo, pushService: notificationService });
      scheduler.start();
    }

    app.locals.notificationService = notificationService;
  } else {
    logger.warn('NotificationRepository skipped: no DB pool available');
  }

  // ── Static assets (mobile-app build) ────────────────────────────
  const getDistPath = () => {
    const candidates = [
      path.resolve(process.cwd(), 'fitsure-app/mobile-app/dist'),
      path.resolve(process.cwd(), 'health-app-fitsure/mobile-app/dist'),
      path.resolve(process.cwd(), 'mobile-app/dist'),
    ];
    return candidates.find((p) => fs.existsSync(path.join(p, 'index.html'))) || candidates[0];
  };

  app.use('/app', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });
  app.use('/app', (req, res, next) => {
    const dist = getDistPath();
    express.static(dist, { etag: false, lastModified: false })(req, res, next);
  });
  app.use('/assets', (req, res, next) => {
    const dist = getDistPath();
    express.static(path.join(dist, 'assets'))(req, res, next);
  });
  app.use((req, res, next) => {
    const dist = getDistPath();
    express.static(dist)(req, res, next);
  });
  app.use('/app', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const dist = getDistPath();
    const indexFile = path.join(dist, 'index.html');
    if (fs.existsSync(indexFile)) {
      res.sendFile(indexFile);
    } else {
      res.status(200).send(`<!DOCTYPE html><html><head><title>Fitsure</title><meta http-equiv="refresh" content="3"></head><body style="background:#050811;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><p>Starting Fitsure Mobile App...</p></body></html>`);
    }
  });

  app.get('/', (_request, response) => response.redirect('/docs'));

  setupSwaggerDocs(app);

  app.use((request, response) => {
    response.status(404).json({
      error: { code: 'not_found', message: 'The requested endpoint does not exist.' },
      requestId: request.requestId,
    });
  });

  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);

    const applicationError = toApplicationError(error);

    if (applicationError.status >= 500) {
      logger.error('Unhandled server error', {
        err: error.message,
        stack: error.stack,
        requestId: request.requestId,
      });
    }

    response.status(applicationError.status).json({
      error: {
        code: applicationError.code,
        message: applicationError.message,
        ...(applicationError.details ? { details: applicationError.details } : {}),
      },
      requestId: request.requestId,
    });
  });

  return { app, pool, repositories };
}
