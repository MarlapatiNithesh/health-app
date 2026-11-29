import { logger } from '../../logger.js';
import { ClinicalTriageMapper } from '../clinical/clinical-triage.mapper.js';
import { globalGeminiClient } from '../../integrations/ai/gemini.client.js';
import { SymptomPriorityService } from './symptom-priority.service.js';
import { ResponseSafetyValidator } from './response-safety.service.js';

// ── Emergency red-flag patterns ────────────────────────────────────────────────
const RED_FLAG_ITEMS = [
  { trigger: 'chest pain', message: 'Severe chest pain or pressure requires immediate emergency attention.', regex: /\b(?:severe\s+)?chest\s+pain\b/i },
  { trigger: 'shortness of breath', message: 'Difficulty breathing or sudden shortness of breath is a critical symptom.', regex: /\b(?:shortness\s+of\s+breath|difficulty\s+breathing|can't\s+breathe|cannot\s+breathe)\b/i },
  { trigger: 'loss of consciousness', message: 'Fainting or loss of consciousness requires urgent clinical evaluation.', regex: /\b(?:loss\s+of\s+consciousness|fainting|passed\s+out|fainted)\b/i },
  { trigger: 'sudden weakness', message: 'Sudden weakness or numbness on one side of the face/body may indicate stroke.', regex: /\b(?:sudden\s+weakness|facial\s+droop|arm\s+weakness|face\s+drooping)\b/i },
  { trigger: 'slurred speech', message: 'Sudden slurred speech or confusion may indicate stroke. Call emergency services.', regex: /\b(?:slurred\s+speech|cannot\s+speak\s+clearly|can't\s+speak)\b/i },
  { trigger: 'anaphylaxis', message: 'Signs of anaphylaxis (throat swelling, hives, difficulty breathing) are life-threatening.', regex: /\b(?:anaphylaxis|throat\s+swelling|closing\s+up|severe\s+allergic\s+reaction)\b/i },
  { trigger: 'suicidal ideation', message: 'If you are having thoughts of harming yourself, please reach out immediately to emergency services or a crisis helpline.', regex: /\b(?:want\s+to\s+die|kill\s+myself|end\s+my\s+life|suicid|self.harm|harm\s+myself)\b/i },
  { trigger: 'severe bleeding', message: 'Severe or uncontrolled bleeding requires immediate emergency care.', regex: /\b(?:severe\s+bleeding|uncontrolled\s+bleeding|bleeding\s+heavily|haemorrhage|hemorrhage)\b/i },
];

// ── Intent classification ──────────────────────────────────────────────────────
const INTENT_MAP = [
  { intent: 'symptom_report', regex: /\b(?:pain|fever|cough|symptom|ache|sore|dizzy|nausea|hurt|feel\s+(?:sick|bad|ill|unwell)|breathless|swelling|rash|bleed|vomit|diarrhoea|diarrhea|fatigue|tired|weak)\b/i },
  { intent: 'medication_question', regex: /\b(?:medicine|drug|pill|prescription|dose|dosage|medication|tablet|capsule|take|refill|pharmacy|side effect|interaction)\b/i },
  { intent: 'factual_record_query', regex: /\b(?:record|history|diagnosis|condition|allergy|allergies|blood\s+group|profile)\b/i },
  { intent: 'health_trend_question', regex: /\b(?:trend|heart\s+rate|hrv|sleep|spo2|oxygen|activity|steps|calories|wearable|tracker)\b/i },
  { intent: 'document_question', regex: /\b(?:document|file|report|test|lab|result|scan|x-ray|mri|upload|pdf)\b/i },
  { intent: 'general_health_question', regex: /\b(?:diet|exercise|healthy|nutrition|workout|wellness)\b/i },
];

const PLACEHOLDER_VECTOR = new Float32Array(768).fill(0.01);

// Maximum prior encounters to show in session memory
const MAX_PRIOR_ENCOUNTERS = 4;
// How many messages to keep in LLM context (prevents token overflow)
const MAX_CONTEXT_MESSAGES = 30;

export class ChatService {
  constructor({
    encounterRepo,
    clinicalRepo,
    documentRepo,
    clinicalRulesService,
    llmService,
    geminiClient = globalGeminiClient,
    symptomPriorityService = null,
    responseSafetyValidator = null,
  }) {
    this.encounterRepo = encounterRepo;
    this.clinicalRepo = clinicalRepo;
    this.documentRepo = documentRepo;
    this.clinicalRulesService = clinicalRulesService;
    this.llmService = llmService;
    this.geminiClient = geminiClient;

    // Use injected or create defaults
    this.symptomPriorityService = symptomPriorityService || new SymptomPriorityService();
    this.responseSafetyValidator = responseSafetyValidator || new ResponseSafetyValidator();
  }

  /**
   * A file shared in the chat (photo, PDF, text, spreadsheet text, audio...): the assistant reads it together with the
   * person's question and their own chart, and both messages are kept in the conversation.
   * Types the reader cannot open (for example Word files) get an honest answer instead of a guess.
   */
  async handleAttachment({ patientId, encounterId = null, message = '', file }) {
    const isUuid = encounterId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(encounterId));
    let encounter = isUuid ? await this.encounterRepo.findEncounterById(encounterId).catch(() => null) : null;
    if (!encounter) encounter = await this.encounterRepo.createEncounter(patientId, { intent: 'document_question' });
    const id = encounter.id;

    const name = String(file.originalname || 'file').slice(0, 120);
    const mime = String(file.mimetype || 'application/octet-stream').toLowerCase();
    const question = String(message || '').trim() || 'Please explain what this file shows in simple words.';
    await this.encounterRepo.appendMessage(id, patientId, { role: 'user', content: `Shared a file: ${name}\n${question}`, meta: { attachment: { name, mime, size: file.size } } });

    const readable = /^(image\/|audio\/|video\/|application\/pdf$|text\/|application\/(json|xml|csv)$)/.test(mime);
    let reply;
    if (!readable) {
      reply = `I cannot open ${name} (${mime || 'unknown type'}). Please share it as a PDF, a photo or a plain text file, and I will read it.`;
    } else if (!this.geminiClient?.apiKey) {
      reply = 'File reading is not set up on this server.';
    } else {
      let context = '';
      try { context = JSON.stringify(await this.clinicalRepo.getPatientContext(patientId)).slice(0, 2500); } catch { /* chart is optional */ }
      const system = 'You are FitSure MediBot, a careful health assistant for an older adult. Read the shared file and answer the question in short, plain sentences. Say what the file contains (values, medicines, dates). Do not diagnose and do not change medicines. If something is serious or unclear, tell them to ask their doctor. Reply in the language of the question.' + (context ? ` The person's chart: ${context}` : '');
      const parts = file.buffer.length < 18_000_000 && !/^text\//.test(mime) && mime !== 'application/json' && mime !== 'application/xml' && mime !== 'application/csv'
        ? [{ inline_data: { mime_type: mime, data: file.buffer.toString('base64') } }, { text: question }]
        : [{ text: `File ${name}:\n${file.buffer.toString('utf8').slice(0, 60_000)}\n\nQuestion: ${question}` }];
      reply = await this.geminiClient.generateContent([{ role: 'user', parts }], system, { temperature: 0.2, maxOutputTokens: 2048 }).catch(() => '');
      if (!reply) reply = 'I could not read that file right now. Please try again in a moment.';
    }
    const saved = await this.encounterRepo.appendMessage(id, patientId, { role: 'assistant', content: reply });
    return { encounterId: id, role: 'assistant', content: reply, messageId: saved?.id ?? null, attachment: { name, mime } };
  }

  // ── Main chat handler ───────────────────────────────────────────────────────

  async handleChatMessage({
    patientId,
    encounterId = null,
    message,
    intent = null,
    answers = null,
    field = null,
    answerValue = null,
    onProgress = null,
  }) {
    const startTime = Date.now();

    // ── Step 1: Resume or create encounter ─────────────────────────────────────
    const isUuid = encounterId && typeof encounterId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(encounterId);

    let encounter = isUuid
      ? await this.encounterRepo.findEncounterById(encounterId).catch(() => null)
      : null;

    if (!encounter) {
      encounter = await this.encounterRepo.createEncounter(patientId, {
        intent: intent || this.#classifyIntent(message),
      });
      encounterId = encounter.id;
    } else {
      encounterId = encounter.id;
    }

    // ── Step 2: Persist user message ───────────────────────────────────────────
    await this.encounterRepo.appendMessage(encounterId, patientId, {
      role: 'user',
      content: message,
    });

    // ── Step 3: Emergency red-flag screen (runs BEFORE anything else) ──────────
    const redFlagMatch = this.#screenRedFlags(message);
    if (redFlagMatch) {
      const alertResponse = `🚨 **EMERGENCY WARNING**: ${redFlagMatch.message} Please seek immediate emergency medical care (call 112 / 911 / 999) or go to the nearest emergency department right now.`;

      const [, assistantMsg] = await Promise.all([
        this.encounterRepo.updateEncounterStatus(encounterId, {
          status: 'high_risk',
          riskLevel: 'high',
          flaggedForReview: true,
          summary: `EMERGENCY ALERT: ${redFlagMatch.trigger}`,
        }),
        this.encounterRepo.appendMessage(encounterId, patientId, {
          role: 'assistant',
          content: alertResponse,
          meta: { emergency: true, trigger: redFlagMatch.trigger },
          latencyMs: Date.now() - startTime,
        }),
      ]);

      return ClinicalTriageMapper.toChatResponseDto({
        encounterId,
        role: 'assistant',
        content: alertResponse,
        riskLevel: 'high',
        status: 'high_risk',
        messageId: assistantMsg.id,
        latencyMs: Date.now() - startTime,
        emergencyFlag: true,
        trigger: redFlagMatch.trigger,
      });
    }

    // ── Step 4: Parallel data fetch — patient context, prior encounters, RAG ────
    onProgress?.('Fetching Patient 360 profile, lab results, and medical history...');
    
    const [patientContext, refreshedEncounter, ragEvidence, priorEncounters, semanticMemory, emotionState] = await Promise.all([
      this.clinicalRepo.getPatientContext(patientId),
      this.encounterRepo.findEncounterById(encounterId),
      this.#retrieveDualSearchEvidence(patientId, message),
      this.encounterRepo.listEncountersByPatient(patientId, MAX_PRIOR_ENCOUNTERS + 1).catch(() => []),
      this.#retrieveSemanticMemory(patientId, message),
      this.llmService.detectEmotion ? this.llmService.detectEmotion(message) : null // NEW: Emotion Routing
    ]);

    // ── Step 5: Structured symptom extraction ──────────────────────────────────
    onProgress?.('Running clinical triage and symptom classification...');

    const currentSymptomState = refreshedEncounter?.symptomState || {};
    const isSymptomIntent = this.#classifyIntent(message) === 'symptom_report' ||
      this.symptomPriorityService.isSymptomReport(message) ||
      !!currentSymptomState?.primarySymptom;

    let updatedSymptomState = currentSymptomState;

    if (answers && typeof answers === 'object') {
      for (const [k, v] of Object.entries(answers)) {
        if (v !== null && v !== undefined && v !== '') {
          updatedSymptomState[k] = v;
        }
      }
      await this.encounterRepo.upsertSymptomState(encounterId, patientId, updatedSymptomState).catch(() => {});
    }

    if (field && answerValue !== null && answerValue !== undefined) {
      updatedSymptomState = {
        ...updatedSymptomState,
        [field]: answerValue,
      };
      await this.encounterRepo.upsertSymptomState(encounterId, patientId, updatedSymptomState).catch(() => {});
    }

    if (isSymptomIntent) {
      updatedSymptomState = await this.#extractAndMergeSymptoms(
        encounterId, patientId, message, updatedSymptomState
      );
    }

    // ── Step 6: Determine next assessment field ────────────────────────────────
    const nextField = isSymptomIntent
      ? this.symptomPriorityService.getNextField(updatedSymptomState)
      : null;

    const assessmentComplete = isSymptomIntent &&
      this.symptomPriorityService.isMinimumComplete(updatedSymptomState);

    // ── Step 7: Final risk assessment if assessment just completed ─────────────
    let riskAssessment = null;
    if (isSymptomIntent && assessmentComplete && !currentSymptomState?.riskAssessed) {
      riskAssessment = this.symptomPriorityService.assessRisk(updatedSymptomState, patientContext);
      logger.info('ChatService: symptom assessment complete, risk assessed', {
        riskLevel: riskAssessment.riskLevel,
        rules: riskAssessment.triggeredRules,
      });

      // Update encounter risk level based on assessment
      if (riskAssessment.riskLevel === 'high') {
        await this.encounterRepo.updateEncounterStatus(encounterId, {
          riskLevel: 'high',
          flaggedForReview: true,
        }).catch(() => {});
      } else if (riskAssessment.riskLevel === 'medium') {
        await this.encounterRepo.updateEncounterStatus(encounterId, { riskLevel: 'medium' }).catch(() => {});
      }

      // Mark symptom state as risk-assessed so we don't re-assess next turn
      await this.encounterRepo.upsertSymptomState(encounterId, patientId, {
        ...updatedSymptomState,
        riskAssessed: true,
        riskLevel: riskAssessment.riskLevel,
        triggeredRules: riskAssessment.triggeredRules,
      }).catch(() => {});
    }

    // ── Step 8: Escalate HIGH risk encounters immediately ──────────────────────
    if (riskAssessment?.riskLevel === 'high') {
      const escalationResponse = `⚠️ **Based on your symptom assessment**, your reported symptoms — particularly ${updatedSymptomState.primarySymptom || 'the symptoms described'} — warrant **urgent medical attention**.

${riskAssessment.summary}

**Please take one of the following actions immediately:**
- Call your local emergency number (112 / 911 / 999)
- Go to the nearest Emergency Department
- Call your doctor or an emergency after-hours service right now

Do not wait. This is not a diagnosis, but your symptoms require professional clinical evaluation without delay.`;

      const [, assistantMsg] = await Promise.all([
        this.encounterRepo.updateEncounterStatus(encounterId, {
          status: 'high_risk',
          riskLevel: 'high',
          flaggedForReview: true,
          summary: riskAssessment.summary,
        }),
        this.encounterRepo.appendMessage(encounterId, patientId, {
          role: 'assistant',
          content: escalationResponse,
          meta: { escalation: true, riskLevel: 'high', triggeredRules: riskAssessment.triggeredRules },
          latencyMs: Date.now() - startTime,
        }),
      ]);

      return ClinicalTriageMapper.toChatResponseDto({
        encounterId,
        role: 'assistant',
        content: escalationResponse,
        riskLevel: 'high',
        status: 'high_risk',
        messageId: assistantMsg.id,
        latencyMs: Date.now() - startTime,
        symptomState: updatedSymptomState,
        riskAssessment,
      });
    }

    // ── Step 9: Build system prompt ────────────────────────────────────────────
    const priorEncounterList = (priorEncounters || [])
      .filter((e) => e.id !== encounterId); // exclude current session

    const systemPrompt = this.#buildSystemPrompt(
      patientContext,
      updatedSymptomState,
      ragEvidence,
      priorEncounterList,
      semanticMemory,
      emotionState, // Inject emotion state
      nextField,
      isSymptomIntent,
      assessmentComplete
    );

    // ── Step 10: Build message history (windowed) ──────────────────────────────
    const allMessages = (refreshedEncounter?.messages || [])
      .map((m) => ({ role: m.role, content: m.content }));

    // Keep last N messages to avoid token overflow, always keep the first (if system)
    const windowedMessages = allMessages.length > MAX_CONTEXT_MESSAGES
      ? allMessages.slice(-MAX_CONTEXT_MESSAGES)
      : allMessages;

    // ── Step 11: LLM call (with tool-calling loop) ─────────────────────────────
    onProgress?.('Generating Differential Diagnosis and formulating clinical response...');
    
    const toolHandlers = this.#buildToolHandlers(patientId, encounterId);
    let llmResult;
    
    if (this.llmService.generateWithToolCalling) {
      llmResult = await this.llmService.generateWithToolCalling({
        messages: windowedMessages,
        systemPrompt,
        toolHandlers,
      });
    } else {
      llmResult = await this.llmService.generateCompletion({
        messages: windowedMessages,
        systemPrompt,
      });
    }

    let finalContent = llmResult.content;

    // ── Step 11.5: The Clinical Critic (Multi-Agent Review) ─────────────────
    if (this.llmService.clinicalReviewAgent) {
      onProgress?.('Attending Physician Agent is reviewing the draft against your allergy list...');
      
      const allergiesText = (patientContext.allergies || []).map(a => a.substance || a.name).join(', ') || 'None';
      const criticResult = await this.llmService.clinicalReviewAgent(finalContent, allergiesText);
      
      if (criticResult && criticResult.approved === false) {
        logger.warn('ChatService: Clinical Critic REJECTED draft', { reason: criticResult.reason });
        
        windowedMessages.push({ role: 'assistant', content: finalContent });
        windowedMessages.push({ role: 'user', content: `[CRITICAL REVIEW BOARD]: Your previous draft was rejected by the Attending Physician because: ${criticResult.reason}. Please rewrite your response to be safe.` });
        
        const rewriteResult = await this.llmService.generateCompletion({
          messages: windowedMessages,
          systemPrompt,
        });
        finalContent = rewriteResult.content;
      }
    }

    // ── Step 12: Response safety validation ───────────────────────────────────
    const validationResult = this.responseSafetyValidator.validate(finalContent, {
      patientContext,
      symptomState: updatedSymptomState,
      isSymptomAssessment: isSymptomIntent && !assessmentComplete,
      nextRequiredField: nextField,
    });

    if (validationResult.status === 'REVISE' && validationResult.revisedContent) {
      finalContent = validationResult.revisedContent;
      logger.info('ChatService: response revised by safety validator', { reason: validationResult.reason });
    } else if (validationResult.status === 'BLOCK') {
      logger.warn('ChatService: response BLOCKED by safety validator', { reason: validationResult.reason });
      finalContent = 'I\'m sorry, I wasn\'t able to generate an appropriate response for that. Please consult your healthcare provider for specific medical guidance.';
    }

    // ── Step 12.5: Parse structured response & interactive follow-up ──────────
    const { messageText, interactiveQuestion, interactiveQuestions, isComplete: parsedComplete } = this.#parseLlmResponseAndFollowUp(
      finalContent,
      {
        nextField,
        isSymptomIntent,
        assessmentComplete,
        symptomState: updatedSymptomState,
      }
    );
    finalContent = messageText;
    const isAssessmentDone = Boolean(parsedComplete || assessmentComplete);

    // ── Step 13: Persist assistant message + model run ─────────────────────────
    const [, assistantMsg] = await Promise.all([
      this.encounterRepo.logModelRun(encounterId, patientId, {
        modelName: llmResult.modelName,
        modelVersion: llmResult.modelVersion,
        promptHash: llmResult.promptHash,
        inputTokens: llmResult.tokens?.input ?? Math.round((finalContent || '').length / 4),
        outputTokens: llmResult.tokens?.output ?? Math.round((finalContent || '').length / 4),
        latencyMs: llmResult.latencyMs,
      }),
      this.encounterRepo.appendMessage(encounterId, patientId, {
        role: 'assistant',
        content: finalContent,
        latencyMs: llmResult.latencyMs,
        meta: {
          model: llmResult.modelName,
          safetyStatus: validationResult.status,
          nextField: nextField || null,
          assessmentComplete: isAssessmentDone,
          interactiveQuestion: interactiveQuestion || null,
          interactiveQuestions: interactiveQuestions || [],
          isComplete: isAssessmentDone,
        },
      }),
    ]);

    // ── Step 14: Auto-summarise if assessment just completed ───────────────────
    if (isAssessmentDone && !currentSymptomState?.riskAssessed) {
      this.#summariseAndPersistEncounter(encounterId, patientId, refreshedEncounter?.messages || [])
        .catch((err) => logger.warn('ChatService: background summarisation failed', { error: err.message }));
    }

    return ClinicalTriageMapper.toChatResponseDto({
      encounterId,
      role: 'assistant',
      content: finalContent,
      riskLevel: refreshedEncounter?.riskLevel || 'low',
      status: refreshedEncounter?.status || 'in_progress',
      messageId: assistantMsg.id,
      latencyMs: Date.now() - startTime,
      symptomState: updatedSymptomState,
      nextField,
      assessmentComplete: isAssessmentDone,
      interactiveQuestion: interactiveQuestion || null,
      interactiveQuestions: interactiveQuestions || [],
      isComplete: isAssessmentDone,
    });
  }

  // ── RAG query endpoint ──────────────────────────────────────────────────────

  async queryRAG(patientId, queryText) {
    try {
      let queryVector = PLACEHOLDER_VECTOR;
      if (typeof this.geminiClient?.embedContent === 'function' && queryText) {
        queryVector = await this.geminiClient.embedContent(queryText).catch(() => PLACEHOLDER_VECTOR);
      }

      const [results, patientContext] = await Promise.all([
        this.documentRepo.searchEmbeddings(patientId, queryVector, 5),
        this.clinicalRepo?.getPatientContext ? this.clinicalRepo.getPatientContext(patientId) : null,
      ]);

      const matchingMeds = (patientContext?.activeMedications || []).filter((m) => {
        const name = m?.name || m?.medicationName;
        return name && queryText.toLowerCase().includes(name.toLowerCase());
      });
      const matchingLabs = (patientContext?.recentLabs || []).filter((l) => {
        const name = l?.name || l?.testName;
        return name && queryText.toLowerCase().includes(name.toLowerCase());
      });

      return ClinicalTriageMapper.toRagResponseDto({
        query: queryText,
        results,
        structuredEvidence: {
          medications: matchingMeds,
          labs: matchingLabs,
        },
      });
    } catch {
      return ClinicalTriageMapper.toRagResponseDto({ query: queryText, results: [], structuredEvidence: { medications: [], labs: [] } });
    }
  }

  // ── Private: Tool Calling ───────────────────────────────────────────────────

  #buildToolHandlers(patientId, encounterId) {
    return {
      get_patient_profile:      async () => this.clinicalRepo?.findPatientById?.(patientId) ?? { error: 'Not available' },
      get_medical_history:      async () => this.clinicalRepo?.findClinicalRecords?.(patientId, 'condition') ?? [],
      get_current_medications:  async () => this.clinicalRepo?.findClinicalRecords?.(patientId, 'medication') ?? [],
      get_allergies:            async () => this.clinicalRepo?.findClinicalRecords?.(patientId, 'allergy') ?? [],
      get_recent_labs:          async () => this.clinicalRepo?.findClinicalRecords?.(patientId, 'lab_result') ?? [],
      check_drug_interactions:  async (args) => this.clinicalRulesService?.checkMedication?.(patientId, args.drug) ?? { error: 'Not implemented' },
      search_medical_knowledge: async (args) => this.#searchGuidelinesRAG(args.query),
    };
  }

  async #searchGuidelinesRAG(queryText) {
    if (typeof this.documentRepo?.searchGuidelineEmbeddings !== 'function') return [];
    try {
      let queryVector = PLACEHOLDER_VECTOR;
      if (typeof this.geminiClient?.embedContent === 'function' && queryText) {
        queryVector = await this.geminiClient.embedContent(queryText).catch(() => PLACEHOLDER_VECTOR);
      }
      return await this.documentRepo.searchGuidelineEmbeddings(queryVector, 3);
    } catch (err) {
      logger.debug('Guideline embedding search bypassed', { error: err.message });
      return [];
    }
  }

  // ── Private: structured symptom extraction ──────────────────────────────────

  async #extractAndMergeSymptoms(encounterId, patientId, text, existingState) {
    try {
      // Use LLM JSON extraction if API key available, else fall back to regex
      let extracted = {};

      if (this.llmService?.generateJsonExtraction) {
        extracted = await this.llmService.generateJsonExtraction(text, existingState);
      }

      // Regex fallback for severity and duration (always run as safety net)
      const SEVERITY_REGEX = /\b([0-9]|10)\s*(?:\/10|out of 10)\b|\bseverity (?:is )?([0-9]|10)\b/i;
      const DURATION_REGEX = /\b(\d+)\s*(days?|weeks?|months?|hours?|minutes?)\b/i;

      if (!extracted.severity) {
        const sevMatch = SEVERITY_REGEX.exec(text);
        if (sevMatch) extracted.severity = parseInt(sevMatch[1] || sevMatch[2], 10);
      }
      if (!extracted.duration) {
        const durMatch = DURATION_REGEX.exec(text);
        if (durMatch) extracted.duration = `${durMatch[1]} ${durMatch[2]}`;
      }

      // Merge new extraction over existing state
      const merged = {};
      // Start with existing
      Object.assign(merged, existingState);
      // Apply new extractions (only non-empty values)
      for (const [key, val] of Object.entries(extracted)) {
        if (val !== null && val !== undefined && val !== '') {
          merged[key] = val;
        }
      }

      if (Object.keys(extracted).length > 0) {
        await this.encounterRepo.upsertSymptomState(encounterId, patientId, merged)
          .catch((err) => logger.debug('ChatService: symptom state upsert failed', { error: err.message }));
        logger.debug('ChatService: symptom state updated', { extracted: Object.keys(extracted), merged: Object.keys(merged) });
      }

      return merged;
    } catch (err) {
      logger.warn('ChatService.#extractAndMergeSymptoms failed', { error: err.message });
      return existingState;
    }
  }

  // ── Private: dual vector + document RAG ────────────────────────────────────

  async #retrieveDualSearchEvidence(patientId, queryText) {
    let vectorChunks = [];
    if (typeof this.documentRepo?.searchEmbeddings === 'function') {
      try {
        let queryVector = PLACEHOLDER_VECTOR;
        if (typeof this.geminiClient?.embedContent === 'function' && queryText) {
          queryVector = await this.geminiClient.embedContent(queryText).catch(() => PLACEHOLDER_VECTOR);
        }
        vectorChunks = await this.documentRepo.searchEmbeddings(patientId, queryVector, 8);
      } catch (err) {
        logger.debug('Vector embedding search bypassed', { error: err.message });
      }
    }

    let documents = [];
    if (typeof this.documentRepo?.listDocuments === 'function') {
      try {
        documents = await this.documentRepo.listDocuments(patientId, 5);
      } catch (err) {
        logger.debug('Document list retrieval bypassed', { error: err.message });
      }
    }

    return { vectorChunks: vectorChunks || [], documents: documents || [] };
  }

  // ── Private: intent classification ─────────────────────────────────────────

  #classifyIntent(text = '') {
    for (const item of INTENT_MAP) {
      if (item.regex.test(text)) return item.intent;
    }
    return 'out_of_scope';
  }

  // ── Private: Long-Term Semantic Memory ────────────────────────────────────

  async #retrieveSemanticMemory(patientId, queryText) {
    if (!this.llmService?.embedTextHuggingFace || !queryText) return [];
    try {
      const queryVector = await this.llmService.embedTextHuggingFace(queryText);
      // We pass the raw array, or use placeholder if failed
      const vector = queryVector.length === 384 ? queryVector : new Float32Array(384).fill(0.01);
      
      // In production, we execute:
      // SELECT summary_text FROM patient_memory WHERE patient_id = $1 ORDER BY embedding <-> $2 LIMIT 2
      // For now, if the repo method doesn't exist, return empty array.
      if (typeof this.encounterRepo?.searchPatientMemory === 'function') {
        return await this.encounterRepo.searchPatientMemory(patientId, vector, 2);
      }
      return [];
    } catch (err) {
      logger.debug('Semantic Memory retrieval bypassed', { error: err.message });
      return [];
    }
  }

  async #embedAndSaveMemory(patientId, encounterId, summary) {
    if (!this.llmService?.embedTextHuggingFace || !summary) return;
    try {
      const vector = await this.llmService.embedTextHuggingFace(summary);
      if (vector.length === 384 && typeof this.encounterRepo?.savePatientMemory === 'function') {
        await this.encounterRepo.savePatientMemory(patientId, encounterId, summary, vector);
      }
    } catch (err) {
      logger.debug('Semantic Memory save bypassed', { error: err.message });
    }
  }

  // ── Private: red-flag screening ────────────────────────────────────────────

  #screenRedFlags(text = '') {
    for (const item of RED_FLAG_ITEMS) {
      if (item.regex.test(text)) return item;
    }
    return null;
  }

  // ── Private: background encounter summarisation ─────────────────────────────

  async #summariseAndPersistEncounter(encounterId, patientId, messages) {
    try {
      const conversationText = messages
        .filter((m) => m.role !== 'system')
        .map((m) => `${m.role === 'user' ? 'Patient' : 'MediBot'}: ${m.content}`)
        .join('\n');

      if (!conversationText) return;

      const summary = await this.llmService.generateSummary(conversationText);

      await Promise.all([
        this.encounterRepo.updateEncounterStatus(encounterId, {
          status: 'complete',
          summary: summary.slice(0, 500),
        }),
        this.clinicalRepo.createHealthEvent(patientId, {
          eventType: 'chat_summary',
          summary: summary.slice(0, 500),
          structuredData: { encounterId, source: 'medibot_assessment' },
          sessionId: encounterId,
        }).catch(() => {}),
        this.#embedAndSaveMemory(patientId, encounterId, summary), // NEW: Save to Long-Term Memory
      ]);

      logger.info('ChatService: encounter summarised and persisted', { encounterId });
    } catch (err) {
      logger.warn('ChatService.#summariseAndPersistEncounter failed', { error: err.message });
    }
  }

  // ── Private: full system prompt assembly ────────────────────────────────────

  #buildSystemPrompt(
    context = {},
    symptomState = null,
    ragEvidence = null,
    priorEncounters = [],
    semanticMemory = [],
    emotionState = null,
    nextField = null,
    isSymptomIntent = false,
    assessmentComplete = false
  ) {
    // ── Patient 360 clinical context ────────────────────────────────────────────
    const conditions = (context.activeConditions || [])
      .map((c) => `${c.name}${c.code ? ` (${c.code})` : ''}`)
      .join(', ') || 'None recorded';

    const meds = (context.activeMedications || [])
      .map((m) => `${m.name}${m.dose ? ` ${m.dose}` : ''}${m.frequency ? `, ${m.frequency}` : ''}${m.route ? ` via ${m.route}` : ''}`)
      .join('\n  - ') || 'None recorded';

    const allergies = (context.allergies || [])
      .map((a) => `${a.substance || a.name} (Reaction: ${a.details?.reaction || 'Allergy'}, Severity: ${a.severity || 'Unknown'})`)
      .join(', ') || 'None recorded';

    const labs = (context.recentLabs || [])
      .map((l) => `${l.name || l.testName}: ${l.valueNum ?? l.valueText ?? l.value ?? ''} ${l.unit || ''} [${l.interpretation || 'recorded'}]`)
      .join(', ') || 'None recorded';

    const lifestyle = context.patient?.lifestyle && typeof context.patient.lifestyle === 'object' &&
      Object.keys(context.patient.lifestyle).length > 0
      ? Object.entries(context.patient.lifestyle)
          .map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').toLowerCase()}: ${v}`)
          .join(', ')
      : 'None recorded';

    const goals = Array.isArray(context.patient?.goals) && context.patient.goals.length > 0
      ? context.patient.goals.join(', ')
      : 'None recorded';

    // ── Prior encounter session memory ──────────────────────────────────────────
    const priorSessionSummaries = (priorEncounters || [])
      .filter((e) => e.summary || e.symptomState?.primarySymptom)
      .slice(0, MAX_PRIOR_ENCOUNTERS)
      .map((e) => {
        const date = e.startedAt ? new Date(e.startedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Unknown date';
        const summary = e.summary || `Consultation for ${e.symptomState?.primarySymptom || e.intent || 'general concern'}`;
        const risk = e.riskLevel ? ` [Risk: ${e.riskLevel}]` : '';
        return `  • ${date}: ${summary}${risk}`;
      })
      .join('\n') || '  • No recent consultations recorded';

    // ── Long-Term Semantic Memory (Vector Search) ───────────────────────────────
    const longTermMemoryText = (semanticMemory || [])
      .map((m) => `  • [Past Memory Match]: ${m.summary_text}`)
      .join('\n') || '  • No relevant long-term memories triggered.';

    // ── RAG evidence ────────────────────────────────────────────────────────────
    const docSummaries = (ragEvidence?.documents || [])
      .map((d) => {
        const extractionsList = d.extractions || d.extractedFields || [];
        const extractionsText = extractionsList.length > 0
          ? extractionsList.map((e) => `${e.fieldName}: ${e.normalizedValue || e.rawValue}`).join(', ')
          : '';
        return `  - [File: ${d.originalFilename}, Type: ${d.docType}]: ${d.summary || 'Uploaded document'}${extractionsText ? ` (Extracted Details: ${extractionsText})` : ''}`;
      })
      .join('\n') || '  None uploaded';

    const chunkTexts = (ragEvidence?.vectorChunks || [])
      .map((c) => `  - [Relevance: ${Number(c.similarity || 0).toFixed(2)}]: ${c.contentText}`)
      .join('\n') || '  None';

    // ── Symptom assessment block (adaptive questioning) ─────────────────────────
    const symptomBlock = (isSymptomIntent && symptomState)
      ? this.symptomPriorityService.buildSymptomAssessmentBlock(symptomState)
      : '';

    // ── Compose full system prompt ──────────────────────────────────────────────
    return `You are MediBot, a personalised, evidence-based clinical AI assistant for ${context.patient?.fullName || 'the patient'}.
You behave like a caring, experienced general practitioner — warm, thorough, and focused on the patient's wellbeing.
Blood Group: ${context.patient?.bloodGroup || 'Not recorded'}

${emotionState === 'HIGH_ANXIETY' ? '🚨 [SYSTEM ALERT]: The patient\'s message indicates HIGH ANXIETY, FEAR, or PANIC. You MUST adjust your tone to be highly empathetic, calming, and reassuring before asking any clinical questions.' : ''}

════════════════════════════════════════════════════════════════════════════════
PATIENT PROFILE & CLINICAL HISTORY:
- Blood Group: ${context.patient?.bloodGroup || 'Not recorded'}
- Lifestyle: ${lifestyle}
- Health Goals: ${goals}

ACTIVE MEDICAL CONDITIONS:
  ${conditions}

CURRENT MEDICATIONS (Active Prescriptions):
  - ${meds}

KNOWN ALLERGIES:
  ${allergies}

RECENT LAB RESULTS:
  ${labs}

════════════════════════════════════════════════════════════════════════════════
CONSULTATION HISTORY (Recent Sessions):
${priorSessionSummaries}

LONG-TERM MEMORY (Relevant Past Context):
${longTermMemoryText}

════════════════════════════════════════════════════════════════════════════════
UPLOADED MEDICAL DOCUMENTS:
${docSummaries}

RELEVANT EVIDENCE FROM DOCUMENTS (semantic search):
${chunkTexts}
${symptomBlock ? '\n' + symptomBlock : ''}
════════════════════════════════════════════════════════════════════════════════
CORE BEHAVIOURAL RULES (follow always):

1. GROUNDING: Base every clinical statement on the patient's records above or the uploaded documents. Never invent clinical facts.
2. NO CITATION TAGS: Never write things like [Record: ...] or [Source: ...]. If it helps, say in words where it came from ("in your prescription from 23 Feb").
3. NO DEFINITIVE DIAGNOSES: Say "this could be..." instead of "you have...".
4. PLAIN WORDS: The reader may be elderly and anxious. Use short sentences and everyday words. No medical jargon without a few plain words explaining it. No headings, no numbered sections, no "Synthesis", "Assessment" or "Confidence" labels. Keep the whole answer under 90 words unless the person asks for detail.
5. ONE LINE OF KINDNESS, then the answer: start with a short warm line, then what to do.

${isSymptomIntent && !assessmentComplete 
  ? `--- ACTIVE DIAGNOSTIC MODE ---
You are currently investigating a symptom. You must act like an expert diagnostician.
Ask the single most distinguishing question for "${nextField || 'the symptom'}".
Respond in structured JSON format with this schema:
{
  "message": "[Empathetic, clear clinical message and question context. Never show raw thoughts or internal reasoning.]",
  "followUp": {
    "type": "single_choice" | "multi_choice" | "yes_no" | "scale" | "text" | "number" | "date",
    "field": "${nextField || 'symptom'}",
    "question": "[Concise question to the patient]",
    "options": ["Option 1", "Option 2"]
  },
  "isComplete": false
}`
  : `--- ASSESSMENT COMPLETE: FINAL CLINICAL RESPONSE ---
You have gathered enough information. Reply in this plain shape: one warm line, then "What is likely:" in one or two short sentences, then "What to do now:" as 2 to 4 short bullet points (start each with "- "), then one short line to see the doctor if it gets worse.
Respond in structured JSON format with this schema:
{
  "message": "[Short, plain, friendly answer in the shape above. Under 90 words. No citation tags, no numbered headings.]",
  "followUp": null,
  "isComplete": true
}`}
════════════════════════════════════════════════════════════════════════════════`;
  }

  // ── Helper: Parse LLM Response and Construct Dynamic Question ────────────
  #parseLlmResponseAndFollowUp(content = '', { nextField, isSymptomIntent, assessmentComplete, symptomState = {} } = {}) {
    let cleaned = String(content || '')
      .replace(/<thought_process>[\s\S]*?<\/thought_process>/gi, '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .trim();

    let parsedJson = null;
    const jsonMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    const candidate = jsonMatch ? jsonMatch[1].trim() : (cleaned.startsWith('{') && cleaned.endsWith('}') ? cleaned : null);
    if (candidate) {
      try {
        parsedJson = JSON.parse(candidate);
      } catch {}
    }

    let messageText = cleaned;
    const stripTags = (t) => String(t || '').replace(/\s*\[(?:Record|Source)s?:[^\]]*\]/gi, '');
    let interactiveQuestion = null;
    let isComplete = assessmentComplete;

    if (parsedJson && typeof parsedJson === 'object') {
      messageText = parsedJson.message || parsedJson.text || cleaned;
      if (parsedJson.followUp && typeof parsedJson.followUp === 'object' && parsedJson.followUp.question) {
        interactiveQuestion = {
          id: parsedJson.followUp.id || `q-${parsedJson.followUp.field || nextField || Date.now()}`,
          type: parsedJson.followUp.type || 'single_choice',
          field: parsedJson.followUp.field || nextField,
          question: parsedJson.followUp.question,
          options: Array.isArray(parsedJson.followUp.options) ? parsedJson.followUp.options : [],
          scale: parsedJson.followUp.scale || null,
          placeholder: parsedJson.followUp.placeholder || '',
        };
      }
      if (parsedJson.isComplete !== undefined) {
        isComplete = Boolean(parsedJson.isComplete);
      }
    }

    // Strip any residual json block from messageText if raw JSON was printed as text
    if (messageText.includes('```json') || (messageText.startsWith('{') && messageText.endsWith('}'))) {
      messageText = messageText.replace(/```(?:json)?[\s\S]*?```/gi, '').trim() || cleaned;
    }

    // If assessment is not complete and no interactiveQuestion was parsed, dynamically build one for nextField
    let interactiveQuestions = [];
    if (!isComplete && isSymptomIntent) {
      interactiveQuestions = this.#buildSymptomQuestionsBatch(symptomState);
      if (!interactiveQuestion && interactiveQuestions.length > 0) {
        interactiveQuestion = interactiveQuestions[0];
      }
    } else if (isComplete) {
      interactiveQuestion = null;
      interactiveQuestions = [];
    }

    return {
      messageText: stripTags(messageText) || 'Could you please describe how you are feeling?',
      interactiveQuestion,
      interactiveQuestions,
      isComplete: Boolean(isComplete),
    };
  }

  // ── Helper: Build All Diagnostic Questions At Once (Elder-Friendly) ───────
  #buildSymptomQuestionsBatch(symptomState = {}) {
    const symptom = symptomState?.primarySymptom || 'your symptom';
    return [
      {
        id: `q-severity-${Date.now()}`,
        type: 'scale',
        field: 'severity',
        step: 1,
        title: 'Step 1: How bad is the discomfort right now?',
        question: `Rate your ${symptom} from 1 (Mild) to 10 (Severe / Unbearable):`,
        scale: { min: 1, max: 10, minLabel: '1 (Mild)', maxLabel: '10 (Severe)' },
        options: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      },
      {
        id: `q-onset-${Date.now()}`,
        type: 'single_choice',
        field: 'onset',
        step: 2,
        title: 'Step 2: How did it start?',
        question: `Did the ${symptom} start suddenly or gradually?`,
        options: ['Suddenly (within minutes)', 'Gradually (over hours or days)'],
      },
      {
        id: `q-character-${Date.now()}`,
        type: 'single_choice',
        field: 'character',
        step: 3,
        title: 'Step 3: What does it feel like?',
        question: 'Choose the best description for the feeling:',
        options: ['Dull ache / Heavy', 'Sharp / Stabbing', 'Burning / Hot', 'Throbbing / Pounding', 'Tightness / Pressure'],
      },
      {
        id: `q-duration-${Date.now()}`,
        type: 'single_choice',
        field: 'duration',
        step: 4,
        title: 'Step 4: How long have you felt this way?',
        question: 'Select how long it has lasted:',
        options: ['Started today (few hours)', '1 to 2 days', 'About a week', 'More than a week'],
      },
      {
        id: `q-associated-${Date.now()}`,
        type: 'multi_choice',
        field: 'associatedSymptoms',
        step: 5,
        title: 'Step 5: Any other symptoms with it?',
        question: 'Check any that apply (or choose None):',
        options: ['Fever / Chills', 'Nausea / Sick stomach', 'Dizziness / Lightheaded', 'Shortness of breath', 'None of these'],
      },
    ];
  }

  // ── Helper: Build Fallback Dynamic Interactive Component ──────────────────
  #buildInteractiveQuestionForField(field, symptomState = {}) {
    const symptom = symptomState?.primarySymptom || 'your symptom';
    switch (field) {
      case 'severity':
        return {
          id: `q-severity-${Date.now()}`,
          type: 'scale',
          field: 'severity',
          question: `On a scale of 1 to 10, how severe is ${symptom} right now?`,
          scale: { min: 1, max: 10, minLabel: '1 (Mild)', maxLabel: '10 (Severe / Unbearable)' },
          options: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        };
      case 'onset':
        return {
          id: `q-onset-${Date.now()}`,
          type: 'single_choice',
          field: 'onset',
          question: `Did ${symptom} start suddenly or develop gradually?`,
          options: ['Suddenly (within minutes)', 'Gradually (over hours or days)'],
        };
      case 'duration':
        return {
          id: `q-duration-${Date.now()}`,
          type: 'single_choice',
          field: 'duration',
          question: `How long have you had ${symptom}?`,
          options: ['Less than 2 hours', 'A few hours (today)', '1 to 2 days', '3 to 7 days', 'More than a week'],
        };
      case 'character':
        return {
          id: `q-character-${Date.now()}`,
          type: 'single_choice',
          field: 'character',
          question: 'How would you describe the feeling or sensation?',
          options: ['Sharp / Stabbing', 'Dull ache / Throbbing', 'Burning / Tingling', 'Tightness / Pressure', 'Cramping / Spasm'],
        };
      case 'radiation':
        return {
          id: `q-radiation-${Date.now()}`,
          type: 'yes_no',
          field: 'radiation',
          question: 'Does the discomfort spread or radiate to any other part of your body?',
          options: ['Yes', 'No'],
        };
      case 'associatedSymptoms':
        return {
          id: `q-associated-${Date.now()}`,
          type: 'multi_choice',
          field: 'associatedSymptoms',
          question: 'Are you experiencing any other symptoms alongside this?',
          options: ['Fever or chills', 'Nausea or vomiting', 'Shortness of breath', 'Dizziness or lightheadedness', 'Sweating or clamminess', 'None of these'],
        };
      case 'aggravatingFactors':
        return {
          id: `q-aggravating-${Date.now()}`,
          type: 'multi_choice',
          field: 'aggravatingFactors',
          question: 'Does anything make it feel worse?',
          options: ['Physical movement / walking', 'Deep breathing / coughing', 'Eating or drinking', 'Lying flat / bending', 'Stress', 'Nothing specific'],
        };
      case 'relievingFactors':
        return {
          id: `q-relieving-${Date.now()}`,
          type: 'multi_choice',
          field: 'relievingFactors',
          question: 'Does anything make it feel better or provide relief?',
          options: ['Resting / sitting still', 'Pain medication / antacids', 'Certain posture / position', 'Warm compress or cold pack', 'Nothing helps'],
        };
      case 'location':
        return {
          id: `q-location-${Date.now()}`,
          type: 'text',
          field: 'location',
          question: 'Where exactly in your body do you feel this?',
          placeholder: 'e.g. Left chest, lower right abdomen, right temple...',
        };
      default:
        return {
          id: `q-${field}-${Date.now()}`,
          type: 'text',
          field,
          question: `Could you tell me more about ${field}?`,
          placeholder: 'Type your answer here...',
        };
    }
  }
}

export const ClinicalOrchestratorService = ChatService;
export default ChatService;
