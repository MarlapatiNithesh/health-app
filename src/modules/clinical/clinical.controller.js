import { asyncHandler } from '../../middleware/async-handler.js';
import { ApplicationError } from '../../errors/application-error.js';
import { ClinicalService } from './clinical.service.js';
import { clampInt } from '../../util/paging.js';

/** The caller may only address their own record, as "me" or by their own id. */
function ownPatientId(req) {
  const raw = req.params.patientId || req.memberId;
  const patientId = raw === 'me' ? req.memberId : raw;
  if (patientId !== req.memberId) {
    throw new ApplicationError('Forbidden: Cannot access another patient record', 403, 'forbidden');
  }
  return patientId;
}

export class ClinicalController {
  constructor(clinicalServiceOrRepo) {
    if (clinicalServiceOrRepo instanceof ClinicalService) {
      this.clinicalService = clinicalServiceOrRepo;
    } else {
      this.clinicalService = new ClinicalService(clinicalServiceOrRepo);
    }
  }

  getProfile = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req);
    const patient = await this.clinicalService.getProfile(patientId);
    res.json({ patient });
  });

  updateProfile = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req);
    const patient = await this.clinicalService.updateProfile(patientId, req.body || {});
    res.json({ patient });
  });

  getConditions = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req);
    const conditions = await this.clinicalService.getConditions(patientId);
    res.json({ conditions });
  });

  addCondition = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req);
    const record = await this.clinicalService.addCondition(patientId, req.body || {});
    Promise.resolve(this.onDietInputsChanged?.(patientId)).catch(() => {});
    res.status(201).json({ condition: record });
  });

  getMedications = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req);
    const medications = await this.clinicalService.getMedications(patientId);
    res.json({ medications });
  });

  addMedication = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req);
    const record = await this.clinicalService.addMedication(patientId, req.body || {});
    Promise.resolve(this.onDietInputsChanged?.(patientId)).catch(() => {});
    res.status(201).json({ medication: record });
  });

  getAllergies = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req);
    const allergies = await this.clinicalService.getAllergies(patientId);
    res.json({ allergies });
  });

  addAllergy = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req);
    const record = await this.clinicalService.addAllergy(patientId, req.body || {});
    Promise.resolve(this.onDietInputsChanged?.(patientId)).catch(() => {});
    res.status(201).json({ allergy: record });
  });

  getLabs = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req);
    const labs = await this.clinicalService.getLabs(patientId);
    res.json({ labs });
  });

  addLab = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req);
    const record = await this.clinicalService.addLab(patientId, req.body || {});
    res.status(201).json({ lab: record });
  });

  getContext = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req);
    const context = await this.clinicalService.getPatientContext(patientId);
    res.json({ context });
  });

  getTimeline = asyncHandler(async (req, res) => {
    const patientId = ownPatientId(req);
    const limit = clampInt(req.query.limit, { min: 1, max: 200, fallback: 50 });
    const timeline = await this.clinicalService.getTimeline(patientId, limit);
    res.json({ timeline });
  });

  getConsent = asyncHandler(async (req, res) => {
    let { scope } = req.params;
    const aliases = {
      data_sharing: 'data_access',
      telemetry_analytics: 'wearable_sync',
      wearables: 'wearable_sync',
      clinical_ai: 'ai_processing',
      ai_triage: 'ai_processing',
      documents: 'document_upload',
    };
    if (scope && aliases[scope]) {
      scope = aliases[scope];
    }
    const consent = await this.clinicalService.getConsent(req.memberId, scope);
    if (!consent) {
      return res.json({
        consent: {
          memberId: req.memberId,
          scope,
          granted: false,
          grantedAt: null,
          revokedAt: null,
        },
      });
    }
    res.json({ consent });
  });

  setConsent = asyncHandler(async (req, res) => {
    let scope = req.params.scope || req.body?.scope;
    const aliases = {
      data_sharing: 'data_access',
      telemetry_analytics: 'wearable_sync',
      wearables: 'wearable_sync',
      clinical_ai: 'ai_processing',
      ai_triage: 'ai_processing',
      documents: 'document_upload',
    };
    if (!scope || scope === 'global' || scope === 'all') {
      scope = 'global';
    } else if (aliases[scope]) {
      scope = aliases[scope];
    }

    const granted = req.body?.granted !== undefined ? Boolean(req.body.granted) : true;
    const consent = await this.clinicalService.setConsent(req.memberId, scope, granted);
    res.json({ consent });
  });
}
