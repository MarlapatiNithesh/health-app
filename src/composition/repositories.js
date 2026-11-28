import { MemberRepository } from '../modules/member/member.repository.js';
import { WearableRepository } from '../modules/wearable/wearable.repository.js';
import { HealthSampleRepository } from '../modules/health/health-sample.repository.js';
import { TimeseriesRepository } from '../modules/health/timeseries.repository.js';
import { SyncLogRepository } from '../modules/health/sync-log.repository.js';
import { ClinicalRecordRepository } from '../modules/clinical/clinical.repository.js';
import { EncounterRepository } from '../modules/encounter/encounter.repository.js';
import { DocumentRepository } from '../modules/document/document.repository.js';
import { NotificationRepository } from '../modules/notification/notification.repository.js';

export function createRepositories(pool) {
  const timeseriesRepo = new TimeseriesRepository(pool);
  const syncLogRepo = new SyncLogRepository(pool);
  const wearableRepo = new WearableRepository(pool, { timeseriesRepo, syncLogRepo });
  const healthSampleRepo = new HealthSampleRepository(pool, { timeseriesRepo });
  const clinicalRepo = new ClinicalRecordRepository(pool);
  const encounterRepo = new EncounterRepository(pool);
  const documentRepo = new DocumentRepository(pool);

  return {
    memberRepo: new MemberRepository(pool),
    wearableRepo,
    openWearablesRepo: wearableRepo,
    owRepo: wearableRepo,
    healthSampleRepo,
    timeseriesRepo,
    syncLogRepo,
    clinicalRepo,
    encounterRepo,
    documentRepo,
    notificationRepo: new NotificationRepository(pool),
  };
}

export {
  MemberRepository,
  WearableRepository,
  WearableRepository as OpenWearablesRepository,
  WearableRepository as OWRepository,
  HealthSampleRepository,
  TimeseriesRepository,
  SyncLogRepository,
  ClinicalRecordRepository,
  EncounterRepository,
  DocumentRepository,
  NotificationRepository,
};
