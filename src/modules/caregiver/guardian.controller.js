import { idParam, parse } from '../../validation/schemas.js';
import { clampInt } from '../../util/paging.js';
import { guardianBody, guardianTriggersBody, guardianUpdateBody } from './guardian.validation.js';

const ok = (res, body, status = 200) => res.status(status).json({ status: 'ok', ...body });

export class GuardianController {
  constructor(service) { this.service = service; }

  get = async (req, res) => ok(res, await this.service.get(req.memberId));
  status = async (req, res) => ok(res, await this.service.getStatus(req.memberId));
  preview = async (req, res) => ok(res, { preview: await this.service.preview(req.memberId) });
  alerts = async (req, res) => ok(res, await this.service.listAlerts(req.memberId, clampInt(req.query.limit, { min: 1, max: 50, fallback: 20 })));
  enrol = async (req, res) => ok(res, await this.service.enrol(req.memberId, parse(guardianBody, req.body)), 201);
  update = async (req, res) => ok(res, await this.service.update(req.memberId, parse(idParam, req.params).id, parse(guardianUpdateBody, req.body)));
  remove = async (req, res) => ok(res, await this.service.remove(req.memberId, parse(idParam, req.params).id));
  setTriggers = async (req, res) => ok(res, await this.service.setTriggers(req.memberId, parse(guardianTriggersBody, req.body)));
  dispatchRefill = async (req, res) => ok(res, await this.service.dispatchRefillRequest(req.memberId, req.body), 201);
  listRefills = async (req, res) => ok(res, await this.service.listRefillRequests(req.memberId));
  getRefillByToken = async (req, res) => ok(res, await this.service.getRefillByToken(req.params.token));
  confirmRefillOrder = async (req, res) => ok(res, await this.service.confirmRefillOrder(req.params.token, req.body));
  watching = async (req, res) => ok(res, await this.service.getWatching(req.memberId));
  startWatchingRefill = async (req, res) => ok(res, await this.service.startWatchingRefill(req.memberId, req.params.patientId, req.body ?? {}), 201);
}
