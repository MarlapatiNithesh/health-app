import { arr, int, obj, op, pathParam, query, ref, str, uuid } from '../spec-helpers.js';

const T = ['Records'];
const consent = [403];
const id = pathParam('id');
const INCLUDE = ['latest_blood_report', 'current_medications', 'last_14_days_of_vitals', 'conditions_and_history', 'hospital_discharge_summary'];
const include = arr(str({ enum: INCLUDE }));

export const recordsPaths = {
  '/v1/me/records': { get: op({
    summary: 'Records screen', tags: T, errors: consent,
    description: 'Header, quick-filter chips, latest blood report, conditions, history timeline (first page) and doctor-handoff options in one call. A new member gets an empty but valid payload.',
  }) },
  '/v1/me/records/reports/latest': { get: op({ summary: 'Latest lab report with targets and previous values', tags: T, errors: [404, ...consent] }) },
  '/v1/me/records/reports/{id}': { get: op({ summary: 'One lab report', tags: T, errors: [404, ...consent], params: [id] }) },
  '/v1/me/records/conditions': { get: op({ summary: 'Active conditions', tags: T, errors: consent }) },
  '/v1/me/records/medications': { get: op({ summary: 'Current medications (in the order started)', tags: T, errors: consent }) },
  '/v1/me/records/timeline': { get: op({
    summary: 'History timeline, newest first (keyset pagination)', tags: T, errors: consent,
    params: [
      query('limit', int({ minimum: 1, maximum: 50, default: 20 })),
      query('cursor', str(), 'Opaque. Pass the `nextCursor` of the previous page.'),
      query('type', str({ enum: ['lab_report', 'imaging', 'discharge_summary', 'doctor_note', 'prescription', 'other'] })),
    ],
  }) },
  '/v1/me/records/summary': { get: op({
    summary: 'Preview of the doctor summary', tags: T, errors: consent,
    params: [query('include', str(), 'Comma-separated subset of: ' + INCLUDE.join(', '))],
  }) },
  '/v1/me/records/search': { get: op({
    summary: 'Search labs, conditions, medications and documents', tags: T, errors: consent,
    description: 'Prefix and multi-word matching over full-text indexes. Symbols-only queries return 422 `invalid_query`.',
    params: [query('q', str({ minLength: 1, maxLength: 100 })), query('limit', int({ minimum: 1, maximum: 50, default: 20 }))],
  }) },
  '/v1/me/records/ask': { post: op({
    summary: 'Ask for any record in plain words', tags: T, errors: consent,
    description: 'Deterministic lookup (no AI model): lab trends, medications, conditions, allergies, latest report. Unknown questions return `kind: not_understood` with suggestions.',
    body: obj({ question: str({ minLength: 2, maxLength: 300, example: 'show my latest HbA1c' }) }, ['question']),
  }) },
  '/v1/me/records/documents/{id}/file': { get: op({
    summary: 'Open the original uploaded file', tags: T, errors: [404, 503, ...consent], params: [id], noBody: true,
    ok: 'The untouched file bytes (`application/pdf`, image, ...). Headers: `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`.',
  }) },
  '/v1/me/records/handoff/preview': { post: op({
    summary: 'Preview what a doctor would receive', tags: T, errors: consent,
    description: 'Shares first name only and never the email address. `include` must contain at least one item.',
    body: obj({ include }),
  }) },
  '/v1/me/records/shares': {
    post: op({
      summary: 'Email a one-time summary link', tags: T, status: 201, errors: [404, 429, ...consent],
      description: 'Up to 5 recipients, each an existing `contactId` or `{ name, email }`. Link expires in 7 days and works once. Only a hash of the token is stored. If the email fails the link is revoked.',
      body: obj({ recipients: arr({ oneOf: [obj({ contactId: uuid() }, ['contactId']), obj({ name: str(), email: str({ format: 'email' }) }, ['name', 'email'])] }), include }, ['recipients']),
    }),
    get: op({ summary: 'Links you have sent, with status (active, viewed, revoked, expired)', tags: T, errors: consent }),
  },
  '/v1/me/records/shares/{id}': { delete: op({ summary: 'Revoke a link (idempotent)', tags: T, errors: [404, ...consent], params: [id] }) },
  '/v1/shared/{token}': { get: op({
    summary: 'Open a shared summary (recipient, no login)', tags: ['Records'], auth: false, errors: [404, 410, 429],
    description: 'Succeeds exactly once. Afterwards: 410 `link_unavailable` with `details[0].reason` = `used`, `revoked` or `expired`.',
    params: [pathParam('token', str({ minLength: 64, maxLength: 64 }))], ok: ref('Ok'),
  }) },
  '/v1/me/records/calendar': { get: op({ summary: 'Calendar events for records', tags: T, errors: consent }) },
  '/v1/me/records/day': { get: op({ summary: 'Daily records overview', tags: T, errors: consent }) },
  '/v1/me/records/range-summary': { get: op({ summary: 'Range summary data', tags: T, errors: consent }) },
  '/v1/me/records/range-summary.pdf': { get: op({ summary: 'Range summary PDF export', tags: T, errors: consent, noBody: true }) },
  '/v1/me/records/range-summary/link': { post: op({ summary: 'Create one-time range summary link', tags: T, errors: consent }) },
  '/v1/me/records/range-summary/send': { post: op({ summary: 'Send range summary directly to doctor', tags: T, errors: consent }) },
  '/v1/me/records/documents/{id}/reading': { get: op({ summary: 'Extracted readings for document', tags: T, errors: consent, params: [id] }) },
  '/v1/me/records/documents/{id}/reread': { post: op({ summary: 'Re-extract document information', tags: T, errors: consent, params: [id] }) },
  '/v1/me/records/documents/{id}/medicines/confirm': { post: op({ summary: 'Confirm parsed medicines from document', tags: T, errors: consent, params: [id] }) },
  '/v1/shared/summary/{token}': { get: op({ summary: 'Open range summary share link', tags: ['Records'], auth: false, errors: [404, 410, 429], params: [pathParam('token', str())] }) },
  '/v1/me/records/summary/{token}': { get: op({ summary: 'Open range summary share link', tags: ['Records'], auth: false, errors: [404, 410, 429], params: [pathParam('token', str())] }) },
};
