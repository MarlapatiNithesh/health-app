import { asyncHandler } from '../../middleware/async-handler.js';
import { ApplicationError } from '../../errors/application-error.js';
import { EncounterService } from './encounter.service.js';
import { encounterCreateBody, parse } from '../../validation/schemas.js';
import { clampInt } from '../../util/paging.js';

/** A caller may name themselves explicitly, but never anybody else. */
function ownPatientId(requested, memberId) {
  if (requested !== undefined && requested !== null && requested !== '' && requested !== memberId) {
    throw new ApplicationError('Forbidden: Cannot access another patient record', 403, 'forbidden');
  }
  return memberId;
}

export class EncounterController {
  constructor(encounterServiceOrRepo) {
    if (encounterServiceOrRepo instanceof EncounterService) {
      this.encounterService = encounterServiceOrRepo;
    } else {
      this.encounterService = new EncounterService(encounterServiceOrRepo);
    }
  }

  createEncounter = asyncHandler(async (req, res) => {
    const body = parse(encounterCreateBody, req.body ?? {});
    const patientId = ownPatientId(body.patientId, req.memberId);
    const encounter = await this.encounterService.createEncounter(patientId, body);
    res.status(201).json(encounter);
  });

  getEncounter = asyncHandler(async (req, res) => {
    const encounterId = req.params.encounterId || req.params.id;
    const encounter = await this.encounterService.getEncounter(req.memberId, encounterId);
    res.json(encounter);
  });

  listEncounters = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req.query.patientId, req.memberId);
    const limit = clampInt(req.query.limit, { min: 1, max: 100, fallback: 20 });
    const encounters = await this.encounterService.listEncounters(patientId, limit);
    res.json({ encounters });
  });

  listConversations = asyncHandler(async (req, res) => {
    const limit = clampInt(req.query.limit, { min: 1, max: 100, fallback: 30 });
    res.json({ status: 'ok', items: await this.encounterService.listConversations(req.memberId, limit) });
  });

  updateStatus = asyncHandler(async (req, res) => {
    const encounterId = req.params.encounterId || req.params.id;
    const updated = await this.encounterService.updateStatus(req.memberId, encounterId, req.body || {});
    res.json(updated);
  });

  postMessage = asyncHandler(async (req, res) => {
    const encounterId = req.params.encounterId || req.params.id;
    const message = await this.encounterService.postMessage(req.memberId, encounterId, req.body || {});
    res.status(201).json(message);
  });

  getSymptomState = asyncHandler(async (req, res) => {
    const encounterId = req.params.encounterId || req.params.id;
    const state = await this.encounterService.getSymptomState(req.memberId, encounterId);
    res.json(state);
  });

  updateSymptomState = asyncHandler(async (req, res) => {
    const encounterId = req.params.encounterId || req.params.id;
    const updated = await this.encounterService.updateSymptomState(req.memberId, encounterId, req.body || {});
    res.json(updated);
  });
}
