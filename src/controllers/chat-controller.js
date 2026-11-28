import { asyncHandler } from '../middleware/async-handler.js';
import { ApplicationError } from '../errors/application-error.js';

export class ChatController {
  constructor({ clinicalOrchestratorService, chatService, clinicalRulesService, clinicalRepo }) {
    this.chatService = chatService || clinicalOrchestratorService;
    this.clinicalOrchestratorService = this.chatService;
    this.clinicalRulesService = clinicalRulesService;
    this.clinicalRepo = clinicalRepo;
  }

  chat = asyncHandler(async (req, res) => {
    const { encounterId, message, intent, stream, answers, field, answerValue } = req.body;
    if (!message || typeof message !== 'string' || !message.trim()) {
      throw new ApplicationError('Message text is required', 400, 'validation_error');
    }

    if (stream) {
      // SSE Setup for real-time agentic progress updates
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive'
      });

      const onProgress = (statusMsg) => {
        res.write(`data: ${JSON.stringify({ event: 'progress', message: statusMsg })}\n\n`);
      };

      try {
        const response = await this.chatService.handleChatMessage({
          patientId: req.memberId,
          encounterId,
          message: message.trim(),
          intent,
          answers,
          field,
          answerValue,
          onProgress,
        });
        res.write(`data: ${JSON.stringify({ event: 'complete', data: response })}\n\n`);
        res.end();
      } catch (err) {
        res.write(`data: ${JSON.stringify({ event: 'error', message: err.message })}\n\n`);
        res.end();
      }
      return;
    }

    const response = await this.chatService.handleChatMessage({
      patientId: req.memberId,
      encounterId,
      message: message.trim(),
      intent,
      answers,
      field,
      answerValue,
    });

    res.json(response);
  });

  ragQuery = asyncHandler(async (req, res) => {
    const { query } = req.body;
    if (!query) throw new ApplicationError('Query is required', 400, 'validation_error');

    const result = await this.chatService.queryRAG(req.memberId, query);
    res.json(result);
  });

  validateDrug = asyncHandler(async (req, res) => {
    const drug = req.body.drug || req.body.medicationName || req.body.medication || req.body.name;
    const { context } = req.body;
    if (!drug) throw new ApplicationError('Drug name is required', 400, 'validation_error');
    const patientContext = context || (await this.clinicalRepo.getPatientContext(req.memberId));

    const result = await this.clinicalRulesService.validateDrugAction({
      drug,
      context: patientContext,
    });

    res.json(result);
  });

  submitFeedback = asyncHandler(async (req, res) => {
    const { messageId, encounterId = null, rating, helpful, feedbackText = null, category = null, tags = [] } = req.body ?? {};
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const normalizedRating = rating === 'thumbs_down' || helpful === false ? 'thumbs_down' : 'thumbs_up';
    const cleanEncounterId = UUID_RE.test(String(encounterId || '')) ? encounterId : null;
    const cleanTags = Array.isArray(tags) ? tags.map(String) : (category ? [String(category)] : []);
    const cleanText = feedbackText ? String(feedbackText) : (category ? String(category) : null);

    if (!messageId || !UUID_RE.test(String(messageId))) {
      return res.json({ status: 'ok', recorded: false, rating: normalizedRating });
    }

    const pool = this.clinicalRepo?.pool;
    if (!pool) {
      return res.json({ status: 'ok', recorded: false, rating: normalizedRating });
    }

    await pool.query(
      `INSERT INTO patients (id, preferred_language, units_system, privacy_level)
       VALUES ($1, 'en-IN', 'metric', 'standard')
       ON CONFLICT (id) DO NOTHING`,
      [req.memberId],
    );
    const { rows } = await pool.query(
      `INSERT INTO chat_feedback (message_id, patient_id, encounter_id, rating, feedback_text, tags)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, message_id AS "messageId", rating, created_at AS "createdAt"`,
      [messageId, req.memberId, cleanEncounterId, normalizedRating, cleanText, cleanTags],
    );
    return res.status(201).json({ status: 'ok', recorded: true, feedback: rows[0] });
  });

  summarizeSession = asyncHandler(async (req, res) => {
    const { encounterId } = req.body ?? {};
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!encounterId || !UUID_RE.test(String(encounterId))) {
      throw new ApplicationError('Valid encounterId is required', 422, 'validation_error');
    }
    const encounter = await this.chatService?.encounterRepo?.findEncounterById(encounterId);
    if (!encounter || encounter.patientId !== req.memberId) {
      throw new ApplicationError('Encounter not found', 404, 'not_found');
    }
    const msgs = Array.isArray(encounter.messages) ? encounter.messages : [];
    const snippet = msgs.slice(-4).map((m) => `${m.role}: ${String(m.content || '').slice(0, 120)}`).join(' | ');
    const summary = encounter.summary || snippet || 'Clinical consultation session active.';
    await this.clinicalRepo?.pool?.query(
      `UPDATE chat_sessions SET summary = $2, updated_at = now() WHERE id = $1`,
      [encounterId, summary.slice(0, 1000)],
    );
    return res.json({ status: 'ok', encounterId, summary });
  });
}

export const OrchestratorController = ChatController;
export default ChatController;
