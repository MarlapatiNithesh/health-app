import { ApplicationError } from '../../errors/application-error.js';
import { parseMedicineLabel } from '../../domain/medicine-label.js';

const key = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const INTERACTION_NOT_CHECKED = { performed: false, reason: 'No drug-interaction database is connected. Ask your pharmacist or doctor.' };
const FREQUENCY_LABEL = { 1: 'once daily', 2: 'twice daily', 3: 'three times daily' };

// The AI reader's answer in the same shape the label parser produces
const toDraft = (m) => ({
  name: m.name,
  strength: m.strengthValue != null && m.strengthUnit ? { value: m.strengthValue, unit: m.strengthUnit.toLowerCase() } : null,
  form: m.form === 'other' ? null : m.form,
  frequency: m.timesPerDay ? { label: FREQUENCY_LABEL[m.timesPerDay] ?? `${m.timesPerDay} times daily`, timesPerDay: m.timesPerDay } : null,
  durationDays: m.durationDays ?? null,
  mealRule: m.mealRule === 'none' ? null : m.mealRule,
  expiry: m.expiryMonth && m.expiryYear ? { month: m.expiryMonth, year: m.expiryYear } : null,
  quantity: m.quantity ?? null,
  // the printed count when there is one; otherwise the usual pack size, labelled as an estimate
  packSize: m.quantity != null ? { count: m.quantity, source: 'printed' } : m.typicalPackSize ? { count: m.typicalPackSize, source: 'estimated' } : null,
  purpose: m.purpose || null,
  confidence: m.confidence,
  complete: Boolean(m.name),
});

/**
 * "Add medicine" by photo or prescription PDF: the AI reader lists the medicines (name, strength, how many tablets,
 * how often, before or after food), then each is checked against what the member already takes and is allergic to.
 * Plain label text is the fallback for photos when the reader is unavailable.
 */
export class MedicineScanService {
  constructor({ medicationRepo, recordsRepo, recognizeText, vision = null, now = () => new Date() }) {
    this.medicationRepo = medicationRepo;
    this.records = recordsRepo;
    this.recognizeText = recognizeText;
    this.vision = vision;
    this.now = now;
  }

  /** Typed name, no photo: ask the AI how many tablets one normal pack holds. */
  async packSize(name, dose = '', form = 'tablet') {
    if (!this.vision?.configured || !name) return { count: null, source: 'unknown' };
    try {
      const r = await this.vision.packSize({ name, dose, form });
      return r.known && r.packSize ? { count: Math.round(r.packSize), source: 'estimated', note: r.note } : { count: null, source: 'unknown' };
    } catch {
      return { count: null, source: 'unknown' };
    }
  }

  async scan(memberId, buffer, mimeType = 'image/jpeg') {
    let drafts = null;
    let source = 'ocr';
    let note = '';
    if (this.vision?.configured) {
      try {
        const result = await this.vision.analyze({ buffer, mimeType });
        source = 'ai';
        note = result.notes;
        if (!result.isMedicine || result.medicines.length === 0) {
          return {
            status: 'unreadable', source, medicines: [], draft: null, checks: [], suggestedMedication: null,
            message: 'No medicine was found in this file. Retake the photo, or enter the medicine by hand.',
            interactionCheck: INTERACTION_NOT_CHECKED,
          };
        }
        drafts = result.medicines.map(toDraft);
      } catch (err) {
        // the reader is down: a photo can still be read as plain text, a PDF cannot
        if (!this.recognizeText || mimeType === 'application/pdf') throw err;
      }
    }
    if (!drafts) {
      if (!this.recognizeText) throw new ApplicationError('Label scanning is not configured', 503, 'ocr_unavailable');
      if (mimeType === 'application/pdf') throw new ApplicationError('PDF reading is not configured', 503, 'ocr_unavailable');
      let text;
      try {
        text = await this.recognizeText(buffer);
      } catch {
        throw new ApplicationError('The photo could not be read', 422, 'unreadable_image');
      }
      drafts = [parseMedicineLabel(text)];
    }

    const [current, allergies] = await Promise.all([
      this.medicationRepo.listMedications(memberId, this.now()),
      this.records.listActiveAllergies(memberId),
    ]);
    const medicines = drafts.map((draft) => ({ ...draft, checks: this.#checks(draft, current, allergies) }));
    const first = medicines[0];
    const readable = Boolean(first.name);
    return {
      status: readable ? 'needs_review' : 'unreadable',
      source,
      message: readable
        ? (medicines.length > 1 ? `We found ${medicines.length} medicines. Choose one to fill in, then check it.` : 'Check each field against the label, then confirm.')
        : 'The name could not be read. Retake the photo or enter the medicine by hand.',
      ...(note ? { notes: note } : {}),
      draft: first,
      medicines,
      checks: first.checks,
      // No drug-interaction database is connected, so this is stated rather than implied as "cleared".
      interactionCheck: INTERACTION_NOT_CHECKED,
      suggestedMedication: first.name ? {
        name: first.name,
        dose: first.strength ? `${first.strength.value} ${first.strength.unit}` : undefined,
        frequency: first.frequency?.label,
      } : null,
    };
  }

  #checks(draft, current, allergies) {
    const name = key(draft.name);
    const duplicate = name ? current.find((m) => key(m.name) && (key(m.name).includes(name) || name.includes(key(m.name)))) : null;
    const allergy = name ? allergies.find((a) => key(a.name) && (name.includes(key(a.name)) || key(a.name).includes(name))) : null;
    const expired = draft.expiry && (draft.expiry.year < this.now().getUTCFullYear()
      || (draft.expiry.year === this.now().getUTCFullYear() && draft.expiry.month < this.now().getUTCMonth() + 1));
    const checks = [];
    if (duplicate) checks.push({ kind: 'duplicate', level: 'warning', message: `You already take ${duplicate.name}${duplicate.dose ? ` ${duplicate.dose}` : ''}`, medicationId: duplicate.id });
    if (allergy) checks.push({ kind: 'allergy', level: 'danger', message: `This looks like ${allergy.name}, which is on your allergy list` });
    if (expired) checks.push({ kind: 'expired', level: 'danger', message: 'This medicine is past its expiry date' });
    return checks;
  }
}
