import { parse } from '../../validation/schemas.js';
import { baselineBody } from './baseline.validation.js';

const ok = (res, body, status = 200) => res.status(status).json({ status: 'ok', ...body });

export class BaselineController {
  constructor(baselineService) { this.service = baselineService; }

  getBaseline = async (req, res) => ok(res, await this.service.getBaseline(req.memberId));
  saveBaseline = async (req, res) => ok(res, await this.service.saveBaseline(req.memberId, parse(baselineBody, req.body)));
  getOnboarding = async (req, res) => ok(res, { onboarding: await this.service.getOnboarding(req.memberId) });
  complete = async (req, res) => ok(res, await this.service.complete(req.memberId));
  getHandoff = async (req, res) => ok(res, { handoff: await this.service.getHandoff(req.memberId) });
}
