import crypto from 'node:crypto';
import { z } from 'zod';
import { ApplicationError } from '../../errors/application-error.js';
import { renderRecordsSummaryPdf } from '../../integrations/pdf/pdf-report.js';
import {
  askBody,
  dateOnly,
  idParam,
  includeBody,
  includeQuery,
  parse,
  searchQuery,
  shareCreateBody,
  timelineQuery,
} from '../../validation/schemas.js';

const rangeQuery = z.object({ from: dateOnly, to: dateOnly });
const confirmBody = z.object({
  items: z.array(z.object({
    index: z.number().int().min(0).max(60),
    take: z.boolean(),
    name: z.string().trim().min(1).max(120).optional(),
    timesPerDay: z.number().int().min(0).max(4).optional(),
    stillTaking: z.boolean().optional(),
  })).min(1).max(60),
});
const doctorBody = z.object({ from: dateOnly, to: dateOnly, name: z.string().trim().min(1).max(120), email: z.string().trim().email().max(254) });
const dayQuery = z.object({ date: dateOnly });

export class RecordsController {
  constructor({ recordsService, shareService, documentService, signingSecret = '', emailService = null }) {
    this.signingSecret = signingSecret;
        this.email = emailService;
    this.records = recordsService;
    this.shares = shareService;
    this.documents = documentService;
  }

  getCalendar = async (req, res) => {
    res.json({ status: 'ok', ...(await this.records.getCalendar(req.memberId, parse(rangeQuery, req.query))) });
  };

  getDay = async (req, res) => {
    res.json({ status: 'ok', ...(await this.records.getDay(req.memberId, parse(dayQuery, req.query).date)) });
  };

  getRangeSummary = async (req, res) => {
    res.json({ status: 'ok', summary: await this.records.getRangeSummary(req.memberId, parse(rangeQuery, req.query)) });
  };

  // The member's own download of the summary PDF
  getRangeSummaryPdf = async (req, res) => {
    const summary = await this.records.getRangeSummary(req.memberId, parse(rangeQuery, req.query));
    this.#sendPdf(res, await renderRecordsSummaryPdf({ summary }), `fitsure-records-${summary.from}-to-${summary.to}.pdf`);
  };

