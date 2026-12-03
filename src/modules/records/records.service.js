import { ML_PER_GLASS } from '../../constants/vitals.js';
import { ApplicationError } from '../../errors/application-error.js';
import {
  ADHERENCE_WINDOW_DAYS,
  COURSE_LABELS,
  DOCUMENT_TYPE_LABELS,
  INCLUDE_KEYS,
  INCLUDE_OPTIONS,
  QUICK_FILTERS,
  SHARE_EXPIRY_DAYS,
} from '../../constants/care.js';
import { buildReportDto, describeLab, formatNumber } from '../../domain/lab-report.js';
import { glossaryFor, glossaryFromQuestion, plainStatus, plainHeadline } from '../../domain/lab-glossary.js';
import { medicationDto } from '../../domain/medication.js';
import { sentenceJoin } from '../../util/text.js';
import { addDays, firstName, formatDayMonth, localDate, localTime, shortName } from '../../util/time.js';
import { isUuid } from '../../validation/input.js';

const VITAL_LOGS = [
  { metric: 'blood_pressure_systolic', label: 'BP' },
  { metric: 'blood_glucose', label: 'glucose' },
];

const DATE = /^\d{4}-\d{2}-\d{2}$/;

const encodeCursor = ({ documentDate, id }) => Buffer.from(`${documentDate}|${id}`).toString('base64url');

