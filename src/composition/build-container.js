import { createDatabasePool } from '../database/pool.js';
import { createRepositories } from './repositories.js';
import { createAppContainer } from './app-container.js';
import { requireConsent } from '../middleware/consent-gate.js';
import { recognizeImageText } from '../util/ocr.js';

// integrations
import { OpenWearablesClient } from '../integrations/health/open-wearables.client.js';
import { EmailService } from '../integrations/email/email.service.js';
import { loadBrevoConfig } from '../integrations/email/brevo.config.js';
import { OAuth2Service } from '../integrations/oauth2/oauth2.service.js';
import { loadOAuth2Client } from '../integrations/oauth2/oauth2.client.js';
import { FoodVisionClient } from '../integrations/ai/food-vision.client.js';
import { UsdaFoodDatabase } from '../integrations/food/usda.client.js';

// feature modules
import { AuthRepository } from '../modules/auth/auth.repository.js';
import { AuthService } from '../modules/auth/auth.service.js';
import { AuthController } from '../modules/auth/auth.controller.js';
import { MemberService } from '../modules/member/member.service.js';
import { MemberController } from '../modules/member/member.controller.js';
import { HealthService } from '../modules/health/health.service.js';
import { HealthController } from '../modules/health/health.controller.js';
import { WearableService } from '../modules/wearable/wearable.service.js';
import { WearableController } from '../modules/wearable/wearable.controller.js';
import { WebhookService } from '../modules/webhook/webhook.service.js';
import { TaskRepository } from '../modules/dashboard/task.repository.js';
import { MedicationRepository } from '../modules/medication/medication.repository.js';
import { MedicationService } from '../modules/medication/medication.service.js';
import { MedicationController } from '../modules/medication/medication.controller.js';
import { AppointmentRepository } from '../modules/appointment/appointment.repository.js';
import { AppointmentService } from '../modules/appointment/appointment.service.js';
import { AppointmentController } from '../modules/appointment/appointment.controller.js';
import { CaregiverRepository } from '../modules/caregiver/caregiver.repository.js';
import { CaregiverService } from '../modules/caregiver/caregiver.service.js';
import { CaregiverController } from '../modules/caregiver/caregiver.controller.js';
import { CareSettingsService } from '../modules/settings/care-settings.service.js';
import { SettingsService } from '../modules/settings/settings.service.js';
import { DashboardService } from '../modules/dashboard/dashboard.service.js';
import { DashboardController } from '../modules/dashboard/dashboard.controller.js';
import { RecordsRepository } from '../modules/records/records.repository.js';
import { RecordsService } from '../modules/records/records.service.js';
import { RecordsController } from '../modules/records/records.controller.js';
import { ShareRepository } from '../modules/share/share.repository.js';
import { ShareService } from '../modules/share/share.service.js';
import { VitalsRepository } from '../modules/vitals/vitals.repository.js';
import { VitalsService } from '../modules/vitals/vitals.service.js';
import { VitalsController } from '../modules/vitals/vitals.controller.js';
import { EmergencyRepository } from '../modules/emergency/emergency.repository.js';
import { EmergencyService } from '../modules/emergency/emergency.service.js';
import { EmergencyController } from '../modules/emergency/emergency.controller.js';
import { NutritionRepository } from '../modules/nutrition/nutrition.repository.js';
import { NutritionService } from '../modules/nutrition/nutrition.service.js';
import { NutritionController } from '../modules/nutrition/nutrition.controller.js';
import { BaselineService } from '../modules/baseline/baseline.service.js';
import { BaselineController } from '../modules/baseline/baseline.controller.js';
import { AlarmRepository } from '../modules/alarm/alarm.repository.js';
import { AlarmService } from '../modules/alarm/alarm.service.js';
import { AlarmController } from '../modules/alarm/alarm.controller.js';
import { GuardianService } from '../modules/caregiver/guardian.service.js';
import { GuardianController } from '../modules/caregiver/guardian.controller.js';
import { GuardianAlertService } from '../modules/caregiver/guardian-alert.service.js';
import { DoseEscalationService } from '../modules/caregiver/dose-escalation.service.js';
import { IdentityRepository } from '../modules/identity/identity.repository.js';
import { IdentityService } from '../modules/identity/identity.service.js';
import { ProfileController } from '../modules/identity/profile.controller.js';
import { AnalyticsRepository } from '../modules/analytics/analytics.repository.js';
import { AnalyticsService } from '../modules/analytics/analytics.service.js';
import { DeviceRepository } from '../modules/device/device.repository.js';
import { DeviceService } from '../modules/device/device.service.js';
import { MedicineScanService } from '../modules/medicine-scan/medicine-scan.service.js';
import { MedicineVisionClient } from '../integrations/ai/medicine-vision.client.js';
import { WellnessRepository } from '../modules/wellness/wellness.repository.js';
import { WellnessService } from '../modules/wellness/wellness.service.js';
import { NotificationRepository } from '../modules/notification/notification.repository.js';
import { NotificationService } from '../modules/notification/notification.service.js';
import { NotificationController } from '../modules/notification/notification.controller.js';
import { DailyChronoService } from '../modules/notification/daily-chrono.service.js';

