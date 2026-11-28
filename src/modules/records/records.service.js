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

const VITAL_LOGS = [
  { metric: 'blood_pressure_systolic', label: 'BP' },
  { metric: 'blood_glucose', label: 'glucose' },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const encodeCursor = ({ documentDate, id }) => Buffer.from(`${documentDate}|${id}`).toString('base64url');

function decodeCursor(cursor) {
  if (!cursor) return null;
  const [date, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (!DATE.test(date ?? '') || !UUID.test(id ?? '')) {
    throw new ApplicationError('Invalid cursor', 422, 'invalid_cursor');
  }
  return { date, id };
}

export class RecordsService {
  constructor({ recordsRepo, medicationRepo, memberRepo, caregiverRepo, timeseriesRepo, now = () => new Date() }) {
    this.recordsRepo = recordsRepo;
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
