import {
  adherenceQuery,
  batchRefillBody,
  careSettingsBody,
  historyDaysQuery,
  idParam,
  medicationContinuationBody,
  medicationCreateBody,
  medicationRenewBody,
  medicationUpdateBody,
  parse,
  sideEffectBody,
  snoozeBody,
  takeDoseBody,
} from '../../validation/schemas.js';

export class MedicationController {
  constructor(medicationService, settingsService) {
    this.care = medicationService;
    this.settings = settingsService;
  }

  getSettings = async (req, res) => {
    res.json({ status: 'ok', ...(await this.settings.get(req.memberId)) });
  };

  updateSettings = async (req, res) => {
    const patch = parse(careSettingsBody, req.body);
    res.json({ status: 'ok', ...(await this.settings.update(req.memberId, patch)) });
  };

  requestRefills = async (req, res) => {
    const { medicationIds } = parse(batchRefillBody, req.body);
    res.json({ status: 'ok', ...(await this.care.requestRefills(req.memberId, medicationIds)) });
  };

  getPlan = async (req, res) => {
    res.json({ status: 'ok', ...(await this.care.getCarePlan(req.memberId)) });
  };

  takeDose = async (req, res) => {
    const { id } = parse(idParam, req.params);
    const body = parse(takeDoseBody, req.body);
    res.json({ status: 'ok', ...(await this.care.takeDose(req.memberId, id, body)) });
  };

  snoozeDose = async (req, res) => {
    const { id } = parse(idParam, req.params);
    const body = parse(snoozeBody, req.body);
    res.json({ status: 'ok', ...(await this.care.snoozeDose(req.memberId, id, body)) });
  };

  skipDose = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.care.skipDose(req.memberId, id)) });
  };

  completeMeal = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.care.completeMeal(req.memberId, id)) });
  };

  snoozeMeal = async (req, res) => {
    const { id } = parse(idParam, req.params);
    const body = parse(snoozeBody, req.body);
    res.json({ status: 'ok', ...(await this.care.snoozeMeal(req.memberId, id, body)) });
  };

  skipMeal = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.care.skipMeal(req.memberId, id)) });
  };

  listMedications = async (req, res) => {
    res.json({ status: 'ok', ...(await this.care.listMedications(req.memberId)) });
  };

  createMedication = async (req, res) => {
    const body = parse(medicationCreateBody, req.body);
    res.status(201).json({ status: 'ok', ...(await this.care.createMedication(req.memberId, body)) });
  };

  updateMedication = async (req, res) => {
    const { id } = parse(idParam, req.params);
    const body = parse(medicationUpdateBody, req.body);
    res.json({ status: 'ok', ...(await this.care.updateMedication(req.memberId, id, body)) });
  };

  stopMedication = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.care.stopMedication(req.memberId, id)) });
  };

  requestRefill = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.care.requestRefill(req.memberId, id)) });
  };

  respondToContinuation = async (req, res) => {
    const { id } = parse(idParam, req.params);
    const body = parse(medicationContinuationBody, req.body);
    res.json({ status: 'ok', ...(await this.care.respondToContinuation(req.memberId, id, body)) });
  };

  renewPrescription = async (req, res) => {
    const { id } = parse(idParam, req.params);
    const body = parse(medicationRenewBody, req.body);
    res.status(201).json({ status: 'ok', ...(await this.care.renewPrescription(req.memberId, id, body)) });
  };

  getDoseHistory = async (req, res) => {
    const { days } = parse(historyDaysQuery, req.query);
    res.json({ status: 'ok', ...(await this.care.getDoseHistory(req.memberId, { days })) });
  };

  getMedicationAdherence = async (req, res) => {
    const { id } = parse(idParam, req.params);
    const { days } = parse(adherenceQuery, req.query);
    res.json({ status: 'ok', ...(await this.care.getMedicationAdherence(req.memberId, id, { days })) });
  };

  logMedicationSideEffect = async (req, res) => {
    const { id } = parse(idParam, req.params);
    const body = parse(sideEffectBody, req.body);
    res.status(201).json({ status: 'ok', ...(await this.care.logMedicationSideEffect(req.memberId, id, body)) });
  };

}