/**
 * The composition root: creates every repository, service and controller once and wires them together.
 * Nothing here handles a request; `routes/index.js` mounts the controllers and `start-workers.js` runs the timers.
 */
export function buildContainer(config) {
  const pool = config.pool ?? (config.databaseUrl ? createDatabasePool(config.databaseUrl) : null);
  const repositories = config.repositories ?? (pool ? createRepositories(pool) : null);
  if (!repositories) throw new Error('DATABASE_URL or pre-configured repositories are required to create the app.');

  const {
    memberRepo, wearableRepo, healthSampleRepo,
    timeseriesRepo = repositories.timeseriesRepo ?? null,
    syncLogRepo = repositories.syncLogRepo ?? null,
    openWearablesRepo = repositories.owRepo ?? null,
  } = repositories;

  // ── shared infrastructure ───────────────────────────────────────
  const openWearablesClient = config.openWearablesClient ?? new OpenWearablesClient({
    baseUrl: config.openWearablesBaseUrl, apiKey: config.openWearablesApiKey,
  });
  const brevo = loadBrevoConfig();
  const emailService = config.emailService ?? new EmailService({
    apiKey: brevo.apiKey, senderEmail: brevo.senderEmail, senderName: brevo.senderName, baseUrl: brevo.baseUrl,
    appUrl: config.appUrl, supportEmail: config.supportEmail,
  });
  const oauth2Service = config.oauth2Service ?? new OAuth2Service(config.oauth2Client ?? loadOAuth2Client());

  // The MediBot stack (clinical, encounters, documents, chat) is resolved from its own small container.
  const medibot = config.container ?? createAppContainer({
    ...config,
    pool,
    repositories,
    jwtSecret: config.jwtSecret,
    uploadDir: config.uploadDir || process.env.UPLOAD_DIR || './uploads/documents',
    healthBatchLimit: config.healthBatchLimit,
    openWearablesRepo,
  });
  const clinicalRepo = config.clinicalRepo ?? medibot.resolve('clinicalRepo');

  // ── repositories that belong to a single feature ────────────────
  const taskRepo = new TaskRepository(pool);
  const medicationRepo = new MedicationRepository(pool);
  const appointmentRepo = new AppointmentRepository(pool);
  const caregiverRepo = new CaregiverRepository(pool);
  const deviceRepo = new DeviceRepository(pool);
  const shareRepo = new ShareRepository(pool);
  const recordsRepo = new RecordsRepository(pool);
  const vitalsRepo = new VitalsRepository(pool);
  const emergencyRepo = new EmergencyRepository(pool);
  const nutritionRepo = new NutritionRepository(pool);
  const alarmRepo = new AlarmRepository(pool);
  const identityRepo = new IdentityRepository(pool);
  const notificationRepo = config.notificationRepo ?? new NotificationRepository(pool);

  // ── services ────────────────────────────────────────────────────
  const settingsService = new CareSettingsService({ memberRepo, recordsRepo, caregiverRepo });
  const healthService = new HealthService(
    { healthSampleRepo, memberRepo, wearableRepo, openWearablesRepo },
    { batchLimit: config.healthBatchLimit },
  );
  healthService.wellnessService = new WellnessService({ wellnessRepo: new WellnessRepository(pool) });
  const memberService = new MemberService(memberRepo, config.jwtSecret, openWearablesClient);
  const wearableService = new WearableService(wearableRepo, memberRepo, openWearablesClient, openWearablesRepo);
  const webhookService = new WebhookService(pool, {
    memberRepo, wearableRepo, syncLogRepo, timeseriesRepo, openWearablesClient, wearableService,
  });

  const authService = new AuthService(new AuthRepository(pool), config.jwtSecret, {
    onTermsAccepted: (memberId) => clinicalRepo.setConsent(memberId, 'global', true),
    emailService,
    oauth2Service,
    accessTtlSeconds: config.accessTtlSeconds,
    refreshTtlSeconds: config.refreshTtlSeconds,
    isProduction: config.isProduction,
    googleClientId: config.googleClientId,
    facebookAppId: config.facebookAppId,
    facebookAppSecret: config.facebookAppSecret,
  });

  const appointmentService = new AppointmentService({ appointmentRepo, caregiverRepo, memberRepo, notificationRepo, now: config.now });
  const medicineVision = config.medicineVision ?? new MedicineVisionClient();
  const medicineScanService = new MedicineScanService({
    medicationRepo, recordsRepo, recognizeText: config.recognizeText ?? recognizeImageText,
    vision: medicineVision, now: config.now,
  });
  const medicationService = new MedicationService({
    medicationRepo, memberRepo, caregiverRepo, appointmentService, clinicalService: medibot.resolve('clinicalService'),
    settingsService, notificationRepo, taskRepo, nutritionRepo, now: config.now,
    packLookup: (name, dose, form) => medicineVision.packSize({ name, dose, form }).then((r) => (r.known && r.packSize ? { count: Math.round(r.packSize) } : null)).catch(() => null),
  });
  const caregiverService = new CaregiverService({ caregiverRepo });
  const recordsService = new RecordsService({ recordsRepo, medicationRepo, memberRepo, caregiverRepo, timeseriesRepo: vitalsRepo, medicationService, now: config.now });
  const shareService = new ShareService({
    shareRepo, caregiverRepo, recordsService, memberRepo, emailService, appUrl: config.appUrl, isProduction: config.isProduction, now: config.now,
  });
  const vitalsService = new VitalsService({ vitalsRepo, taskRepo, settingsService, now: config.now });
  const emergencyService = new EmergencyService({
    emergencyRepo, settingsService, caregiverRepo, medicationRepo, recordsRepo, vitalsRepo, emailService, now: config.now,
  });
  const nutritionService = new NutritionService({
    nutritionRepo, vitalsRepo, taskRepo, settingsService, recognizeText: config.recognizeText ?? recognizeImageText,
    lookupProduct: config.lookupProduct, foodVision: config.foodVision ?? new FoodVisionClient(),
    foodDatabase: config.foodDatabase ?? new UsdaFoodDatabase(), now: config.now,
  });
  const dashboardService = new DashboardService({ taskRepo, medicationRepo, medicationService, appointmentService, vitalsRepo, settingsService, now: config.now });
  dashboardService.nutritionService = nutritionService;
  const baselineService = new BaselineService({ nutritionRepo, alarmRepo, deviceRepo, caregiverRepo, vitalsRepo, memberRepo, now: config.now });
  const alarmService = new AlarmService({ alarmRepo, caregiverRepo, medicationRepo, vitalsRepo, nutritionRepo, settingsService, now: config.now });
  const guardianService = new GuardianService({ alarmRepo, caregiverRepo, medicationRepo, taskRepo, vitalsRepo, nutritionRepo, settingsService, now: config.now,
    notifier: {
      // Email the new caregiver; say whether they already have a FitSure account
      inviteGuardian: async (memberId, guardian) => {
        if (!guardian.email) return { sent: false, hasAccount: false };
        const [{ rows }, patientName] = await Promise.all([
          pool.query('SELECT 1 FROM members WHERE lower(email) = lower($1) LIMIT 1', [guardian.email]),
          memberRepo.getMemberName(memberId),
        ]);
        const hasAccount = rows.length > 0;
        const result = await emailService.sendEmergencyAlert(guardian.email, {
          recipientName: guardian.name, patientName: patientName ?? 'A FitSure member', symptom: 'You were added as a caregiver',
          mapsUrl: null, occurredAt: 'Just now', medicalSummary: '',
          vitalsSummary: `${patientName ?? 'A FitSure member'} added you as a caregiver. You will get an email when a medicine is running low or a dose is missed.${hasAccount ? ' Open FitSure with your own account to see this.' : ''}`,
        });
        return { sent: Boolean(result?.delivered), hasAccount };
      },
    },
  });
  const guardianAlerts = new GuardianAlertService({ caregiverRepo, memberRepo, guardianService, emailService, now: config.now });
  medicationService.onLowStock = (memberId) => guardianAlerts.checkMember(memberId);
  guardianService.notifier.afterEnrol = (memberId) => guardianAlerts.checkMember(memberId);
  const doseEscalation = new DoseEscalationService({ medicationRepo, taskRepo, caregiverRepo, notificationRepo, emailService, now: config.now });
  const dailyChrono = new DailyChronoService({ pool, medicationRepo, taskRepo, vitalsRepo, nutritionRepo, notificationRepo, now: config.now });
  const notificationService = config.notificationService ?? new NotificationService({
    notificationRepo, fcmClient: config.fcmClient ?? null, apnsClient: config.apnsClient ?? null, queue: config.notificationQueue ?? null,
  });
  healthService.notificationDispatchService = notificationService;

  // ── controllers ─────────────────────────────────────────────────
  const recordsController = new RecordsController({ recordsService, shareService, documentService: medibot.resolve('documentService'), signingSecret: config.jwtSecret, emailService });
  const controllers = {
    auth: new AuthController(authService),
    member: new MemberController(memberService),
    health: new HealthController(healthService, { openWearablesClient, memberRepo, openWearablesRepo, wearableRepo, webhookService }),
    wearable: new WearableController(wearableService),
    dashboard: new DashboardController(dashboardService),
    medication: new MedicationController(medicationService, settingsService),
    appointment: new AppointmentController(appointmentService),
    caregiver: new CaregiverController(caregiverService),
    records: recordsController,
    vitals: new VitalsController(vitalsService),
    emergency: new EmergencyController(emergencyService),
    nutrition: new NutritionController(nutritionService),
    baseline: new BaselineController(baselineService),
    alarm: new AlarmController(alarmService),
    guardian: new GuardianController(guardianService),
    profile: new ProfileController({
      memberRepo,
      identity: new IdentityService({ identityRepo, recordsRepo, medicationRepo, caregiverRepo, deviceRepo, settingsService, now: config.now }),
      analytics: new AnalyticsService({ analyticsRepo: new AnalyticsRepository(pool), settingsService, now: config.now }),
      settings: new SettingsService({ identityRepo, deviceRepo, vitalsRepo, recordsRepo, medicationRepo, memberRepo, now: config.now }),
      devices: new DeviceService({ deviceRepo, vitalsRepo, settingsService, now: config.now }),
      wearableService,
      medicineScan: medicineScanService,
    }),
    notification: config.notificationController ?? new NotificationController({ notificationRepo, notificationDispatchService: notificationService }),
    // MediBot controllers come from the small container above
    clinical: config.clinicalController ?? medibot.resolve('clinicalController'),
    encounter: config.encounterController ?? medibot.resolve('encounterController'),
    document: config.documentController ?? medibot.resolve('documentController'),
    chat: config.orchestratorController ?? medibot.resolve('orchestratorController'),
  };

  return {
    pool,
    repositories,
    memberRepo,
    clinicalRepo,
    controllers,
    // what every clinical route needs to check who is calling and whether they gave consent
    access: {
      jwtSecret: config.jwtSecret,
      memberRepo,
      consentGate: requireConsent(clinicalRepo, 'data_access'),
    },
    // pieces the timers and tests need
    notificationRepo,
    notificationService,
    guardianAlerts,
    doseEscalation,
    dailyChrono,
  };
}
