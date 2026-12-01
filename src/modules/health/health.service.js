import crypto from 'node:crypto';
import { reconcileDailyMetrics, extractLocalDate } from '../../domain/reconciliation.js';
import { ApplicationError } from '../../errors/application-error.js';
import { validateHealthBatch, validatePhoneConnection } from '../../validation/input.js';
import { withTransaction } from '../../database/pool.js';
import { enqueueBackground } from '../../workers/worker.js';
import { logger } from '../../logger.js';
import { HealthSampleMapper } from './health-sample.mapper.js';

export class HealthService {
  constructor(repos, { batchLimit = 200, notificationDispatchService = null } = {}) {
    this.healthSampleRepo = repos.healthSampleRepo ?? repos;
    this.memberRepo = repos.memberRepo ?? repos;
    this.wearableRepo = repos.wearableRepo ?? repos;
    this.openWearablesRepo = repos.openWearablesRepo ?? repos.owRepo;
    this.batchLimit = batchLimit;
    this.notificationDispatchService = notificationDispatchService;
    this.wellnessService = null;
  }

  async triggerDebouncedWellness(memberId) {
    if (!this.wellnessService || !this.memberRepo?.updateWellnessScore) return;
    const { score } = await this.wellnessService.calculateWellnessMetrics(memberId);
    await this.memberRepo.updateWellnessScore(memberId, score);
  }

  async ingestWebhookData(memberId, provider, rawSamples, idempotencyHeader) {
    await this.requireMember(memberId);

    const { samples } = validateHealthBatch(
      { samples: (rawSamples || []).map((s) => ({ ...s, provider })) },
      this.batchLimit,
    );
    const idempotencyKey = typeof idempotencyHeader === 'string' && idempotencyHeader.trim()
      ? idempotencyHeader.trim()
      : null;

    const deviceId = await this.wearableRepo.getOrCreateDeviceForBrand(memberId, provider);

    const pool = this.wearableRepo?.pool || this.healthSampleRepo?.pool;
    let uniqueSamples = samples;
    const runInTransaction = async (client) => {
      if (idempotencyKey) {
        const cached = await this.wearableRepo.getWearableSyncResponse(memberId, idempotencyKey, client);
        if (cached) return cached;

        const claimed = await this.wearableRepo.claimWearableSync(
          memberId,
          deviceId,
          idempotencyKey,
          samples.length,
          samples.length === 0,
          client,
        );
        if (!claimed) {
          const retry = await this.wearableRepo.getWearableSyncResponse(memberId, idempotencyKey, client);
          if (retry) return retry;
          throw new Error('Idempotent wearable sync was claimed but has no completed response.');
        }
      }

      try {
        const seenKeys = new Set();
          uniqueSamples = samples.filter((sample) => {
            const key = `${sample.provider}:${sample.externalId}`;
            if (seenKeys.has(key)) return false;
            seenKeys.add(key);
            return true;
          });

          const intraBatchDuplicates = samples.length - uniqueSamples.length;

          const { accepted, duplicates } = await this.healthSampleRepo.insertBatch(
            memberId,
            uniqueSamples,
            {},
            client,
          );

          const syncedAt = new Date().toISOString();
          await this.wearableRepo.updateWearableDevice(memberId, deviceId, {
            lastSyncAt: syncedAt,
          }, client);

          const response = {
            accepted,
            duplicates: intraBatchDuplicates + duplicates,
            received: samples.length,
            noData: samples.length === 0,
            syncedAt,
          };

          if (idempotencyKey) {
            await this.wearableRepo.completeWearableSync(
              memberId,
              idempotencyKey,
              accepted,
              response.duplicates,
              response,
              client,
            );
          }

          return response;
        } catch (err) {
          if (idempotencyKey && this.wearableRepo.failWearableSync) {
            try {
              await this.wearableRepo.failWearableSync(memberId, idempotencyKey, err.message, client);
            } catch (failErr) {
              logger.warn('Failed to record failWearableSync status in sync_logs', { err: failErr.message, memberId, idempotencyKey });
            }
          }
          throw err;
        }
      };

      let response;
      if (pool) {
        response = await withTransaction(pool, runInTransaction);
      } else {
        response = await runInTransaction(pool);
      }

      if (this.notificationDispatchService && uniqueSamples.length > 0) {
        this.notificationDispatchService.onHealthDataIngested(memberId, {
          samples: uniqueSamples,
        }).catch((err) => {
          logger.error('Failed to dispatch webhook health data notifications', { err: err.message, memberId });
        });
      }

      await this.triggerDebouncedWellness(memberId);

      return HealthSampleMapper.toSyncResponseDto(response);
    }

  async getPhoneHealthConnection(memberId, provider = null) {
      await this.requireMember(memberId);
      if (!this.wearableRepo?.getPhoneHealthConnection) return null;
      const conn = await this.wearableRepo.getPhoneHealthConnection(memberId, provider);
      return HealthSampleMapper.toPhoneConnectionDto(conn);
    }

