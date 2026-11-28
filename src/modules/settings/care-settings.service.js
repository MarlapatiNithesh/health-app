import { ApplicationError } from '../../errors/application-error.js';
import { conditionKeys, resolveSettings } from '../../domain/care-settings.js';

/**
 * Loads a member's context once per request: profile basics, the resolved care
 * settings (stored values over condition-driven defaults) and active conditions.
 */
export class CareSettingsService {
  constructor({ memberRepo, recordsRepo, shareRepo = null }) {
    this.memberRepo = memberRepo;
    this.recordsRepo = recordsRepo;
    this.shareRepo = shareRepo;
  }

  async load(memberId) {
    const [member, conditions] = await Promise.all([
      this.memberRepo.getHomeContext(memberId),
      this.recordsRepo.listActiveConditions(memberId),
    ]);
    if (!member) throw new ApplicationError('User not found', 404, 'user_not_found');

    const conditionNames = [
      ...conditions.map((c) => c.name),
      ...(Array.isArray(member.healthBaseline?.conditions) ? member.healthBaseline.conditions : []),
    ];
    const keys = conditionKeys(conditionNames);
    return {
      member,
      timeZone: member.timezone || 'UTC',
      conditions,
      conditionKeys: keys,
      settings: resolveSettings(member.careSettings ?? {}, keys),
    };
  }

  async get(memberId) {
    const { settings } = await this.load(memberId);
    return { settings };
  }

  async update(memberId, patch) {
    const { member } = await this.load(memberId);
    const stored = member.careSettings ?? {};
    const next = {};

    for (const [key, value] of Object.entries(patch)) {
      next[key] = ['goals', 'missedDose'].includes(key) ? { ...(stored[key] ?? {}), ...value } : value;
    }

    const caregiverId = next.missedDose?.caregiverContactId;
    if (caregiverId && this.shareRepo) {
      const [contact] = await this.shareRepo.getContactsByIds(memberId, [caregiverId]);
      if (!contact) throw new ApplicationError('Caregiver contact not found', 404, 'not_found');
    }

    await this.memberRepo.mergeCareSettings(memberId, next);
    return this.get(memberId);
  }
}
