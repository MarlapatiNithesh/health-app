import { todayCache } from '../modules/dashboard/today-cache.js';
import { verifyAccessToken } from '../security/tokens.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { logger } from '../logger.js';
import { createAuthRouter } from '../modules/auth/auth.routes.js';
import { createMemberRouter } from '../modules/member/member.routes.js';
import { createHealthRouter } from '../modules/health/health.routes.js';
import { createWearableRouter } from '../modules/wearable/wearable.routes.js';
import { createWebhookRouter } from '../modules/webhook/webhook.routes.js';
import { createDashboardRouter } from '../modules/dashboard/dashboard.routes.js';
import { createMedicationRouter } from '../modules/medication/medication.routes.js';
import { createAppointmentRouter } from '../modules/appointment/appointment.routes.js';
import { createContactRouter } from '../modules/caregiver/caregiver.routes.js';
import { createRecordsRouter, createSharedRouter } from '../modules/records/records.routes.js';
import { createVitalsRouter } from '../modules/vitals/vitals.routes.js';
import { createEmergencyRouter } from '../modules/emergency/emergency.routes.js';
import { createNutritionRouter } from '../modules/nutrition/nutrition.routes.js';
import { createBaselineRouter } from '../modules/baseline/baseline.routes.js';
import { createAlarmRouter } from '../modules/alarm/alarm.routes.js';
import { createGuardianRouter } from '../modules/caregiver/guardian.routes.js';
import { createProfileRouter } from '../modules/identity/profile.routes.js';
import { createMedibotRouter } from '../modules/medibot/medibot.routes.js';
import { createNotificationRouter } from '../modules/notification/notification.routes.js';

/** Mounts every feature router. Each feature owns its own endpoints; this file only decides the URL prefixes. */
export function mountRoutes(app, c, config) {
  const { controllers, access, memberRepo } = c;
  const { jwtSecret } = config;

  const authRouter = createAuthRouter(controllers.auth, { jwtSecret, memberRepo });
  app.use('/auth', authRouter);
  app.use('/v1/auth', authRouter);

  // anything a member saves makes their cached Home answer out of date, so it is dropped as soon as the save finishes
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      res.on('finish', () => {
        const authHeader = req.headers.authorization;
        const token = authHeader?.match(/^Bearer\s+(\S+)$/i)?.[1];
        if (req.memberId) {
          todayCache.clear(req.memberId);
        } else if (token) {
          try {
            const claims = verifyAccessToken(token, jwtSecret);
            if (claims?.sub) todayCache.clear(claims.sub);
          } catch {}
        }
      });
    }
    next();
  });

  app.use('/v1/me', createMemberRouter(controllers.member, jwtSecret, memberRepo));
  app.use('/v1/me', createHealthRouter(controllers.health, jwtSecret));
  app.use('/health', createHealthRouter(controllers.health, jwtSecret));

  const wearableRouter = createWearableRouter(controllers.wearable, jwtSecret);
  for (const prefix of ['/v1/me/wearables', '/v1/wearables', '/api/wearables', '/wearables']) app.use(prefix, wearableRouter);

  if (config.webhookSecret) {
    const webhookRouter = createWebhookRouter(controllers.health, config.webhookSecret);
    for (const prefix of ['/api/webhooks', '/v1/webhooks', '/api/v1']) app.use(prefix, webhookRouter);
    logger.info('Webhook routes registered');
  }
  app.use('/v1/me', createDashboardRouter(controllers.dashboard, jwtSecret, memberRepo));
  app.use('/v1/me/care/appointments', createAppointmentRouter(controllers.appointment, access));
  app.use('/v1/me/care/contacts', createContactRouter(controllers.caregiver, access));
  app.use('/v1/me/care', createMedicationRouter(controllers.medication, access));
  app.use('/v1/me/records', createRecordsRouter(controllers.records, access));
  app.use('/v1/me/vitals', createVitalsRouter(controllers.vitals, access));
  app.use('/v1/me/emergency', createEmergencyRouter(controllers.emergency, { jwtSecret, memberRepo }));
  app.get('/v1/shared/avatar/:memberId/:file', asyncHandler(controllers.profile.avatarFile));
  app.get('/v1/shared/guardian/refill/:token', asyncHandler(controllers.guardian.getRefillByToken));
  app.post('/v1/shared/guardian/refill/:token/confirm', asyncHandler(controllers.guardian.confirmRefillOrder));
  app.use('/v1/shared', createSharedRouter(controllers.records));

  app.use('/v1/me/nutrition', createNutritionRouter(controllers.nutrition, access));
  app.use('/v1/me/setup', createBaselineRouter(controllers.baseline, access));
  app.use('/v1/me/alarms', createAlarmRouter(controllers.alarm, access));
  app.use(['/v1/me/guardians', '/v1/me/guardian'], createGuardianRouter(controllers.guardian, access));
  app.use('/v1/me', createProfileRouter(controllers.profile, access));

  const medibotRouter = createMedibotRouter({
    jwtSecret,
    memberRepo,
    clinicalRepo: c.clinicalRepo,
    clinicalController: controllers.clinical,
    encounterController: controllers.encounter,
    documentController: controllers.document,
    orchestratorController: controllers.chat,
  });
  for (const prefix of ['/medibot', '/v1/medibot', '/v1']) app.use(prefix, medibotRouter);

  const notificationRouter = createNotificationRouter(controllers.notification, jwtSecret, memberRepo);
  app.use('/notifications', notificationRouter);
  app.use('/v1/notifications', notificationRouter);
}
