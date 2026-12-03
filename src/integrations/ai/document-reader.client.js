import { z } from 'zod';
import { ApplicationError } from '../../errors/application-error.js';
import { logger } from '../../logger.js';

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
export const DOCUMENT_TYPES = ['prescription', 'lab_report', 'discharge_summary', 'imaging', 'doctor_note', 'other'];
const MEAL_RULES = ['before_meal', 'after_meal', 'with_food', 'empty_stomach', 'none'];

const text = (max) => z.string().trim().max(max);
const optText = (max) => text(max).nullish().transform((v) => (v ? v : null));

const medicineSchema = z.object({
  name: text(120).min(1),
  strength: optText(40),
  form: text(30).default('other'),
  unitsPerPack: z.number().finite().min(1).max(1000).nullish().transform((v) => (v == null ? null : Math.round(v))),
  unitLabel: optText(20),
  prescribedQuantity: z.number().finite().min(1).max(2000).nullish().transform((v) => (v == null ? null : Math.round(v))),
  timesPerDay: z.number().finite().min(0).max(8).nullish().transform((v) => (v == null ? null : v)),
  dosePattern: optText(40),
  durationDays: z.number().finite().min(1).max(730).nullish().transform((v) => (v == null ? null : Math.round(v))),
  mealRule: z.enum(MEAL_RULES).catch('none').default('none'),
  instructions: optText(200),
  legibility: z.number().finite().min(0).max(1).default(0.5),
  usedFor: optText(80),
  alternatives: z.array(text(80)).max(3).default([]),
});

const labSchema = z.object({
  name: text(120).min(1),
  value: optText(40),
  unit: optText(30),
  referenceRange: optText(60),
});

const readingSchema = z.object({
  documentType: z.enum(DOCUMENT_TYPES).catch('other'),
  clinic: optText(160), doctorName: optText(120), doctorRegNo: optText(40),
  patientName: optText(120), patientAge: optText(20), patientSex: optText(20),
  documentDate: optText(20),
  vitals: z.object({ pulse: optText(20), bp: optText(20), spo2: optText(20), temperatureText: optText(20), weightKg: optText(20) }).nullish(),
  complaints: z.array(text(200)).max(20).default([]),
  history: z.array(text(200)).max(20).default([]),
  diagnoses: z.array(text(160)).max(20).default([]),
  testsAdvised: z.array(text(120)).max(40).default([]),
  labResults: z.array(labSchema).max(150).default([]),
  medicines: z.array(medicineSchema).max(40).default([]),
  advice: z.array(text(240)).max(20).default([]),
  plan: optText(240), followUp: optText(160),
  unclear: z.array(text(200)).max(20).default([]),
});

const STR = { type: 'STRING' };
const NSTR = { type: 'STRING', nullable: true };
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['documentType', 'medicines', 'testsAdvised', 'labResults'],
  properties: {
    documentType: { type: 'STRING', enum: DOCUMENT_TYPES },
    clinic: NSTR, doctorName: NSTR, doctorRegNo: NSTR, patientName: NSTR, patientAge: NSTR, patientSex: NSTR, documentDate: NSTR,
    vitals: { type: 'OBJECT', nullable: true, properties: { pulse: NSTR, bp: NSTR, spo2: NSTR, temperatureText: NSTR, weightKg: NSTR } },
    complaints: { type: 'ARRAY', items: STR }, history: { type: 'ARRAY', items: STR }, diagnoses: { type: 'ARRAY', items: STR },
    testsAdvised: { type: 'ARRAY', items: STR },
    labResults: { type: 'ARRAY', items: { type: 'OBJECT', required: ['name'], properties: { name: STR, value: NSTR, unit: NSTR, referenceRange: NSTR } } },
    medicines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['name', 'form', 'mealRule', 'legibility'],
        properties: {
          name: STR, strength: NSTR, form: STR,
          unitsPerPack: { type: 'NUMBER', nullable: true },
          unitLabel: NSTR,
          prescribedQuantity: { type: 'NUMBER', nullable: true },
          timesPerDay: { type: 'NUMBER', nullable: true }, dosePattern: NSTR,
          durationDays: { type: 'NUMBER', nullable: true }, mealRule: { type: 'STRING', enum: MEAL_RULES }, instructions: NSTR, legibility: { type: 'NUMBER' },
          usedFor: NSTR, alternatives: { type: 'ARRAY', items: STR },
        },
      },
    },
    advice: { type: 'ARRAY', items: STR }, plan: NSTR, followUp: NSTR, unclear: { type: 'ARRAY', items: STR },
  },
};

