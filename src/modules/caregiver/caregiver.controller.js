import { contactBody, idParam, parse } from '../../validation/schemas.js';

export class CaregiverController {
  constructor(caregiverService) {
    this.caregivers = caregiverService;
  }

  list = async (req, res) => {
    res.json({ status: 'ok', ...(await this.caregivers.listContacts(req.memberId)) });
  };

  create = async (req, res) => {
    const body = parse(contactBody, req.body);
    res.status(201).json({ status: 'ok', ...(await this.caregivers.createContact(req.memberId, body)) });
  };

  remove = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.caregivers.deleteContact(req.memberId, id)) });
  };
}