  async updatePhoneHealthConnection(memberId, input = {}) {
      await this.requireMember(memberId);
      const conn = validatePhoneConnection(input);
      const link = await this.wearableRepo.upsertWearableLink(memberId, {
        provider: conn.provider,
        connectionType: conn.provider === 'ble_watch' ? 'ble' : 'phone_sdk',
        status: conn.status,
        model: conn.deviceId || null,
        metricsProvided: conn.permissions,
        metadata: {
          platform: conn.platform,
          deviceId: conn.deviceId,
          hardwareId: conn.hardwareId,
        },
        errorDetail: conn.error,
        force: true,
      });
      return HealthSampleMapper.toPhoneConnectionDto({
        ...link,
        platform: link.metadata?.platform ?? conn.platform,
        deviceId: link.metadata?.deviceId ?? conn.deviceId,
        hardwareId: link.metadata?.hardwareId ?? conn.hardwareId,
        permissions: link.metricsProvided ?? conn.permissions,
      });
    }

  async syncPhoneHealth(memberId, body = {}, idempotencyHeader = null, { source = 'phone', defaultProvider = 'phone_pedometer' } = {}) {
      await this.requireMember(memberId);

      const rawList = Array.isArray(body)
        ? body
        : Array.isArray(body?.samples)
          ? body.samples
          : (body && typeof body === 'object' && body.metric)
            ? [body]
            : null;

      if (!rawList) {
        throw new ApplicationError('samples must be an array', 422, 'validation_error', [
          { field: 'samples', message: 'Expected an array of health samples.' },
        ]);
      }

      const normalizedRaw = rawList.map((sample, idx) => {
        if (!sample || typeof sample !== 'object') return sample;
        const prov = (sample.provider || defaultProvider).toLowerCase();
        const recAt = sample.recordedAt || new Date().toISOString();
        const extId = sample.externalId || `${prov}-${sample.metric || 'sample'}-${recAt}-${idx}-${crypto.randomUUID().slice(0, 8)}`;
        return {
          ...sample,
          provider: prov,
          recordedAt: recAt,
          externalId: extId,
        };
      });

      const { samples } = validateHealthBatch({ samples: normalizedRaw }, this.batchLimit);
      const idempotencyKey = typeof idempotencyHeader === 'string' && idempotencyHeader.trim()
        ? idempotencyHeader.trim()
        : null;

      const primaryProvider = samples[0]?.provider || defaultProvider;
      const pool = this.wearableRepo?.pool || this.healthSampleRepo?.pool;
      let uniqueSamples = samples;
      const startedAt = Date.now();

      const runInTransaction = async (client) => {
        if (idempotencyKey && this.wearableRepo?.getWearableSyncResponse) {
          const cached = await this.wearableRepo.getWearableSyncResponse(memberId, idempotencyKey, client);
          if (cached) return cached;
        }

        const deviceId = this.wearableRepo?.getOrCreateDeviceForBrand
          ? await this.wearableRepo.getOrCreateDeviceForBrand(memberId, primaryProvider, client)
          : null;

        if (idempotencyKey && this.wearableRepo?.claimWearableSync) {
          const claimed = await this.wearableRepo.claimWearableSync(
            memberId,
            deviceId,
            idempotencyKey,
            samples.length,
            samples.length === 0,
            client,
          );
          if (!claimed) {
            const retry = await this.wearableRepo.getWearableSyncResponse(memberId, idempotencyKey, client);
            if (retry) return retry;
          }
        }

        try {
          const seenKeys = new Set();
          uniqueSamples = samples.filter((s) => {
            const k = `${s.provider}:${s.externalId}`;
            if (seenKeys.has(k)) return false;
            seenKeys.add(k);
            return true;
          });

          const intraBatchDuplicates = samples.length - uniqueSamples.length;
          const { accepted = 0, duplicates = 0 } = await this.healthSampleRepo.insertBatch(
            memberId,
            uniqueSamples,
            {},
            client,
          );

          const syncedAt = new Date().toISOString();
          const metricsByProvider = new Map();
          for (const s of uniqueSamples) {
            const set = metricsByProvider.get(s.provider) || new Set();
            set.add(s.metric);
            metricsByProvider.set(s.provider, set);
          }
          for (const [prov, metricSet] of metricsByProvider.entries()) {
            if (prov !== primaryProvider && this.wearableRepo?.getOrCreateDeviceForBrand) {
              await this.wearableRepo.getOrCreateDeviceForBrand(memberId, prov, client);
            }
            await this.wearableRepo?.touchLastData?.(memberId, prov, client, Array.from(metricSet));
          }
          if (deviceId && this.wearableRepo?.updateWearableDevice) {
            await this.wearableRepo.updateWearableDevice(memberId, deviceId, { lastSyncAt: syncedAt }, client);
          }

          const response = {
            accepted,
            duplicates: intraBatchDuplicates + duplicates,
            received: samples.length,
            noData: samples.length === 0,
            syncedAt,
          };

          if (idempotencyKey && this.wearableRepo?.completeWearableSync) {
            await this.wearableRepo.completeWearableSync(
              memberId,
              idempotencyKey,
              accepted,
              response.duplicates,
              response,
              client,
            );
          } else if (this.wearableRepo?.logSync) {
            await this.wearableRepo.logSync(memberId, {
              provider: primaryProvider,
              dataType: 'timeseries',
              source,
              recordsRead: samples.length,
              recordsSaved: accepted,
              status: 'success',
              durationMs: Date.now() - startedAt,
              response,
            }, client);
          }

          return response;
        } catch (err) {
          if (idempotencyKey && this.wearableRepo?.failWearableSync) {
            await this.wearableRepo.failWearableSync(memberId, idempotencyKey, err.message, client).catch(() => { });
          }
          throw err;
        }
      };

      const response = pool
        ? await withTransaction(pool, runInTransaction)
        : await runInTransaction(pool);

      if (this.notificationDispatchService && uniqueSamples.length > 0) {
        enqueueBackground('health-notifications', () => this.notificationDispatchService.onHealthDataIngested(memberId, {
          samples: uniqueSamples,
        }), { dedupeKey: null });
      }

      if (this.wellnessService && this.memberRepo?.updateWellnessScore) {
        enqueueBackground('wellness-recompute', () => this.triggerDebouncedWellness(memberId), {
          dedupeKey: `wellness:${memberId}`,
        });
      }

      return HealthSampleMapper.toSyncResponseDto(response);
    }