const PROMPT = `You read photos and scans of medical papers for a patient's health app: doctor's prescriptions (often HANDWRITTEN, possibly several pages), lab reports, discharge summaries and doctor notes. Read every page carefully, including handwriting.

First decide documentType:
- prescription: a doctor's note that advises medicines or tests, even if no numbers appear. Tests that are only ADVISED or ORDERED (for example "CBC, serology") are NOT results.
- lab_report: only when the paper shows measured results (a value printed for each test).
- discharge_summary, imaging, doctor_note, other.

Then extract:
- clinic, doctorName, doctorRegNo, patientName, patientAge, patientSex, documentDate (YYYY-MM-DD; Indian dates are day/month/year).
- vitals written on the paper: pulse, bp, spo2, temperatureText, weightKg. Copy what is written; null if blank.
- complaints and history (short phrases), diagnoses (only if the doctor wrote a diagnosis).
- testsAdvised: each test the doctor asks for, ONE test per entry, spelled out in full (CBC = Complete blood count, HBsAg = Hepatitis B surface antigen, HCV = Hepatitis C virus, HIV). Split a group such as "Serology (HBsAg, HIV, HCV)" into its separate tests. Never put an advised test in labResults.
- labResults: only for a lab report: each test with the value that is printed, its unit and reference range. Empty for a prescription.
- medicines: EVERY medicine, one entry each, in the order written. For each: name (the brand or generic name as a pharmacist would spell it; correct an obvious handwriting slip to the real product name only if you are confident), strength (for example "40 mg", null if not written for THIS medicine), form (tablet, capsule, syrup, ear drops, eye drops, nasal drops, ointment, cream, injection, inhaler, other), unitsPerPack (how many tablets or capsules one standard pharmacy strip/sheet of that exact brand and strength holds, e.g. 10 or 15; null if liquid/drops/unknown), unitLabel ("tablet", "capsule", "ml", "drops", or null), prescribedQuantity (total tablets/doses printed if written on the paper like "x 15 tabs", else null), timesPerDay (from patterns such as 1-0-1, 1x2, BD, TDS, OD, 1-1-1; null when no frequency is written), dosePattern as written, durationDays (from "5d", "x5 days", "10 days"; null if not written), mealRule (before_meal, after_meal, with_food, empty_stomach, none), instructions (for example "3 drops, 3 times a day"), legibility (0 to 1: how sure you are that the NAME is spelled right), alternatives (up to 2 other real medicine names the handwriting could be, only when legibility is below 0.8, otherwise empty), usedFor (what that medicine is usually used for, 2 to 5 plain words such as "pain and swelling", "acid reflux", "antibiotic", "vitamin", "ear wax"; null if you are not sure).
- Before you answer, count the medicine lines on the paper (every line that starts with Tab, Tablet, Cap, Syp, Inj, E/D, Oint or a tick or bullet) and make sure medicines has that many entries. A line with a second medicine written over or beside it is TWO entries. Do not skip a medicine because the handwriting is poor.
- Each medicine has its OWN strength, frequency and duration. Never copy one medicine's strength or frequency onto another.
- advice: other instructions (for example keep the ear dry), plan, followUp ("review after 5-6 days").
- unclear: short notes about anything you could not read. Never invent a medicine, strength or number that is not on the paper. If a word is illegible, still include the entry with a low legibility and put what you can read in name.
Reply with JSON only.`;

const isoDate = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && !Number.isNaN(Date.parse(value)) ? value : null);

/** Times a day from a written pattern ("1-0-1", "1x2", "BD", "TDS") when the model did not give one. */
export function timesFromPattern(pattern) {
  const p = String(pattern ?? '').toLowerCase().replace(/\s+/g, '');
  if (!p) return null;
  const dashes = p.match(/^(\d)[-–](\d)[-–](\d)(?:[-–](\d))?$/);
  if (dashes) return dashes.slice(1).filter((x) => x != null).reduce((s, x) => s + (Number(x) > 0 ? 1 : 0), 0) || null;
  const times = p.match(/(?:^|[^\d])1?x(\d)\b|(\d)x(\d)\b/);
  if (times) return Number(times[1] ?? times[3]);
  if (/^(od|qd|daily|once)/.test(p)) return 1;
  if (/^(bd|bid|twice)/.test(p)) return 2;
  if (/^(tds|tid|thrice)/.test(p)) return 3;
  if (/^(qid)/.test(p)) return 4;
  return null;
}

