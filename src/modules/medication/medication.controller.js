import {
  adherenceQuery,
  appointmentCreateBody,
  batchRefillBody,
  careSettingsBody,
  appointmentListQuery,
  appointmentUpdateBody,
  contactBody,
  historyDaysQuery,
  idParam,
  medicationCreateBody,
  medicationUpdateBody,
  parse,
  sideEffectBody,
  snoozeBody,
  takeDoseBody,
} from '../../validation/schemas.js';

export class CareController {
  constructor(careService, settingsService) {
    this.care = careService;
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

  requestRefill = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.care.requestRefill(req.memberId, id)) });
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

  listAppointments = async (req, res) => {
    const query = parse(appointmentListQuery, req.query);
    res.json({ status: 'ok', ...(await this.care.listAppointments(req.memberId, query)) });
  };

  createAppointment = async (req, res) => {
    const body = parse(appointmentCreateBody, req.body);
    res.status(201).json({ status: 'ok', ...(await this.care.createAppointment(req.memberId, body)) });
  };

  updateAppointment = async (req, res) => {
    const { id } = parse(idParam, req.params);
    const body = parse(appointmentUpdateBody, req.body);
    res.json({ status: 'ok', ...(await this.care.updateAppointment(req.memberId, id, body)) });
  };

  cancelAppointment = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.care.cancelAppointment(req.memberId, id)) });
  };

  listContacts = async (req, res) => {
    res.json({ status: 'ok', ...(await this.care.listContacts(req.memberId)) });
  };

  createContact = async (req, res) => {
    const body = parse(contactBody, req.body);
    res.status(201).json({ status: 'ok', ...(await this.care.createContact(req.memberId, body)) });
  };

  deleteContact = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.care.deleteContact(req.memberId, id)) });
  };
}