  // A link that opens the summary PDF for 24 hours, to send to a doctor. It is signed, so it cannot be guessed or changed.
  async #summaryLink(req, from, to) {
    await this.records.getRangeSummary(req.memberId, { from, to });
    const expires = Date.now() + 24 * 3_600_000;
    const payload = Buffer.from(JSON.stringify({ m: req.memberId, f: from, t: to, e: expires })).toString('base64url');
    const sig = crypto.createHmac('sha256', this.signingSecret).update(payload).digest('base64url');
    return { url: `${req.protocol}://${req.get('host')}/shared/summary/${payload}.${sig}`, expiresAt: new Date(expires).toISOString() };
  }

  createSummaryLink = async (req, res) => {
    const { from, to } = parse(rangeQuery, req.body ?? {});
    res.status(201).json({ status: 'ok', ...(await this.#summaryLink(req, from, to)) });
  };

  // Email the summary link to a doctor: the name and email are typed by the member. The answer says whether it was really sent.
  sendSummaryToDoctor = async (req, res) => {
    const { from, to, name, email } = parse(doctorBody, req.body ?? {});
    const { url, expiresAt } = await this.#summaryLink(req, from, to);
    let delivery = 'not_configured';
    if (this.email?.sendRecordsSummary) {
      try {
        const patient = (await this.records.getRangeSummary(req.memberId, { from, to })).patientName;
        const result = await this.email.sendRecordsSummary(email.toLowerCase(), { recipientName: name, patientName: patient ?? 'a FitSure member', url, period: `${from} to ${to}` });
        delivery = result?.delivered ? 'sent' : 'failed';
      } catch { delivery = 'failed'; }
    }
    res.status(201).json({ status: 'ok', delivery, url, expiresAt, to: { name, email: email.toLowerCase() } });
  };

  getReading = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.records.getReading(req.memberId, id)) });
  };

  // Read a saved paper again, clearing what an earlier reading produced
  reread = async (req, res) => {
    const { id } = parse(idParam, req.params);
    await this.documents.reprocess(req.memberId, id);
    res.json({ status: 'ok', ...(await this.records.getReading(req.memberId, id)) });
  };

  confirmMedicines = async (req, res) => {
    const { id } = parse(idParam, req.params);
    const { items } = parse(confirmBody, req.body ?? {});
    res.json({ status: 'ok', ...(await this.records.confirmMedicines(req.memberId, id, items)) });
  };

  #sendPdf(res, buffer, filename) {
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Content-Length': buffer.length, 'Cache-Control': 'private, no-store' });
    res.send(buffer);
  }

  search = async (req, res) => {
    res.json({ status: 'ok', ...(await this.records.search(req.memberId, parse(searchQuery, req.query))) });
  };

  ask = async (req, res) => {
    res.json({ status: 'ok', ...(await this.records.ask(req.memberId, parse(askBody, req.body))) });
  };

  // Streams the untouched original upload. Access is authenticated and scoped to
  // the member; the response is never cached by shared proxies or the browser.
  getOriginalFile = async (req, res) => {
    const { id } = parse(idParam, req.params);
    const { buffer, mimeType, filename } = await this.documents.getOriginalFile(req.memberId, id);
    const safeName = String(filename).replace(/[^A-Za-z0-9._-]/g, '_');
    res.set({
      'Content-Type': mimeType,
      'Content-Length': String(buffer.length),
      'Content-Disposition': `inline; filename="${safeName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(buffer);
  };

  getOverview = async (req, res) => {
    res.json({ status: 'ok', ...(await this.records.getOverview(req.memberId)) });
  };

  getLatestReport = async (req, res) => {
    res.json({ status: 'ok', ...(await this.records.getReport(req.memberId)) });
  };

  getReport = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.records.getReport(req.memberId, id)) });
  };

  getConditions = async (req, res) => {
    res.json({ status: 'ok', ...(await this.records.getConditions(req.memberId)) });
  };

  getMedications = async (req, res) => {
    res.json({ status: 'ok', ...(await this.records.getCurrentMedications(req.memberId)) });
  };

  getTimeline = async (req, res) => {
    res.json({ status: 'ok', ...(await this.records.getTimeline(req.memberId, parse(timelineQuery, req.query))) });
  };

  getSummary = async (req, res) => {
    const { include } = parse(includeQuery, req.query);
    res.json({ status: 'ok', summary: await this.records.buildSummary(req.memberId, include) });
  };

  previewHandoff = async (req, res) => {
    const { include } = parse(includeBody, req.body);
    res.json({ status: 'ok', ...(await this.shares.preview(req.memberId, include)) });
  };

  createShares = async (req, res) => {
    const body = parse(shareCreateBody, req.body);
    res.status(201).json({ status: 'ok', ...(await this.shares.create(req.memberId, body)) });
  };

  listShares = async (req, res) => {
    res.json({ status: 'ok', ...(await this.shares.list(req.memberId)) });
  };

  revokeShare = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.shares.revoke(req.memberId, id)) });
  };

  // Public, one-time read of a shared summary.
  resolveShared = async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ status: 'ok', ...(await this.shares.resolve(req.params.token)) });
  };

  // Public signed summary PDF link created by createSummaryLink / sendSummaryToDoctor.
  openSummaryLink = async (req, res) => {
    const raw = String(req.params.token || '');
    const dot = raw.indexOf('.');
    if (dot <= 0 || dot === raw.length - 1) {
      throw new ApplicationError('Invalid summary link', 400, 'invalid_token');
    }
    const payload = raw.slice(0, dot);
    const sig = raw.slice(dot + 1);
    const expected = crypto.createHmac('sha256', this.signingSecret).update(payload).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new ApplicationError('Invalid or tampered summary link', 404, 'invalid_token');
    }
    let claims;
    try {
      claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch {
      throw new ApplicationError('Invalid summary link', 400, 'invalid_token');
    }
    if (!claims?.m || !claims?.f || !claims?.t || !claims?.e || Date.now() > claims.e) {
      throw new ApplicationError('This summary link has expired', 410, 'link_expired');
    }
    const summary = await this.records.getRangeSummary(claims.m, { from: claims.f, to: claims.t });
    this.#sendPdf(res, await renderRecordsSummaryPdf({ summary }), `fitsure-records-${summary.from}-to-${summary.to}.pdf`);
  };
}
