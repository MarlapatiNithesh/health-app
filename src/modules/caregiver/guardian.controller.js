import { ok } from '../../middleware/async-handler.js';
import { idParam, parse } from '../../validation/schemas.js';
import { clampInt } from '../../util/paging.js';
import {
  acknowledgeAlertBody,
  addressBody,
  guardianBody,
  guardianTriggersBody,
  guardianUpdateBody,
  preferredPharmacyBody,
} from './guardian.validation.js';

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
  acceptInvite = async (req, res) => ok(res, await this.service.acceptInvite(req.memberId, req.body?.token));

  dispatchRefill = async (req, res) => ok(res, await this.service.dispatchRefillRequest(req.memberId, req.body), 201);
  listRefills = async (req, res) => ok(res, await this.service.listRefillRequests(req.memberId));
  getRefillByToken = async (req, res) => ok(res, await this.service.getRefillByToken(req.params.token));
  confirmRefillOrder = async (req, res) => ok(res, await this.service.confirmRefillOrder(req.params.token, req.body));
  deliverRefillByToken = async (req, res) => ok(res, await this.service.markRefillDelivered(req.params.token, { byId: false }));

  // Addresses (patient's own + guardian-managed)
  listAddresses = async (req, res) => ok(res, await this.service.listAddresses(req.memberId));
  addAddress = async (req, res) => ok(res, await this.service.addAddress(req.memberId, parse(addressBody, req.body)), 201);
  removeAddress = async (req, res) => ok(res, await this.service.removeAddress(req.memberId, parse(idParam, req.params).id));

  // Guardian Mode (100% guarded patient views & actions)
  watching = async (req, res) => ok(res, await this.service.getWatching(req.memberId));
  patientOverview = async (req, res) => ok(res, await this.service.getPatientOverview(req.memberId, req.params.patientId));
  startWatchingRefill = async (req, res) => ok(res, await this.service.startWatchingRefill(req.memberId, req.params.patientId, req.body ?? {}), 201);
  deliverWatchingRefill = async (req, res) => ok(res, await this.service.markRefillDelivered(req.params.refillId, { byId: true, guardianMemberId: req.memberId }));
  acknowledgeAlert = async (req, res) => ok(res, await this.service.acknowledgePatientAlert(req.memberId, req.params.patientId, parse(acknowledgeAlertBody, req.body)));
  assistedTakeDose = async (req, res) => ok(res, await this.service.assistedTakeDose(req.memberId, req.params.patientId, req.params.doseId));
  assistedCompleteMeal = async (req, res) => ok(res, await this.service.assistedCompleteMeal(req.memberId, req.params.patientId, req.params.mealTaskId));
  addWatchingAddress = async (req, res) => ok(res, await this.service.addPatientAddressAsGuardian(req.memberId, req.params.patientId, parse(addressBody, req.body)), 201);
  nearbyPharmacies = async (req, res) => ok(res, await this.service.discoverNearbyPharmacies(req.memberId, req.params.patientId, {
    lat: req.query.lat != null ? Number(req.query.lat) : null,
    lng: req.query.lng != null ? Number(req.query.lng) : null,
    pincode: req.query.pincode || null,
  }));
  savePharmacy = async (req, res) => ok(res, await this.service.savePatientPharmacy(req.memberId, req.params.patientId, parse(preferredPharmacyBody, req.body)), 201);
}