const norm = (t) => String(t ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
function distance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) for (let j = 1; j <= b.length; j += 1) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}
const similar = (a, b) => {
  const x = norm(a); const y = norm(b);
  if (!x || !y) return 0;
  return 1 - distance(x, y) / Math.max(x.length, y.length);
};

/**
 * Two readers read the same paper. Where they agree on a medicine name it is trusted; where they differ, the
 * first reader's name is kept, the other is offered as an alternative, and the entry is marked "please check".
 * A medicine only one reader saw is still listed (marked "please check") so nothing written is lost.
 */
export function mergeReadings(a, b) {
  // Pair each medicine of reader A with the line of reader B that describes the same entry: by name, how often,
  // for how long, the form, and the order written. Best pairs first; leftovers are paired in written order.
  const score = (m, o, i, j) => 0.55 * similar(m.name, o.name)
    + (m.timesPerDay != null && m.timesPerDay === o.timesPerDay ? 0.15 : 0)
    + (m.durationDays != null && m.durationDays === o.durationDays ? 0.15 : 0)
    + (norm(m.form) === norm(o.form) ? 0.1 : 0)
    + 0.05 * (1 - Math.abs(i - j) / Math.max(a.medicines.length, b.medicines.length, 1));
  const pairs = [];
  a.medicines.forEach((m, i) => b.medicines.forEach((o, j) => pairs.push({ i, j, sc: score(m, o, i, j) })));
  pairs.sort((x, y) => y.sc - x.sc);
  const matchA = new Map(); const usedB = new Set();
  for (const { i, j, sc } of pairs) if (sc >= 0.45 && !matchA.has(i) && !usedB.has(j)) { matchA.set(i, j); usedB.add(j); }
  const freeA = a.medicines.map((_, i) => i).filter((i) => !matchA.has(i));
  const freeB = b.medicines.map((_, j) => j).filter((j) => !usedB.has(j));
  while (freeA.length && freeB.length) { const i = freeA.shift(); const j = freeB.shift(); matchA.set(i, j); usedB.add(j); }
  const medicines = a.medicines.map((m, i) => {
    if (!matchA.has(i)) return { ...m, legibility: Math.min(m.legibility, 0.7), seenByOne: true };
    const o = b.medicines[matchA.get(i)];
    const same = norm(o.name) === norm(m.name) || similar(o.name, m.name) >= 0.85;
    return {
      ...m,
      strength: m.strength ?? o.strength,
      unitsPerPack: m.unitsPerPack ?? o.unitsPerPack ?? null,
      unitLabel: m.unitLabel ?? o.unitLabel ?? null,
      prescribedQuantity: m.prescribedQuantity ?? o.prescribedQuantity ?? null,
      timesPerDay: m.timesPerDay ?? o.timesPerDay,
      durationDays: m.durationDays ?? o.durationDays,
      mealRule: m.mealRule !== 'none' ? m.mealRule : o.mealRule,
      usedFor: m.usedFor ?? o.usedFor,
      instructions: m.instructions ?? o.instructions,
      legibility: same ? Math.max(m.legibility, o.legibility, 0.9) : Math.min(m.legibility, o.legibility, 0.65),
      alternatives: [...new Set([...(same ? [] : [o.name]), ...m.alternatives, ...o.alternatives])].filter((n) => norm(n) !== norm(m.name)).slice(0, 3),
    };
  });
  freeB.forEach((j) => { medicines.push({ ...b.medicines[j], legibility: Math.min(b.medicines[j].legibility, 0.5), seenByOne: true }); });
  const union = (x, y) => {
    const out = [...x];
    for (const t of y) if (!out.some((u) => norm(u) === norm(t) || norm(u).startsWith(norm(t)) || norm(t).startsWith(norm(u)))) out.push(t);
    return out;
  };
  return {
    ...a,
    clinic: a.clinic ?? b.clinic, doctorName: a.doctorName ?? b.doctorName, doctorRegNo: a.doctorRegNo ?? b.doctorRegNo,
    patientName: a.patientName ?? b.patientName, patientAge: a.patientAge ?? b.patientAge, patientSex: a.patientSex ?? b.patientSex,
    documentDate: a.documentDate ?? b.documentDate,
    vitals: a.vitals ?? b.vitals,
    complaints: a.complaints.length ? a.complaints : b.complaints,
    history: a.history.length ? a.history : b.history,
    diagnoses: union(a.diagnoses, b.diagnoses),
    testsAdvised: union(a.testsAdvised, b.testsAdvised),
    labResults: a.labResults.length >= b.labResults.length ? a.labResults : b.labResults,
    advice: union(a.advice, b.advice),
    plan: a.plan ?? b.plan, followUp: a.followUp ?? b.followUp,
    unclear: union(a.unclear, b.unclear),
    medicines,
  };
}

