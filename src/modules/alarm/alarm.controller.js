import { ok } from '../../middleware/async-handler.js';
import { parse } from '../../validation/schemas.js';
import { alarmSettingsBody } from './alarm.validation.js';

export class AlarmController {
  constructor(service) { this.service = service; }

  get = async (req, res) => ok(res, { alarms: await this.service.get(req.memberId) });
  update = async (req, res) => ok(res, { alarms: await this.service.update(req.memberId, parse(alarmSettingsBody, req.body)) });
}