  async logManualHealth(memberId, body = {}, idempotencyHeader = null) {
      return this.syncPhoneHealth(memberId, body, idempotencyHeader, {
        source: 'manual',
        defaultProvider: 'manual',
      });
    }

  async getDailySummary(memberId, from, to) {
      await this.requireMember(memberId);
      validateDateRange(from, to);
      const samples = await this.healthSampleRepo.listSamples(memberId, from, to);
      const reconciled = reconcileDailyMetrics(samples);

      // If querying general summary without strict date bounds, attach daily history for charting
      if (!from && !to && Array.isArray(samples) && samples.length > 0) {
        const samplesByDay = new Map();
        for (const s of samples) {
          const day = extractLocalDate(s);
          const list = samplesByDay.get(day) || [];
          list.push(s);
          samplesByDay.set(day, list);
        }
        const sortedDays = Array.from(samplesByDay.keys()).sort().reverse();
        const history = [];
        for (const day of sortedDays) {
          const daySamples = samplesByDay.get(day);
          const recDay = reconcileDailyMetrics(daySamples);
          history.push({
            date: day,
            steps: recDay.steps?.value || 0,
            calories: recDay.calories?.value || 0,
            distance: recDay.distance?.value || 0,
            heartRate: recDay.heart_rate?.value || null,
            spo2: recDay.spo2?.value || null,
            sleep: recDay.sleep?.value || null,
          });
        }
        reconciled.history = history;
      }

      return HealthSampleMapper.toDailySummaryDto(reconciled);
    }

  async requireMember(memberId) {
      const member = await this.memberRepo.findMemberById(memberId);
      if (!member) throw new ApplicationError('User not found', 404, 'user_not_found');
      if (['deleted', 'suspended', 'deletion_requested'].includes(member.status)) {
        throw new ApplicationError(`Member account is ${member.status}`, 403, 'member_inactive');
      }
      return member;
    }
  }

function validateDateRange(from, to) {
  if (from && Number.isNaN(Date.parse(from))) {
    throw new ApplicationError(
      'from must be a valid ISO date',
      422,
      'validation_error',
      [{ field: 'from', message: 'Use an ISO-8601 date.' }],
    );
  }
  if (to && Number.isNaN(Date.parse(to))) {
    throw new ApplicationError(
      'to must be a valid ISO date',
      422,
      'validation_error',
      [{ field: 'to', message: 'Use an ISO-8601 date.' }],
    );
  }
  if (from && to && new Date(from) > new Date(to)) {
    throw new ApplicationError(
      'from must be before to',
      422,
      'validation_error',
      [{ field: 'from', message: 'The start date must be before the end date.' }],
    );
  }
  if (from && to) {
    const diffDays = (new Date(to).getTime() - new Date(from).getTime()) / (1000 * 60 * 60 * 24);
    if (diffDays > 90) {
      throw new ApplicationError(
        'Date range cannot exceed 90 days',
        422,
        'validation_error',
        [{ field: 'to', message: 'Maximum date range is 90 days.' }],
      );
    }
  }
}