/**
 * Reads a medical paper (photo or PDF) with Google Gemini into one structured record.
 * Two strong models read it at the same time and are cross-checked (see mergeReadings); a lighter model is the fallback.
 * It throws rather than guessing.
 */
export class DocumentReaderClient {
  constructor({
    apiKey = process.env.GEMINI_API_KEY || '',
    models = [
      process.env.GEMINI_DOC_MODEL || 'gemini-3-flash-preview',
      process.env.GEMINI_DOC_MODEL_2 || 'gemini-flash-lite-latest',
      process.env.GEMINI_VISION_MODEL || 'gemini-3.5-flash',
      'gemini-flash-lite-latest',
    ],
    baseUrl = process.env.GEMINI_BASE_URL || DEFAULT_BASE_URL,
    timeoutMs = Number(process.env.GEMINI_DOC_TIMEOUT_MS || 90_000),
    fetchImpl = fetch,
  } = {}) {
    this.apiKey = apiKey;
    this.models = [...new Set(models.filter(Boolean))];
    this.baseUrl = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
  }

  get configured() {
    return Boolean(this.apiKey);
  }

  async #call(model, buffer, mimeType) {
    const response = await this.fetch(`${this.baseUrl.replace(/\/models$/, '')}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ inline_data: { mime_type: mimeType, data: buffer.toString('base64') } }, { text: PROMPT }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 8192, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA },
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      const err = new Error(`status ${response.status}`);
      err.status = response.status;
      throw err;
    }
    const body = await response.json().catch(() => null);
    const raw = body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    if (!raw) throw new Error('empty answer');
    return readingSchema.parse(JSON.parse(raw.replace(/^```(?:json)?|```$/g, '').trim()));
  }

  // one model, one more try when Google says "busy"
  async #readWith(model, buffer, mimeType) {
    let last = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const r = await this.#call(model, buffer, mimeType);
        return { ...r, medicines: r.medicines.map((m) => ({ ...m, timesPerDay: m.timesPerDay ?? timesFromPattern(m.dosePattern) })), model };
      } catch (err) {
        last = err;
        logger.warn('[document-reader] attempt failed', { model, attempt, error: err.message });
        if (err.status === 503 || err.status === 429) await new Promise((resolve) => setTimeout(resolve, 1500));
        else break;
      }
    }
    throw last;
  }

  async read({ buffer, mimeType = 'application/pdf' }) {
    if (!this.configured) throw new ApplicationError('Automatic handwriting reading is unavailable right now. Printed details or manual entry can still be used.', 503, 'vision_unavailable');
    const readers = this.models.slice(0, 2);
    const fallbacks = this.models.slice(2);
    const settled = await Promise.allSettled(readers.map((m) => this.#readWith(m, buffer, mimeType)));
    let ok = settled.filter((r) => r.status === 'fulfilled').map((r) => r.value);
    let last = settled.find((r) => r.status === 'rejected')?.reason ?? null;
    for (const model of fallbacks) {
      if (ok.length) break;
      try { ok = [await this.#readWith(model, buffer, mimeType)]; } catch (err) { last = err; }
    }
    if (!ok.length) {
      throw new ApplicationError('The document could not be read right now. Please try again', last?.status === 429 || last?.status === 503 ? 503 : 502, 'vision_failed');
    }
    const merged = ok.length > 1 ? mergeReadings(ok[0], ok[1]) : ok[0];
    return {
      version: 1, ...merged, documentDate: isoDate(merged.documentDate),
      medicines: merged.medicines.map((m) => ({ ...m, status: 'prescribed' })),
      model: ok.map((r) => r.model).join('+'), readAt: new Date().toISOString(),
    };
  }
}

export const globalDocumentReader = new DocumentReaderClient();