function decodeCursor(cursor) {
  if (!cursor) return null;
  const [date, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (!DATE.test(date ?? '') || !isUuid(id)) {
    throw new ApplicationError('Invalid cursor', 422, 'invalid_cursor');
  }
  return { date, id };
}

export class RecordsService {
  constructor({ recordsRepo, medicationRepo, memberRepo, caregiverRepo, timeseriesRepo, medicationService = null, now = () => new Date() }) {
    this.recordsRepo = recordsRepo;
    this.medicationService = medicationService;
    this.medicationRepo = medicationRepo;
    this.memberRepo = memberRepo;
    this.caregiverRepo = caregiverRepo;
    this.timeseriesRepo = timeseriesRepo;
    this.now = now;
  }

  async #context(memberId) {
    const member = await this.memberRepo.getHomeContext(memberId);
    if (!member) throw new ApplicationError('User not found', 404, 'user_not_found');
    return { timeZone: member.timezone || 'UTC', fullName: member.fullName ?? null };
  }

  /* ── Records screen ────────────────────────────────────────────── */

  async getOverview(memberId) {
    const { timeZone, fullName } = await this.#context(memberId);
    const now = this.now();
    const since = addDays(localDate(timeZone, now), -(ADHERENCE_WINDOW_DAYS - 1));

    const [reportRows, conditions, timelineRows, contacts, availability] = await Promise.all([
      this.recordsRepo.getLabReportRows(memberId),
      this.recordsRepo.listActiveConditions(memberId),
      this.recordsRepo.listTimeline(memberId, { limit: 4 }),
      this.caregiverRepo.listContacts(memberId),
      this.recordsRepo.getAvailability(memberId, since),
    ]);

    const available = {
      latest_blood_report: availability.hasLabs,
      current_medications: availability.hasMedications,
      last_14_days_of_vitals: availability.hasVitals,
      conditions_and_history: availability.hasConditions,
      hospital_discharge_summary: availability.hasDischarge,
    };

    return {
      patient: { id: memberId, name: shortName(fullName), vaultSync: { active: true } },
      quickFilters: QUICK_FILTERS,
      latestReport: buildReportDto(reportRows, { timeZone, contacts }),
      conditions: this.#conditionsDto(conditions, timeZone),
      timeline: this.#timelineDto(timelineRows, 4),
      handoff: {
        expiresInDays: SHARE_EXPIRY_DAYS,
        recipients: contacts,
        includeOptions: INCLUDE_OPTIONS.map((option) => ({
          ...option,
          available: Boolean(available[option.key]),
          defaultSelected: Boolean(available[option.key]),
        })),
      },
    };
  }

  async getReport(memberId, documentId = null) {
    const { timeZone } = await this.#context(memberId);
    const [rows, contacts] = await Promise.all([
      this.recordsRepo.getLabReportRows(memberId, documentId),
      this.caregiverRepo.listContacts(memberId),
    ]);
    const report = buildReportDto(rows, { timeZone, contacts });
    if (!report) throw new ApplicationError('Report not found', 404, 'not_found');
    return { report };
  }

  async getConditions(memberId) {
    const { timeZone } = await this.#context(memberId);
    return this.#conditionsDto(await this.recordsRepo.listActiveConditions(memberId), timeZone);
  }

  async getCurrentMedications(memberId) {
    const medications = await this.medicationRepo.listMedications(memberId, this.now());
    return { items: medications.map((med) => medicationDto(med)) };
  }

  async getTimeline(memberId, { limit, cursor, type }) {
    const rows = await this.recordsRepo.listTimeline(memberId, {
      type: type ?? null,
      limit,
      cursor: decodeCursor(cursor),
    });
    return this.#timelineDto(rows, limit);
  }

  #conditionsDto(rows, timeZone) {
    const items = rows.map((row) => {
      const year = localDate(timeZone, row.startAt).slice(0, 4);
      const treatment = row.details?.treatment ?? null;
      const course = row.details?.course ?? null;
      return {
        id: row.id,
        name: row.name,
        status: row.status,
        severity: row.severity ?? null,
        diagnosedAt: row.startAt,
        diagnosedYear: Number(year),
        treatment,
        course,
        tag: COURSE_LABELS[course] ?? null,
        subtitle: [`Diagnosed ${year}`, treatment ? `on ${treatment}` : null].filter(Boolean).join(' · '),
      };
    });
    return { count: items.length, items };
  }

  #timelineDto(rows, limit) {
    const page = rows.slice(0, limit);
    const items = page.map((row) => {
      const meta = row.meta ?? {};
      const typeLabel = DOCUMENT_TYPE_LABELS[row.docType] ?? DOCUMENT_TYPE_LABELS.other;
      const stay = row.docType === 'discharge_summary' && meta.stayDays ? `${meta.stayDays}-day stay` : null;
      return {
        id: row.id,
        kind: row.docType,
        title: row.title,
        date: row.documentDate,
        typeLabel,
        label: meta.label ?? stay ?? typeLabel,
        extractionStatus: row.extractionStatus,
      };
    });
    const hasMore = rows.length > limit;
    return { items, hasMore, nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null };
  }

  /* ── search and "ask for any record" ───────────────────────────── */

  async search(memberId, { q, limit }) {
    const { timeZone } = await this.#context(memberId);
    const tokens = (q.toLowerCase().match(/[a-z0-9]+/g) ?? []).slice(0, 6);
    if (tokens.length === 0) throw new ApplicationError('Search needs letters or numbers', 422, 'invalid_query');

    const rows = await this.recordsRepo.search(memberId, tokens.map((t) => `${t}:*`).join(' & '), limit);
    const results = rows
      .map((row) => this.#searchHit(row, timeZone))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, limit);
    return { query: q, count: results.length, results };
  }

  #searchHit(row, timeZone) {
    const date = row.at.length === 10 ? row.at : localDate(timeZone, new Date(row.at));
    const base = { type: row.type, id: row.id, title: row.title, date };
    switch (row.type) {
      case 'lab_result': {
        const value = row.valueNum != null ? formatNumber(row.valueNum) : row.valueText;
        return { ...base, subtitle: [value, row.unit].filter(Boolean).join(' ') };
      }
      case 'medication':
        return { ...base, subtitle: [row.dose, row.frequency].filter(Boolean).join(' ') || 'Medication' };
      case 'condition':
        return { ...base, subtitle: 'Condition' };
      case 'allergy':
        return { ...base, subtitle: 'Allergy' };
      default:
        return { ...base, subtitle: DOCUMENT_TYPE_LABELS[row.status] ?? DOCUMENT_TYPE_LABELS.other };
    }
  }

  // A deterministic record lookup, not a language model: the same question gives
  // the same answer, and every figure is read straight from the patient's data.
  async ask(memberId, { question }) {
    const { timeZone } = await this.#context(memberId);
    const q = question.toLowerCase();
    const answer = (kind, text, extra = {}) => ({ question, answer: { kind, text, ...extra } });
    const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
    const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const mentions = (name) => new RegExp(`(^|[^a-z0-9])${escape(name)}([^a-z0-9]|$)`).test(q);

    // 1. Abnormal / high / outside tests query
    if (/abnormal|high|outside|problem|concern|worry|elevated|borderline/.test(q)) {
      const found = await this.getReport(memberId).catch(() => null);
      if (!found?.report?.results || found.report.results.length === 0) {
        return {
          ...answer(
            'abnormal_results',
            "You don't have any blood test reports uploaded yet. Once you take a photo of your paper report or upload a PDF, Dr. MediBot will check all your results and highlight any abnormal values in simple words.",
            { counts: { abnormal: 0, total: 0 }, items: [] }
          ),
          sources: [],
        };
      }
      const outside = found.report.results.filter((r) => r.status === 'above_target' || r.status === 'below_target');
      if (outside.length === 0) {
        return {
          ...answer('abnormal_results', `Great news! All ${found.report.results.length} of your recorded test results are within safe normal targets.`, {
            counts: { abnormal: 0, total: found.report.results.length },
            items: [],
          }),
          sources: found.report.results.map((r) => r.id),
        };
      }
      const summaryList = outside.map((r) => `${r.plainName || r.name} is ${r.valueLabel} ${r.unit || ''} (${r.plainStatus?.label || r.statusLabel}${r.target?.label ? `, ${r.target.label}` : ''})`);
      return {
        ...answer(
          'abnormal_results',
          `You have ${outside.length} test(s) outside target: ${summaryList.join('; ')}. Discuss these results with your doctor for next steps.`,
          {
            counts: { abnormal: outside.length, total: found.report.results.length },
            items: outside.map((r) => ({
              name: r.name,
              plainName: r.plainName || r.name,
              value: `${r.valueLabel} ${r.unit || ''}`.trim(),
              status: r.plainStatus?.label || r.statusLabel,
              target: r.target?.label || null,
              about: r.about || null,
            })),
          }
        ),
        sources: outside.map((r) => r.id),
      };
    }

    // 2. Test lookup: exact test name OR colloquial words via lab glossary
    const tests = await this.recordsRepo.listLabTestNames(memberId);
    const glossaryEntry = glossaryFromQuestion(q);

    let matched = tests
      .map((test) => ({
        test,
        hit: [test.name, test.shortName].filter(Boolean).map((n) => n.toLowerCase()).filter(mentions).sort((a, b) => b.length - a.length)[0],
      }))
      .filter((m) => m.hit)
      .sort((a, b) => b.hit.length - a.hit.length)[0];

    // If no direct test name match, try glossary match
    if (!matched && glossaryEntry) {
      const gHit = tests.find((t) => glossaryEntry.match.test(t.name) || (t.shortName && glossaryEntry.match.test(t.shortName)));
      if (gHit) matched = { test: gHit, hit: glossaryEntry.key };
    }

    if (matched) {
      const [latest, previous] = await this.recordsRepo.getLabHistory(memberId, matched.test.name, 2);
      if (latest) {
        const described = describeLab(latest, previous, timeZone);
        return {
          ...answer('lab_trend', described.text, {
            status: described.status,
            plainStatus: described.plainStatus,
            value: described.value,
            unit: described.unit,
            plainName: described.plainName,
            about: described.about,
            target: described.target,
          }),
          sources: [latest.id],
        };
      }
    }

    // 2b. Blood Pressure query
    if (/pressure|bp\b|systolic|diastolic|hypertens/.test(q)) {
      if (this.timeseriesRepo?.getLatest) {
        const vitals = await this.timeseriesRepo.getLatest(memberId, ['blood_pressure_systolic', 'blood_pressure_diastolic'], { source: 'any' }).catch(() => null);
        const sys = vitals?.get('blood_pressure_systolic');
        const dia = vitals?.get('blood_pressure_diastolic');
        if (sys && dia) {
          const sysVal = Math.round(Number(sys.value));
          const diaVal = Math.round(Number(dia.value));
          let statusLabel = 'Normal';
          let advice = 'For adults and seniors, keeping blood pressure below 130/80 mmHg protects heart and brain health.';
          if (sysVal >= 140 || diaVal >= 90) {
            statusLabel = 'High';
            advice = 'Your blood pressure is in the high range. Please monitor daily, limit dietary salt, and discuss this with your doctor.';
          } else if (sysVal >= 130 || diaVal >= 80) {
            statusLabel = 'Slightly elevated';
            advice = 'Your blood pressure is slightly elevated. Daily walking and good hydration help keep it in target.';
          }
          return {
            ...answer(
              'vitals',
              `Your latest recorded blood pressure is ${sysVal}/${diaVal} mmHg (${statusLabel}). ${advice}`,
              {
                metric: 'blood_pressure',
                value: `${sysVal}/${diaVal}`,
                unit: 'mmHg',
                status: statusLabel,
                recordedAt: sys.recordedAt,
              }
            ),
            sources: [],
          };
        }
      }
      return {
        ...answer(
          'vitals',
          "You don't have any blood pressure readings recorded yet. You can log your blood pressure in the Vitals tab or upload a clinic consultation paper."
        ),
        sources: [],
      };
    }

    // 2c. Blood Glucose / Sugar vitals query
    if (/sugar|glucose|diabetes|fasting sugar/.test(q)) {
      if (this.timeseriesRepo?.getLatest) {
        const vitals = await this.timeseriesRepo.getLatest(memberId, ['blood_glucose'], { source: 'any' }).catch(() => null);
        const glu = vitals?.get('blood_glucose');
        if (glu) {
          const gluVal = Math.round(Number(glu.value));
          let statusLabel = 'Normal';
          let advice = 'Normal fasting blood sugar is between 70 and 99 mg/dL.';
          if (gluVal >= 126) {
            statusLabel = 'High';
            advice = 'Fasting levels at or above 126 mg/dL may indicate diabetes. Please consult your physician for guidance.';
          } else if (gluVal >= 100) {
            statusLabel = 'Slightly elevated';
            advice = 'Levels between 100 and 125 mg/dL suggest pre-diabetes. A balanced diet and regular walks help bring it to safe levels.';
          }
          return {
            ...answer(
              'vitals',
              `Your latest recorded blood sugar is ${gluVal} mg/dL (${statusLabel}). ${advice}`,
              {
                metric: 'blood_glucose',
                value: `${gluVal}`,
                unit: 'mg/dL',
                status: statusLabel,
                recordedAt: glu.recordedAt,
              }
            ),
            sources: [],
          };
        }
      }
      return {
        ...answer(
          'vitals',
          "You don't have any blood sugar readings or lab reports recorded yet. You can log your fasting blood sugar in the Vitals tab or upload a blood test report to track it."
        ),
        sources: [],
      };
    }

    // 2d. Cholesterol query
    if (/cholesterol|lipid|triglyceride|ldl|hdl/.test(q)) {
      return {
        ...answer(
          'lab_trend',
          "You don't have a cholesterol or lipid panel recorded yet. You can upload a blood test report, and Dr. MediBot will track your Total Cholesterol, LDL, and HDL in simple words."
        ),
        sources: [],
      };
    }

    // 3. Medications
    if (/medic|tablet|pill|drug|rx|prescription/.test(q)) {
      const meds = await this.medicationRepo.listMedications(memberId, this.now());
      const text = meds.length
        ? `You currently take ${list(meds.map((m) => [m.name, m.dose].filter(Boolean).join(' ')))}.`
        : "I don't see any active medications in your records.";
      return { ...answer('medications', text, { count: meds.length, items: meds }), sources: meds.map((m) => m.id) };
    }

    // 4. Conditions
    if (/condition|diagnos|disease|illness|problem|health/.test(q)) {
      const conditions = await this.recordsRepo.listActiveConditions(memberId);
      const text = conditions.length
        ? `Your active conditions are ${list(conditions.map((c) => c.name))}.`
        : "I don't see any active conditions in your records.";
      return { ...answer('conditions', text, { count: conditions.length, items: conditions }), sources: conditions.map((c) => c.id) };
    }

    // 5. Allergies
    if (/allerg/.test(q)) {
      const allergies = await this.recordsRepo.listActiveAllergies(memberId);
      const text = allergies.length
        ? `You have recorded allergies to ${list(allergies.map((a) => a.name))}.`
        : "I don't see any allergies in your records.";
      return { ...answer('allergies', text, { count: allergies.length, items: allergies }), sources: allergies.map((a) => a.id) };
    }

    // 6. Latest Report overview
    if (/report|blood|lab|result|panel|test/.test(q)) {
      const found = await this.getReport(memberId).catch(() => null);
      if (found) {
        const { report } = found;
        const outside = report.results.filter((r) => r.status === 'above_target' || r.status === 'below_target');
        const headline = outside.length > 0
          ? `${outside.length} of ${report.results.length} results are above your target. Collected ${report.collectedLabel}.`
          : `All ${report.results.length} results are within your target.`;
        return {
          ...answer('report', headline, {
            reportSummary: report.summary,
            resultsCount: report.results.length,
          }),
          sources: report.results.map((r) => r.id),
        };
      }
    }

    const availableSuggestions = [
      'What medications do I take?',
      'Are any tests abnormal?',
      ...tests.slice(0, 2).map((t) => `What is my ${t.shortName ?? t.name}?`),
      'What active conditions do I have?',
    ];

    return {
      ...answer('not_understood', "I couldn't find that specific question in your records. You can ask in plain words about your sugar, cholesterol, blood tests, medications, or conditions."),
      suggestions: availableSuggestions.slice(0, 4),
      sources: [],
    };
  }

  /* ── calendar, one day, and a summary for a chosen range ────────── */

  async #labReportsFor(memberId, documents, timeZone) {
    const labs = documents.filter((d) => d.docType === 'lab_report').slice(0, 20);
    const reports = await Promise.all(labs.map(async (doc) => {
      const rows = await this.recordsRepo.getLabReportRows(memberId, doc.id);
      const report = buildReportDto(rows, { timeZone, title: doc.title });
      return report ? { documentId: doc.id, date: doc.filedDate, printedDate: doc.documentDate, ...report } : null;
    }));
    return reports.filter(Boolean);
  }

  // A record is filed on the day it was added (date, time); the date printed on the paper is kept as printedDate.
  #docDto(row) {
    return {
      id: row.id,
      kind: row.docType,
      title: row.title,
      date: row.filedDate ?? row.documentDate,
      time: row.filedTime ?? null,
      printedDate: row.documentDate ?? null,
      typeLabel: DOCUMENT_TYPE_LABELS[row.docType] ?? DOCUMENT_TYPE_LABELS.other,
      summary: row.summary ?? null,
      reading: row.meta?.reading ?? null,
      needsReread: !row.meta?.reading && row.extractionStatus !== 'processing', // saved by an older version or failed OCR: reading it again gives the full result
      medicines: Array.isArray(row.meta?.reading?.medicines) ? row.meta.reading.medicines : [],
      extractionStatus: row.extractionStatus,
      errorCode: row.errorCode ?? null,
      ocrEngine: row.ocrEngine ?? null,
    };
  }

  // Whether a medicine from a paper is still taken is read from My Medicines, so stopping it there shows here too
  #liveStatus(med, activeIds) {
    if (!med.medicationId) return med.status ?? 'prescribed';
    if (activeIds.has(med.medicationId)) return 'taking';
    return med.status === 'taking' ? 'stopped' : med.status ?? 'prescribed';
  }

  #medicineLine(m, activeIds, activeById = new Map()) {
    const solid = /^(tablet|capsule|tab|cap)/i.test(m.form || '');
    const live = m.medicationId ? activeById.get(m.medicationId) : null;
    return {
      ...m,
      status: this.#liveStatus(m, activeIds),
      takeTimes: live ? live.schedule.map((e) => e.time) : [],
      takeUntil: live?.endsOn ?? null,
      tabletsLeft: live?.supply?.remaining ?? null,
      totalTablets: solid && m.timesPerDay && m.durationDays ? Math.round(m.timesPerDay * m.durationDays) : null,
    };
  }

  /** Which days in [from, to] have something saved, so the calendar can mark them. */
  async getCalendar(memberId, { from, to }) {
    const { timeZone } = await this.#context(memberId);
    const [documents, conditions] = await Promise.all([
      this.recordsRepo.listDocumentsBetween(memberId, from, to, timeZone),
      this.recordsRepo.listConditionsBetween(memberId, from, to, timeZone),
    ]);
    const days = {};
    const mark = (date, key) => {
      days[date] ??= { documents: 0, labs: 0, conditions: 0 };
      days[date][key] += 1;
    };
    for (const d of documents) { mark(d.filedDate, 'documents'); if (d.docType === 'lab_report') mark(d.filedDate, 'labs'); }
    for (const c of conditions) mark(c.filedDate, 'conditions');
    return { from, to, days };
  }

  /** Everything saved on one day: papers (with their time), blood reports, prescriptions with each medicine, and conditions. */
  async getDay(memberId, date) {
    const { timeZone } = await this.#context(memberId);
    const [documents, conditions, active] = await Promise.all([
      this.recordsRepo.listDocumentsBetween(memberId, date, date, timeZone),
      this.recordsRepo.listConditionsBetween(memberId, date, date, timeZone),
      this.medicationRepo.listMedications(memberId, this.now()),
    ]);
    const activeIds = new Set(active.map((m) => m.id));
    const activeById = new Map(active.map((m) => [m.id, medicationDto(m, { now: this.now() })]));
    // only papers that really hold measured results are blood reports, and only the results that have a value
    const labReports = (await this.#labReportsFor(memberId, documents, timeZone))
      .map((r) => ({ ...r, results: r.results.filter((x) => x.valueLabel != null && x.valueLabel !== 'Recorded') }))
      .filter((r) => r.results.length > 0);
    const prescriptions = documents.filter((d) => d.meta?.reading && d.docType !== 'lab_report').map((d) => {
      const r = d.meta.reading;
      return {
        documentId: d.id, title: d.title, date: d.filedDate, time: d.filedTime, printedDate: d.documentDate, kind: d.docType,
        clinic: r.clinic ?? null, doctorName: r.doctorName ?? null, doctorRegNo: r.doctorRegNo ?? null,
        patient: { name: r.patientName ?? null, age: r.patientAge ?? null, sex: r.patientSex ?? null },
        vitals: r.vitals ?? null, complaints: r.complaints ?? [], history: r.history ?? [], diagnoses: r.diagnoses ?? [],
        testsAdvised: r.testsAdvised ?? [],
        medicines: (r.medicines ?? []).map((m, index) => ({ ...this.#medicineLine(m, activeIds, activeById), index })),
        advice: r.advice ?? [], plan: r.plan ?? null, followUp: r.followUp ?? null, unclear: r.unclear ?? [],
      };
    });
    const conditionItems = this.#conditionsDto(conditions, timeZone).items.map((c, i) => ({ ...c, source: conditions[i].sourceTitle ?? null }));
    return {
      date,
      documents: documents.map((d) => this.#docDto(d)),
      prescriptions,
      medicines: prescriptions.flatMap((p) => p.medicines.map((m) => ({ ...m, documentId: p.documentId }))),
      labReports,
      conditions: conditionItems,
    };
  }

  async getReading(memberId, documentId) {
    const { timeZone } = await this.#context(memberId);
    const row = await this.recordsRepo.getDocumentReading(memberId, documentId, timeZone);
    if (!row) throw new ApplicationError('Document not found', 404, 'not_found');
    return {
      documentId: row.id,
      kind: row.docType,
      title: row.title,
      date: row.filedDate ?? row.documentDate,
      printedDate: row.documentDate,
      reading: row.reading ?? null,
      extractionStatus: row.extractionStatus ?? null,
      summary: row.summary ?? null,
      errorCode: row.errorCode ?? null,
      ocrEngine: row.ocrEngine ?? null,
      ...(row.isDuplicate ? { isDuplicate: true } : {}),
    };
  }

  /**
   * The person says which medicines from a prescription they take. Only those become part of My Medicines
   * (with their own times, food rule, end date and tablet count); the others are kept on the paper as "not taking".
   */
  async confirmMedicines(memberId, documentId, items) {
    if (!this.medicationService) throw new ApplicationError('Medicines are not available', 503, 'service_unavailable');
    const { timeZone } = await this.#context(memberId);
    const row = await this.recordsRepo.getDocumentReading(memberId, documentId, timeZone);
    const reading = row?.reading;
    if (!reading) throw new ApplicationError('This document has no medicines to set up', 404, 'not_found');
    const today = localDate(timeZone, this.now());
    // the course starts the day the paper was added (the photo is taken today), not the date written on it
    const startDay = row.filedDate && row.filedDate <= today ? row.filedDate : today;
    const key = (t) => String(t ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const results = [];

    for (const item of items) {
      const med = reading.medicines[item.index];
      if (!med) continue;
      if (item.name && item.name.trim() && item.name.trim() !== med.name) { med.name = item.name.trim().slice(0, 120); med.userCorrected = true; med.legibility = 1; }
      const current = (await this.medicationService.listMedications(memberId)).items;
      const medKey = key(med.name);
      const strengthKey = key(med.strength);
      const match = (med.medicationId ? current.find((m) => m.id === med.medicationId) : null)
        || current.find((m) => {
          const curKey = key(m.name);
          if (!curKey || curKey !== medKey) return false;
          const curDoseKey = key(m.dose);
          return !strengthKey || !curDoseKey || curDoseKey === strengthKey;
        });

      if (!item.take) {
        // "not taking": it must not appear anywhere; if it was switched on before, it is stopped
        if (med.medicationId || match) await this.medicationService.stopMedication(memberId, med.medicationId ?? match.id).catch(() => {});
        med.status = 'not_taking'; delete med.medicationId;
        results.push({ index: item.index, status: 'not_taking' });
        continue;
      }

      const n = Math.max(0, Math.min(4, Math.round(item.timesPerDay ?? med.timesPerDay ?? 0)));
      const days = med.durationDays ?? null;
      // an old paper whose course is over counts again only when the person says they still take it: the course then starts today
      const from = item.stillTaking ? today : startDay;
      const endDay = days ? addDays(from, days - 1) : null;
      if (endDay && endDay < today) {
        // the course on this paper is already over: nothing to remind about
        med.status = 'course_over'; delete med.medicationId;
        results.push({ index: item.index, status: 'course_over', endedOn: endDay });
        continue;
      }
      const times = { 0: [], 1: ['08:00'], 2: ['08:00', '20:00'], 3: ['08:00', '14:00', '20:00'], 4: ['08:00', '12:00', '16:00', '20:00'] }[n];
      const note = { before_meal: 'Before food', after_meal: 'After food', with_food: 'With food', empty_stomach: 'Empty stomach' }[med.mealRule];
      const schedule = times.map((time) => ({ time, ...(note ? { note } : {}) }));
      const solid = /^(tablet|capsule|tab|cap)/i.test(med.form || '');
      const unitLabel = med.unitLabel || (/cap/i.test(med.form || '') ? 'capsule' : 'tablet');
      const daysLeft = endDay ? Math.round((new Date(`${endDay}T00:00:00Z`) - new Date(`${today}T00:00:00Z`)) / 86_400_000) + 1 : null;
      const unitsPerPack = solid ? (med.unitsPerPack ?? null) : null;
      const prescribedQuantity = solid
        ? (med.prescribedQuantity ?? (n > 0 && daysLeft ? n * daysLeft : null))
        : null;
      // When sheet size (unitsPerPack) was extracted automatically, start supply at sheet count (unless Rx printed an exact higher/custom qty)
      const initialRemaining = solid
        ? (unitsPerPack != null ? Math.max(unitsPerPack, prescribedQuantity ?? 0) : prescribedQuantity)
        : null;
      const supply = solid && initialRemaining != null
        ? {
          remaining: initialRemaining,
          ...(unitsPerPack != null ? { unitsPerPack } : {}),
          perDose: 1,
          unit: unitLabel,
          ...(med.prescribedQuantity == null && unitsPerPack != null ? { estimated: true } : {}),
        }
        : undefined;
      const route = /drop|ointment|cream|gel|lotion/i.test(med.form || '') ? 'topical' : /inject/i.test(med.form || '') ? 'im' : /inhal/i.test(med.form || '') ? 'inhaled' : 'oral';
      const frequency = { 0: 'as needed', 1: 'once daily', 2: 'twice daily', 3: 'three times daily', 4: 'four times daily' }[n];

      let saved;
      if (match) {
        saved = (await this.medicationService.updateMedication(memberId, match.id, {
          ...(schedule.length ? { schedule } : {}),
          ...(supply ? { supply } : {}),
          ...(prescribedQuantity != null ? { prescribedQuantity } : {}),
          ...(endDay ? { endsOn: endDay } : {}),
        })).medication;
      } else {
        saved = (await this.medicationService.createMedication(memberId, {
          name: med.name, ...(med.strength ? { dose: med.strength } : {}), frequency, route,
          documentId,
          ...(unitsPerPack != null ? { unitsPerPack } : {}),
          ...(prescribedQuantity != null ? { prescribedQuantity } : {}),
          ...(schedule.length ? { schedule } : {}), ...(supply ? { supply } : {}), ...(endDay ? { endsOn: endDay } : {}),
          ...(med.instructions ? { purpose: med.instructions.slice(0, 120) } : {}),
          startedAt: new Date(`${today}T00:00:00Z`),
        }, { skipSupplyLookup: !solid })).medication;
        if (!solid) await this.medicationRepo.mergeMedicationDetails(memberId, saved.id, { noCount: true });
      }
      med.status = 'taking'; med.medicationId = saved.id;
      results.push({ index: item.index, status: 'taking', medicationId: saved.id, endsOn: endDay, created: !match });
    }
    await this.recordsRepo.setDocumentReading(memberId, documentId, reading);
    return { results, medicines: reading.medicines.map((m, index) => ({ ...m, index })) };
  }

  /**
   * A summary of the chosen date range for a doctor: who the patient is, what stands out, the medicines taken now,
   * each prescription (problem, medicines with how to take them, tests advised, advice), the lab values, and doses taken.
   */
  async getRangeSummary(memberId, { from, to }) {
    if (from > to) throw new ApplicationError('The start date must be before the end date', 422, 'invalid_range');
    const { timeZone, fullName } = await this.#context(memberId);
    const now = this.now();
    const today = localDate(timeZone, now);
    const [documents, newConditions, activeConditions, medicationRows, act] = await Promise.all([
      this.recordsRepo.listDocumentsBetween(memberId, from, to, timeZone),
      this.recordsRepo.listConditionsBetween(memberId, from, to, timeZone),
      this.recordsRepo.listActiveConditions(memberId),
      this.medicationRepo.listMedications(memberId, now),
      this.recordsRepo.getActivityBetween(memberId, from, to),
    ]);
    const activeIds = new Set(medicationRows.map((m) => m.id));
    const activeById = new Map(medicationRows.map((m) => [m.id, medicationDto(m, { now })]));
    const labReports = (await this.#labReportsFor(memberId, documents, timeZone))
      .map((r) => ({
        documentId: r.documentId, title: r.title, date: r.date, printedDate: r.printedDate,
        results: r.results.filter((x) => x.valueLabel != null && x.valueLabel !== 'Recorded').map((x) => ({
          name: x.plainName || x.name, value: x.valueLabel, unit: x.unit ?? null, status: x.status, statusLabel: x.statusLabel,
          target: x.target?.label ?? null, previous: x.previous?.label ?? null,
        })),
      }))
      .filter((r) => r.results.length > 0);
    const outsideTarget = labReports.flatMap((r) => r.results
      .filter((x) => ['above_target', 'below_target'].includes(x.status))
      .map((x) => ({ date: r.date, name: x.name, value: `${x.value ?? ''} ${x.unit ?? ''}`.trim(), status: x.statusLabel, target: x.target })));

    const prescriptions = documents.filter((d) => d.meta?.reading && d.docType !== 'lab_report').map((d) => {
      const r = d.meta.reading;
      return {
        documentId: d.id, title: d.title, date: d.filedDate, time: d.filedTime, printedDate: d.documentDate, doctor: r.doctorName ?? null, clinic: r.clinic ?? null,
        patient: { name: r.patientName ?? null, age: r.patientAge ?? null, sex: r.patientSex ?? null },
        vitals: r.vitals ?? null, complaints: r.complaints ?? [], history: r.history ?? [], diagnoses: r.diagnoses ?? [],
        testsAdvised: r.testsAdvised ?? [], advice: r.advice ?? [], plan: r.plan ?? null, followUp: r.followUp ?? null,
        unclear: r.unclear ?? [],
        medicines: (r.medicines ?? []).map((m) => this.#medicineLine(m, activeIds, activeById)),
      };
    });

    // what is taken now: only medicines that are switched on
    const takenNow = medicationRows.map((row) => {
      const dto = medicationDto(row, { now });
      return {
        name: dto.name, dose: dto.dose, frequency: dto.frequency, times: dto.schedule.map((e) => e.time),
        food: dto.schedule.find((e) => e.note)?.note ?? null, endsOn: dto.endsOn, tabletsLeft: dto.supply.remaining,
      };
    });

    let adherence = null;
    if (from <= today) {
      const end = to < today ? to : today;
      const endAt = new Date(`${end}T23:59:59Z`);
      const row = await this.medicationRepo.getAdherence(memberId, from, endAt < now ? endAt : now);
      if (row?.total > 0) adherence = { taken: row.taken, total: row.total, percent: Math.round((100 * row.taken) / row.total) };
    }

    const latestWho = prescriptions.find((p) => p.patient.age || p.patient.sex)?.patient ?? null;
    const days = Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86_400_000) + 1;
    const advised = [...new Set(prescriptions.flatMap((p) => p.testsAdvised))];
    const highlights = [];
    if (outsideTarget.length) highlights.push(`${outsideTarget.length} lab ${outsideTarget.length === 1 ? 'result is' : 'results are'} outside target: ${outsideTarget.map((x) => `${x.name} ${x.value}`).join(', ')}`);
    if (takenNow.length) highlights.push(`Taking ${takenNow.length} ${takenNow.length === 1 ? 'medicine' : 'medicines'} now: ${takenNow.map((m) => m.name).join(', ')}`);
    if (adherence && adherence.percent < 80) highlights.push(`Only ${adherence.percent}% of doses were taken (${adherence.taken} of ${adherence.total})`);
    if (advised.length) highlights.push(`Tests advised, results not saved yet: ${advised.join(', ')}`);
    for (const p of prescriptions) if (p.followUp) highlights.push(`Follow-up (${p.date}): ${p.followUp}`);

    const r1 = (n) => Math.round(n * 10) / 10;
    const mealDays = act.meals.days || 0;
    const bodyInfo = act.body ?? {};
    const bmi = bodyInfo.heightCm && bodyInfo.weightKg ? r1(bodyInfo.weightKg / ((bodyInfo.heightCm / 100) ** 2)) : null;
    const m = act.metrics;
    const activity = {
      body: { heightCm: bodyInfo.heightCm ?? null, weightKg: bodyInfo.weightKg ?? null, bmi, bloodGroup: bodyInfo.bloodGroup ?? null },
      steps: act.steps.days ? { daysWithData: act.steps.days, total: Math.round(act.steps.total), averagePerDay: Math.round(act.steps.avg), bestDay: Math.round(act.steps.best) } : null,
      heartRate: m.heart_rate ? { average: Math.round(m.heart_rate.avg), lowest: Math.round(m.heart_rate.min), highest: Math.round(m.heart_rate.max) } : null,
      sleep: m.sleep ? { averageHours: r1(m.sleep.avg / 60) } : null,
      glucose: m.blood_glucose ? { average: Math.round(m.blood_glucose.avg), lowest: Math.round(m.blood_glucose.min), highest: Math.round(m.blood_glucose.max) } : null,
      bloodPressure: m.blood_pressure_systolic && m.blood_pressure_diastolic ? { systolic: Math.round(m.blood_pressure_systolic.avg), diastolic: Math.round(m.blood_pressure_diastolic.avg), readings: m.blood_pressure_systolic.n } : null,
      water: act.water?.days ? { glassesPerDay: r1(act.water.avg / ML_PER_GLASS), daysLogged: act.water.days } : null,
      oxygen: m.spo2 ? { average: Math.round(m.spo2.avg), lowest: Math.round(m.spo2.min) } : null,
      nutrition: mealDays ? { daysLogged: mealDays, meals: act.meals.meals, averageCaloriesPerDay: Math.round(act.meals.calories / mealDays), averageProteinG: Math.round(act.meals.protein / mealDays), averageCarbsG: Math.round(act.meals.carbs / mealDays), averageFatG: Math.round(act.meals.fat / mealDays) } : null,
    };

    const summary = {
      activity,
      patient: { name: fullName, age: latestWho?.age ?? null, sex: latestWho?.sex ?? null },
      patientName: fullName,
      from, to, days,
      generatedAt: now.toISOString(),
      highlights,
      conditions: {
        active: activeConditions.map((c) => ({ name: c.name, since: localDate(timeZone, c.startAt).slice(0, 4), source: c.sourceTitle ?? null })),
        newInRange: newConditions.map((c) => c.name),
      },
      medicinesNow: takenNow,
      prescriptions,
      labReports,
      outsideTarget,
      testsAdvised: advised,
      documents: documents.map((d) => this.#docDto(d)),
      adherence,
    };
    summary.text = this.#summaryText(summary);
    return summary;
  }

  #summaryText(s) {
    const L = [];
    const food = { before_meal: 'before food', after_meal: 'after food', with_food: 'with food', empty_stomach: 'on an empty stomach' };
    const who = [s.patient.name, s.patient.age, s.patient.sex].filter(Boolean).join(', ');
    L.push(`HEALTH SUMMARY${who ? ` - ${who}` : ''}`, `Period: ${s.from} to ${s.to} (${s.days} days)`, '');
    if (s.highlights.length) L.push('KEY POINTS', ...s.highlights.map((h) => `* ${h}`), '');
    if (s.prescriptions.length) {
      L.push('PRESCRIPTION HISTORY (newest first)');
      for (const p of s.prescriptions) {
        L.push(`${p.date}${p.time ? ` ${p.time}` : ''}${p.printedDate && p.printedDate !== p.date ? ` (written ${p.printedDate})` : ''}${p.doctor ? ` - Dr ${String(p.doctor).replace(/^dr\.?\s+/i, '')}` : ''}${p.clinic ? `, ${p.clinic}` : ''}`);
        if (p.complaints.length) L.push(`  Problem: ${p.complaints.join('; ')}`);
        if (p.diagnoses.length) L.push(`  Diagnosis: ${p.diagnoses.join('; ')}`);
        for (const m of p.medicines) L.push(`  - ${[m.name, m.strength].filter(Boolean).join(' ')}${m.timesPerDay ? `, ${m.timesPerDay} a day` : ''}${m.durationDays ? ` for ${m.durationDays} days` : ''}${food[m.mealRule] ? `, ${food[m.mealRule]}` : ''}${m.instructions ? `, ${m.instructions}` : ''} [${m.status === 'taking' ? 'taking' : m.status === 'prescribed' ? 'not confirmed' : 'not taking'}]`);
        if (p.testsAdvised.length) L.push(`  Tests advised: ${p.testsAdvised.join(', ')}`);
        if (p.advice.length || p.plan) L.push(`  Advice: ${[...p.advice, p.plan].filter(Boolean).join('; ')}`);
        if (p.followUp) L.push(`  Follow-up: ${p.followUp}`);
        L.push('');
      }
    }
    if (s.medicinesNow.length) {
      L.push('MEDICINES TAKEN NOW', ...s.medicinesNow.map((m) => `- ${[m.name, m.dose].filter(Boolean).join(' ')}: ${m.frequency ?? ''}${m.times.length ? ` (${m.times.join(', ')})` : ''}${m.food ? `, ${m.food}` : ''}${m.endsOn ? `, until ${m.endsOn}` : ''}`), '');
    }
    if (s.conditions.active.length) L.push('CONDITIONS', ...s.conditions.active.map((c) => `- ${c.name}${c.since ? ` (since ${c.since})` : ''}`), '');
    if (s.labReports.length) {
      L.push('LAB RESULTS');
      for (const r of s.labReports) {
        L.push(`${r.date} ${r.title}${r.printedDate && r.printedDate !== r.date ? ` (report dated ${r.printedDate})` : ''}`);
        for (const x of r.results) L.push(`  - ${x.name}: ${x.value ?? ''} ${x.unit ?? ''}${x.target ? ` (${x.target})` : ''}${x.status === 'in_range' || !x.statusLabel ? '' : ` - ${x.statusLabel}`}`.replace(/\s+/g, ' '));
      }
      L.push('');
    }
    const a = s.activity;
    if (a) {
      const rows = [];
      if (a.body.weightKg || a.body.heightCm) rows.push(`Body: ${[a.body.heightCm && `${a.body.heightCm} cm`, a.body.weightKg && `${a.body.weightKg} kg`, a.body.bmi && `BMI ${a.body.bmi}`, a.body.bloodGroup && `blood group ${a.body.bloodGroup}`].filter(Boolean).join(', ')}`);
      if (a.steps) rows.push(`Steps: ${a.steps.averagePerDay} a day on average (${a.steps.total} in ${a.steps.daysWithData} days, best day ${a.steps.bestDay})`);
      if (a.heartRate) rows.push(`Heart rate: average ${a.heartRate.average}, from ${a.heartRate.lowest} to ${a.heartRate.highest} bpm`);
      if (a.sleep) rows.push(`Sleep: about ${a.sleep.averageHours} hours`);
      if (a.glucose) rows.push(`Blood sugar: average ${a.glucose.average}, from ${a.glucose.lowest} to ${a.glucose.highest}`);
      if (a.bloodPressure) rows.push(`Blood pressure: average ${a.bloodPressure.systolic}/${a.bloodPressure.diastolic} mmHg (${a.bloodPressure.readings} readings)`);
      if (a.water) rows.push(`Water: about ${a.water.glassesPerDay} glasses a day`);
      if (a.oxygen) rows.push(`Oxygen: average ${a.oxygen.average}%, lowest ${a.oxygen.lowest}%`);
      if (a.nutrition) rows.push(`Food: ${a.nutrition.meals} meals on ${a.nutrition.daysLogged} days, about ${a.nutrition.averageCaloriesPerDay} kcal a day (protein ${a.nutrition.averageProteinG} g, carbs ${a.nutrition.averageCarbsG} g, fat ${a.nutrition.averageFatG} g)`);
      if (rows.length) L.push('BODY, ACTIVITY AND FOOD', ...rows.map((r) => `- ${r}`), '');
    }
    if (s.adherence) L.push(`DOSES TAKEN: ${s.adherence.taken} of ${s.adherence.total} (${s.adherence.percent}%)`, '');
    if (!s.prescriptions.length && !s.labReports.length && !s.medicinesNow.length) L.push('No reports or medicines were saved in this period.', '');
    L.push('Made with FitSure. Values were read from uploaded papers and should be checked by a doctor.');
    return L.join('\n');
  }

  /* ── one-page handoff summary ──────────────────────────────────── */

  async buildSummary(memberId, includeKeys = INCLUDE_KEYS) {
    const include = new Set(includeKeys);
    const { timeZone, fullName } = await this.#context(memberId);
    const now = this.now();
    const today = localDate(timeZone, now);
    const since = addDays(today, -(ADHERENCE_WINDOW_DAYS - 1));
    const wants = (key) => include.has(key);

    const [conditionRows, medicationRows, reportRows, discharge, adherence, loggedMetrics] = await Promise.all([
      wants('conditions_and_history') ? this.recordsRepo.listActiveConditions(memberId) : [],
      wants('current_medications') ? this.medicationRepo.listMedications(memberId, now) : [],
      wants('latest_blood_report') ? this.recordsRepo.getLabReportRows(memberId) : [],
      wants('hospital_discharge_summary') ? this.recordsRepo.getLatestDocument(memberId, 'discharge_summary') : null,
      wants('last_14_days_of_vitals') ? this.#adherence(memberId, since, today, timeZone, now) : null,
      wants('last_14_days_of_vitals')
        ? this.timeseriesRepo.getMetricPresence(memberId, VITAL_LOGS.map((v) => v.metric), since)
        : new Set(),
    ]);

    const report = buildReportDto(reportRows, { timeZone });
    const conditions = conditionRows.map((row) => row.name);
    const medications = medicationRows.map((row) => ({
      name: row.name,
      dose: row.dose ?? null,
      frequency: row.frequency ?? null,
      text: [row.name, row.dose, row.frequency].filter(Boolean).join(' '),
    }));

    // Highlight what the doctor most needs: anything outside target, plus
    // results flagged as key markers. If nothing qualifies, show the first few.
    const highlighted = report
      ? report.results.filter((r) => ['above_target', 'below_target'].includes(r.status) || r.keyMarker)
      : [];
    const keyResults = highlighted.length ? highlighted : (report?.results.slice(0, 5) ?? []);
    const highlightedIds = new Set(keyResults.map((r) => r.id));

    const logs = VITAL_LOGS.filter((v) => loggedMetrics.has(v.metric));
    const vitalsParts = [];
    if (adherence?.total > 0) vitalsParts.push(`doses taken ${adherence.percent} %`);
    if (logs.length) vitalsParts.push(`${logs.map((l) => l.label).join(' and ')} logs attached`);

    const lines = [{
      label: 'Patient',
      text: [firstName(fullName), conditions.length ? sentenceJoin(conditions) : null].filter(Boolean).join(' · '),
    }];
    if (medications.length) {
      lines.push({ label: 'Medication', text: medications.map((m) => m.text).join(', ') });
    }
    if (report && keyResults.length) {
      lines.push({
        label: `Latest labs (${report.collectedLabel})`,
        text: keyResults
          .map((r) => `${r.shortName} ${r.valueLabel}${r.unit ? ` ${r.unit}` : ''}`)
          .join(', '),
      });
    }
    if (vitalsParts.length) {
      lines.push({ label: `Last ${ADHERENCE_WINDOW_DAYS} days`, text: vitalsParts.join(', ') });
    }

    return {
      generatedAt: now.toISOString(),
      madeAtLabel: `${formatDayMonth(now, timeZone)}, ${localTime(now, timeZone)}`,
      pageCount: 1,
      patientFirstName: firstName(fullName),
      include: [...include],
      lines,
      sections: {
        conditions: conditions.length ? conditions : null,
        medications: medications.length ? medications : null,
        labs: report
          ? {
            collectedOn: report.collectedOn,
            panel: report.panel,
            orderedBy: report.orderedBy?.name ?? null,
            results: report.results.map((r) => ({
              name: r.name,
              shortName: r.shortName,
              value: r.value,
              unit: r.unit,
              status: r.status,
              target: r.target.label,
              highlighted: highlightedIds.has(r.id),
            })),
          }
          : null,
        vitals: adherence || logs.length
          ? {
            windowDays: ADHERENCE_WINDOW_DAYS,
            dosesTaken: adherence?.taken ?? null,
            dosesScheduled: adherence?.total ?? null,
            dosesTakenPercent: adherence?.total > 0 ? adherence.percent : null,
            logsAttached: logs.map((l) => l.metric),
          }
          : null,
      },
      attachments: discharge
        ? [{
          kind: 'discharge_summary',
          documentId: discharge.id,
          title: discharge.title,
          date: discharge.documentDate,
        }]
        : [],
    };
  }

  async #adherence(memberId, since, today, timeZone, now) {
    await this.medicationRepo.ensureDoses(memberId, since, today, timeZone);
    const { taken, total } = await this.medicationRepo.getAdherence(memberId, since, now);
    return { taken, total, percent: total > 0 ? Math.round((100 * taken) / total) : null };
  }
}
