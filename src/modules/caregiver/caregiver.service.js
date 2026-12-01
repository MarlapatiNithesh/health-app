import { notFound } from '../../errors/application-error.js';

/** The member's care team: doctors, family and carers they can contact. */
export class CaregiverService {
  constructor({ caregiverRepo }) {
    this.caregiverRepo = caregiverRepo;
  }

  async listContacts(memberId) {
    return { items: await this.caregiverRepo.listContacts(memberId) };
  }

  async createContact(memberId, input) {
    return { contact: await this.caregiverRepo.createContact(memberId, input) };
  }

  async deleteContact(memberId, contactId) {
    if (!(await this.caregiverRepo.deleteContact(memberId, contactId))) throw notFound('Contact');
    return { id: contactId, deleted: true };
  }
}
