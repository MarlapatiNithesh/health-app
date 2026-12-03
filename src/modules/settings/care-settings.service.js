import { ApplicationError } from '../../errors/application-error.js';
import { globalCache } from '../../cache/cache-manager.js';
import { conditionKeys, resolveSettings } from '../../domain/care-settings.js';

/**
 * Loads a member's context once per request: profile basics, the resolved care
 * settings (stored values over condition-driven defaults) and active conditions.
 */
export class CareSettingsService {
  constructor({ memberRepo, recordsRepo, caregiverRepo = null }) {
    this.memberRepo = memberRepo;
    this.recordsRepo = recordsRepo;
    this.caregiverRepo = caregiverRepo;
  }

  async load(memberId) {
    const fetchFresh = async () => {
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
    };
    if (process.env.NODE_ENV === 'test') return fetchFresh();
    return globalCache.coalesce(`settings:${memberId}`, fetchFresh, 60_000);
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
    if (caregiverId && this.caregiverRepo) {
      const [contact] = await this.caregiverRepo.getContactsByIds(memberId, [caregiverId]);
      if (!contact) throw new ApplicationError('Caregiver contact not found', 404, 'not_found');
    }

    await this.memberRepo.mergeCareSettings(memberId, next);
    globalCache.invalidate(`settings:${memberId}`);
    return this.get(memberId);
  }
}
