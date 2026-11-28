import { ApplicationError } from '../../errors/application-error.js';
import { parseMedicineLabel } from '../../domain/medicine-label.js';

const key = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** "Add medicine" by photo: reads the label and checks it against what the member already takes and is allergic to. */
export class MedicineScanService {
  constructor({ medicationRepo, recordsRepo, recognizeText, now = () => new Date() }) {
    this.medicationRepo = medicationRepo;
    this.records = recordsRepo;
    this.recognizeText = recognizeText;
    this.now = now;
  }

  async scan(memberId, buffer) {
    if (!this.recognizeText) throw new ApplicationError('Label scanning is not configured', 503, 'ocr_unavailable');
    let text;
    try {
      text = await this.recognizeText(buffer);
    } catch {
      throw new ApplicationError('The photo could not be read', 422, 'unreadable_image');
    }
    const draft = parseMedicineLabel(text);
    const [current, allergies] = await Promise.all([this.medicationRepo.listMedications(memberId, this.now()), this.records.listActiveAllergies(memberId)]);

    const name = key(draft.name);
    const duplicate = name ? current.find((m) => key(m.name) && (key(m.name).includes(name) || name.includes(key(m.name)))) : null;
    const allergy = name ? allergies.find((a) => key(a.name) && (name.includes(key(a.name)) || key(a.name).includes(name))) : null;
    const expired = draft.expiry && (draft.expiry.year < this.now().getUTCFullYear()
      || (draft.expiry.year === this.now().getUTCFullYear() && draft.expiry.month < this.now().getUTCMonth() + 1));

    const checks = [];
    if (duplicate) checks.push({ kind: 'duplicate', level: 'warning', message: `You already take ${duplicate.name}${duplicate.dose ? ` ${duplicate.dose}` : ''}`, medicationId: duplicate.id });
    if (allergy) checks.push({ kind: 'allergy', level: 'danger', message: `This looks like ${allergy.name}, which is on your allergy list` });
    if (expired) checks.push({ kind: 'expired', level: 'danger', message: 'This medicine is past its expiry date' });
    return {
      status: draft.complete ? 'needs_review' : 'unreadable',
      message: draft.complete ? 'Check each field against the label, then confirm.' : 'The name or strength could not be read. Retake the photo or enter them by hand.',
      draft,
      checks,
      // No drug-interaction database is connected, so this is stated rather than implied as "cleared".
      interactionCheck: { performed: false, reason: 'No drug-interaction database is connected. Ask your pharmacist or doctor.' },
      suggestedMedication: draft.name ? {
        name: draft.name,
        dose: draft.strength ? `${draft.strength.value} ${draft.strength.unit}` : undefined,
        frequency: draft.frequency?.label,
      } : null,
    };
  }
}
