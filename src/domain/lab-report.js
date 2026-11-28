import { REPORT_DISCLAIMER } from '../constants/care.js';
import { formatDayMonth, localDate, monthName } from '../util/time.js';
import { glossaryFor, plainStatus } from './lab-glossary.js';

const decimalsOf = (value) => (String(Number(value)).split('.')[1] ?? '').length;

// Targets and previous values are shown with at least the result's own
// precision, so an HbA1c of 7.4 reads "Target below 7.0", not "Target below 7".
export const formatNumber = (value, minDecimals = 0) => (
  Number.isFinite(Number(value))
    ? Number(value).toFixed(Math.max(decimalsOf(value), minDecimals))
    : ''
);

const STATUS_LABELS = {
  above_target: 'Above target',
  below_target: 'Below target',
  in_range: 'In range',
  no_target: 'No target set',
  no_value: 'No value',
};

// One-sided targets read "below X" / "above X", so the boundary value itself is
// outside the target. Two-sided targets are inclusive ranges.
export function classifyResult(value, low, high) {
  if (value == null) return 'no_value';
  if (low == null && high == null) return 'no_target';
  if (low != null && high != null) {
    if (value > high) return 'above_target';
    if (value < low) return 'below_target';
    return 'in_range';
  }
  if (high != null) return value >= high ? 'above_target' : 'in_range';
  return value <= low ? 'below_target' : 'in_range';
}

export function targetLabel(low, high, decimals = 0) {
  if (low != null && high != null) {
    return `Target ${formatNumber(low, decimals)}–${formatNumber(high, decimals)}`;
  }
  if (high != null) return `Target below ${formatNumber(high, decimals)}`;
  if (low != null) return `Target above ${formatNumber(low, decimals)}`;
  return null;
}

export function summaryHeadline(counts) {
  const withTarget = counts.aboveTarget + counts.belowTarget + counts.inRange;
  if (withTarget === 0) return null;
  const outside = counts.aboveTarget + counts.belowTarget;
  if (outside === 0) return `All ${withTarget} results are within your target.`;
  if (counts.belowTarget === 0) return `${outside} of ${withTarget} results are above your target.`;
  if (counts.aboveTarget === 0) return `${outside} of ${withTarget} results are below your target.`;
  return `${outside} of ${withTarget} results are outside your target.`;
}

