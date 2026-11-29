import { insightAcceptBody, parse, readingBody, readingsQuery, vitalsHistoryQuery, vitalsSeriesQuery } from '../../validation/schemas.js';

export class VitalsController {
  constructor(vitalsService) {
    this.vitals = vitalsService;
  }

  getDashboard = async (req, res) => {
    res.json({ status: 'ok', ...(await this.vitals.getDashboard(req.memberId)) });
  };

  getSleep = async (req, res) => {
    res.json({ status: 'ok', sleep: await this.vitals.getSleep(req.memberId) });
  };

  logReading = async (req, res) => {
    const body = parse(readingBody, req.body);
    const result = await this.vitals.logReading(req.memberId, body);
    res.status(result.duplicate ? 200 : 201).json({ status: 'ok', ...result });
  };

  listReadings = async (req, res) => {
    res.json({ status: 'ok', ...(await this.vitals.listReadings(req.memberId, parse(readingsQuery, req.query))) });
  };

  getHistory = async (req, res) => {
    res.json({ status: 'ok', ...(await this.vitals.getHistory(req.memberId, parse(vitalsHistoryQuery, req.query))) });
  };

  getSeries = async (req, res) => {
    res.json({ status: 'ok', ...(await this.vitals.getSeries(req.memberId, parse(vitalsSeriesQuery, req.query))) });
  };

  acceptInsight = async (req, res) => {
    const body = parse(insightAcceptBody, req.body);
    res.json({ status: 'ok', ...(await this.vitals.acceptInsight(req.memberId, body)) });
  };
}
