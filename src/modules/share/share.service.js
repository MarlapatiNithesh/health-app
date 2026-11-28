import { ApplicationError } from '../../errors/application-error.js';
import { logger } from '../../logger.js';
import { INCLUDE_OPTIONS, SHARE_EXPIRY_DAYS } from '../../constants/care.js';
import { generateToken, sha256 } from '../auth/auth.repository.js';

const TOKEN_FORMAT = /^[a-f0-9]{64}$/;
const ITEM_LABELS = Object.fromEntries(INCLUDE_OPTIONS.map((option) => [option.key, option.label]));

export class ShareService {
  constructor({
    shareRepo,
    caregiverRepo,
    recordsService,
    memberRepo,
    emailService,
    appUrl,
    isProduction = false,
    now = () => new Date(),
  }) {
    this.shareRepo = shareRepo;
    this.caregiverRepo = caregiverRepo;
    this.recordsService = recordsService;
    this.memberRepo = memberRepo;
    this.email = emailService;
    this.appUrl = appUrl.replace(/\/+$/, '');
    this.isProduction = isProduction;
    this.now = now;
  }

  preview(memberId, include) {
    return this.recordsService.buildSummary(memberId, include).then((summary) => ({ preview: summary }));
  }

  async create(memberId, { recipients, include }) {
    const contactIds = recipients.filter((r) => r.contactId).map((r) => r.contactId);
    const contacts = new Map(
      (await this.caregiverRepo.getContactsByIds(memberId, contactIds)).map((c) => [c.id, c]),
    );

    const resolved = recipients.map((recipient) => {
      if (!recipient.contactId) {
        return { contactId: null, name: recipient.name, email: recipient.email.toLowerCase() };
      }
      const contact = contacts.get(recipient.contactId);
      if (!contact) throw new ApplicationError('Contact not found', 404, 'not_found');
      if (!contact.email) {
        throw new ApplicationError('Recipient needs an email address', 422, 'recipient_email_required', [
          { field: 'recipients', message: `${contact.name} has no email address on file` },
        ]);
      }
      return { contactId: contact.id, name: contact.name, email: contact.email };
    });

    // The snapshot is frozen at send time, so recipients see exactly what the
    // patient approved even if their records change afterwards.
    const summary = await this.recordsService.buildSummary(memberId, include);
    const issued = resolved.map((recipient) => {
      const rawToken = generateToken();
      return { ...recipient, rawToken, tokenHash: sha256(rawToken) };
    });

    const now = this.now();
    const expiresAt = new Date(now.getTime() + SHARE_EXPIRY_DAYS * 86_400_000);
    const rows = await this.shareRepo.createShares(memberId, issued, { includes: include, snapshot: summary, expiresAt });
    const tokenByHash = new Map(issued.map((entry) => [entry.tokenHash, entry.rawToken]));
    const sharedItems = include.map((key) => ITEM_LABELS[key]).join(', ');

    const shares = await Promise.all(rows.map(async (row) => {
      const rawToken = tokenByHash.get(row.tokenHash);
      const delivery = await this.#deliver(memberId, row, {
        rawToken,
        patientName: summary.patientFirstName,
        sharedItems,
      });
      if (delivery === 'failed') {
        await this.shareRepo.revokeShare(memberId, row.id);
        return {
          ...this.#shareDto({ ...row, revokedAt: now }, now),
          status: 'revoked',
          delivery: 'failed',
          devLink: undefined,
        };
      }
      const shareUrl = `${this.appUrl}/shared/${rawToken}`;
      return {
        ...this.#shareDto(row, now),
        status: 'active',
        delivery,
        url: shareUrl,
        devLink: shareUrl,
      };
    }));

    logger.info('[share] created', { memberId, count: shares.length, include });
    return { madeAt: summary.madeAtLabel, expiresInDays: SHARE_EXPIRY_DAYS, shares };
  }

  // Deliver share notice via email if configured, or report failure if the provider fails.
  async #deliver(memberId, row, { rawToken, patientName, sharedItems }) {
    if (!this.email?.sendSummaryShare) return 'not_configured';
    try {
      const result = await this.email.sendSummaryShare(row.recipientEmail, {
        recipientName: row.recipientName,
        patientName,
        token: rawToken,
        sharedItems,
        expiresInDays: SHARE_EXPIRY_DAYS,
      });
      return result?.delivered ? 'sent' : 'failed';
    } catch (err) {
      logger.warn('[share] email sending failed', { error: err.message, shareId: row.id });
      return 'failed';
    }
  }

  async list(memberId) {
    const now = this.now();
    const rows = await this.shareRepo.listShares(memberId);
    return { items: rows.map((row) => this.#shareDto(row, now)) };
  }

  async revoke(memberId, shareId) {
    const row = await this.shareRepo.revokeShare(memberId, shareId);
    if (!row) throw new ApplicationError('Share not found', 404, 'not_found');
    return { share: this.#shareDto(row, this.now()) };
  }

  // Public, unauthenticated: the unguessable token is the credential.
  async resolve(token) {
    if (!TOKEN_FORMAT.test(token ?? '')) throw new ApplicationError('Link not found', 404, 'not_found');
    const tokenHash = sha256(token);

    const share = await this.shareRepo.consumeShare(tokenHash, this.now());
    if (!share) {
      const state = await this.shareRepo.getShareState(tokenHash);
      if (!state) throw new ApplicationError('Link not found', 404, 'not_found');
      const reason = state.revokedAt ? 'revoked' : state.viewedAt ? 'used' : 'expired';
      throw new ApplicationError('This link is no longer available', 410, 'link_unavailable', [{ reason }]);
    }
    return {
      recipientName: share.recipientName,
      sharedAt: share.createdAt,
      expiresAt: share.expiresAt,
      summary: share.snapshot,
    };
  }

  #shareDto(row, now) {
    let status = 'active';
    if (row.revokedAt) status = 'revoked';
    else if (row.viewedAt) status = 'viewed';
    else if (new Date(row.expiresAt) <= now) status = 'expired';
    return {
      id: row.id,
      recipient: { name: row.recipientName, email: row.recipientEmail, contactId: row.contactId },
      includes: row.includes,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      viewedAt: row.viewedAt,
      revokedAt: row.revokedAt,
      status,
    };
  }
}
