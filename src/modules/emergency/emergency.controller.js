import { emergencyAlertBody, emergencyListQuery, parse } from '../../validation/schemas.js';

export class EmergencyController {
  constructor(emergencyService) {
    this.emergency = emergencyService;
  }

  getOverview = async (req, res) => {
    res.json({ status: 'ok', ...(await this.emergency.getOverview(req.memberId)) });
  };

  createAlert = async (req, res) => {
    const body = parse(emergencyAlertBody, req.body);
    res.status(201).json({ status: 'ok', ...(await this.emergency.createAlert(req.memberId, body)) });
  };

  listAlerts = async (req, res) => {
    res.json({ status: 'ok', ...(await this.emergency.listAlerts(req.memberId, parse(emergencyListQuery, req.query))) });
  };
}
