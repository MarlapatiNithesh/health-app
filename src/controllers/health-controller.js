import { WebhookService } from '../services/webhook-service.js';

export class HealthController {
  constructor(service, {
    openWearablesClient = null,
    memberRepo = null,
    openWearablesRepo = null,
    wearableRepo = null,
    webhookService = null,
  } = {}) {
    this.service = service;
    this.openWearablesClient = openWearablesClient;
    this.memberRepo = memberRepo || service.memberRepo;
    this.wearableRepo = wearableRepo || service.wearableRepo;
    this.openWearablesRepo = openWearablesRepo || service.openWearablesRepo || this.wearableRepo;

    const pool = this.wearableRepo?.pool || this.memberRepo?.pool || this.service?.healthSampleRepo?.pool;
    this.webhookService = webhookService || new WebhookService(pool, {
      memberRepo: this.memberRepo,
      wearableRepo: this.wearableRepo,
      openWearablesClient: this.openWearablesClient,
    });
  }

  async resolveMemberId(rawId) {
    return this.webhookService.resolveMemberId(rawId);
  }

  async getDailySummary(request, response) {
    const { from, to } = request.query;
    const summary = await this.service.getDailySummary(request.memberId, from, to);
    response.json({ data: summary });
  }

  async getPhoneHealthConnection(request, response) {
    const connection = await this.service.getPhoneHealthConnection(
      request.memberId,
      request.query?.provider || null,
    );
    response.json({ data: connection, connection });
  }

  async updatePhoneHealthConnection(request, response) {
    const connection = await this.service.updatePhoneHealthConnection(request.memberId, request.body);
    response.json({ status: 'ok', data: connection, connection });
  }

  async syncPhoneHealth(request, response) {
    const idempotencyKey = request.get('Idempotency-Key') || request.headers['idempotency-key'];
    const result = await this.service.syncPhoneHealth(request.memberId, request.body, idempotencyKey);
    response.status(200).json(result);
  }

  async logManualHealth(request, response) {
    const idempotencyKey = request.get('Idempotency-Key') || request.headers['idempotency-key'];
    const result = await this.service.logManualHealth(request.memberId, request.body, idempotencyKey);
    response.status(201).json(result);
  }

  async processProviderWebhook(request, response) {
    const result = await this.webhookService.handleWebhook(request.body, request.headers);
    return response.status(result.statusCode || 200).json(result);
  }
}
