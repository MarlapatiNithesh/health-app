import {
  askBody,
  idParam,
  includeBody,
  includeQuery,
  parse,
  searchQuery,
  shareCreateBody,
  timelineQuery,
} from '../../validation/schemas.js';

export class RecordsController {
  constructor({ recordsService, shareService, documentService }) {
    this.records = recordsService;
    this.shares = shareService;
    this.documents = documentService;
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
}