export function buildReportDto(rows, { timeZone, contacts = [], title = 'Latest blood report' }) {
  if (!Array.isArray(rows) || rows.length === 0) return null;

  // Filter out vital sign measurements that may have been parsed into records from prescriptions
  const vitalNames = new Set(['pulse rate', 'pulse', 'heart rate', 'spo2', 'oxygen saturation', 'temperature', 'body temp', 'body temperature', 'weight', 'body weight', 'height', 'blood pressure', 'bp']);
  const filteredRows = rows.filter((r) => !vitalNames.has(String(r.name || '').toLowerCase().trim()));
  if (filteredRows.length === 0) return null;

  const results = filteredRows.map((row) => {
    const value = row.value_num ?? row.value_text ?? null;
    const status = classifyResult(row.value_num, row.ref_low, row.ref_high);
    const decimals = Number.isInteger(row.details?.decimals) ? row.details.decimals : decimalsOf(row.value_num);
    const previous = row.prev_at && row.prev_value != null
      ? {
        value: row.prev_value,
        date: localDate(timeZone, row.prev_at),
        month: monthName(row.prev_at, timeZone),
        label: `${monthName(row.prev_at, timeZone)}: ${formatNumber(row.prev_value, decimals)}`,
      }
      : null;
    const glossary = glossaryFor(row.name);
    const pStat = plainStatus(status);
    return {
      id: row.id,
      name: row.name,
      shortName: row.details?.shortName ?? row.name,
      plainName: glossary?.plainName ?? row.details?.shortName ?? row.name,
      about: glossary?.about ?? null,
      category: glossary?.category ?? 'Other Blood Tests',
      code: row.code ?? null,
      value,
      valueLabel: row.value_num != null ? formatNumber(row.value_num, decimals) : (row.value_text ?? null),
      unit: row.unit ?? null,
      status,
      statusLabel: STATUS_LABELS[status],
      plainStatus: pStat,
      target: {
        low: row.ref_low ?? null,
        high: row.ref_high ?? null,
        label: targetLabel(row.ref_low, row.ref_high, decimals),
      },
      previous,
      keyMarker: row.details?.keyMarker === true,
    };
  });

  const counts = {
    total: results.length,
    aboveTarget: results.filter((r) => r.status === 'above_target').length,
    belowTarget: results.filter((r) => r.status === 'below_target').length,
    inRange: results.filter((r) => r.status === 'in_range').length,
    noTarget: results.filter((r) => r.status === 'no_target' || r.status === 'no_value').length,
  };

  const previousDates = rows.map((r) => r.prev_at).filter(Boolean).map((d) => new Date(d).getTime());
  const comparedAt = previousDates.length ? new Date(Math.max(...previousDates)) : null;

  const headline = summaryHeadline(counts);
  const note = headline
    ? `Targets were set by your doctor.${comparedAt ? ` Compared with your previous report from ${monthName(comparedAt, timeZone)}.` : ''}`
    : null;

  const first = rows[0];
  const withDetail = (key) => rows.map((r) => r.details?.[key]).find(Boolean) ?? null;
  const orderedByName = withDetail('orderedBy');
  const orderedContact = orderedByName
    ? contacts.find((c) => c.name.toLowerCase() === orderedByName.toLowerCase()) ?? null
    : null;

  return {
    id: first.document_id ?? null,
    title,
    validation: rows.every((r) => ['patient_confirmed', 'clinician_verified'].includes(r.verification_status))
      ? 'validated'
      : 'needs_review',
    panel: withDetail('panel'),
    collectedAt: first.start_at,
    collectedOn: localDate(timeZone, first.start_at),
    collectedLabel: formatDayMonth(first.start_at, timeZone),
    orderedBy: orderedByName ? { name: orderedByName, contactId: orderedContact?.id ?? null } : null,
    summary: { ...counts, headline, note },
    comparedWith: comparedAt
      ? { date: localDate(timeZone, comparedAt), month: monthName(comparedAt, timeZone) }
      : null,
    results,
    disclaimer: REPORT_DISCLAIMER,
    actions: {
      originalPdf: { documentId: first.document_id ?? null, available: Boolean(first.document_id) },
      share: { contactId: orderedContact?.id ?? null, contactName: orderedContact?.name ?? null },
    },
  };
}

/** One-sentence answer for "show my latest <test>", with the previous value and target. */
export function describeLab(latest, previous, timeZone) {
  const decimals = Number.isInteger(latest.details?.decimals) ? latest.details.decimals : decimalsOf(latest.value_num);
  const value = latest.value_num != null ? formatNumber(latest.value_num, decimals) : latest.value_text;
  const status = classifyResult(latest.value_num, latest.ref_low, latest.ref_high);
  const glossary = glossaryFor(latest.name);
  const pStat = plainStatus(status);
  const displayName = latest.name;

  let text = `Your latest ${displayName} is ${value}${latest.unit ? ` ${latest.unit}` : ''} (${formatDayMonth(latest.start_at, timeZone)})`;
  if (previous?.value_num != null && latest.value_num != null) {
    const direction = latest.value_num < previous.value_num ? 'down from'
      : latest.value_num > previous.value_num ? 'up from' : 'unchanged from';
    text += `, ${direction} ${formatNumber(previous.value_num, decimals)} in ${monthName(previous.start_at, timeZone)}`;
  }
  text += '.';
  const target = targetLabel(latest.ref_low, latest.ref_high, decimals);
  if (target) text += ` ${target}: ${STATUS_LABELS[status].toLowerCase()}.`;
  return {
    text,
    status,
    value,
    unit: latest.unit ?? null,
    plainName: glossary?.plainName ?? displayName,
    about: glossary?.about ?? null,
    target: target ?? null,
    plainStatus: pStat,
  };
}
