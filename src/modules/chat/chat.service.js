import { logger } from '../../logger.js';
import { isUuid } from '../../validation/input.js';
import { ClinicalTriageMapper } from '../clinical/clinical-triage.mapper.js';
import { globalGeminiClient } from '../../integrations/ai/gemini.client.js';
import { SymptomPriorityService } from './symptom-priority.service.js';
import { ResponseSafetyValidator } from './response-safety.service.js';
import { IndianDrugRetriever } from '../../medibot/rag/indian-drug-retriever.js';
import { MedicineSafetyValidator } from '../../medibot/services/medicine-safety-validator.js';
import { ClinicalDomainEngine, CLINICAL_DOMAINS } from '../../medibot/clinical/clinical-domain-engine.js';
import { generateTailoredHomeRemedies, generateTailoredAyurvedicCare } from '../../medibot/clinical/home-remedies.js';
import {
  buildClarificationPayload,
  detectLanguage,
  detectMultilingualSymptom,
  detectMultilingualRedFlag,
  extractCleanReplyPayload,
  isUnclearSpeechInput,
  localizeFallbackQuestion,
  localizedEmergencyText,
  toSpokenReply,
} from './language.js';
import { evaluatePrescription } from '../../domain/medication.js';
import { localDate } from '../../util/time.js';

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
  { intent: 'symptom_report', regex: /\b(?:pain|fever|cough|symptom|ache|sore|dizzy|nausea|hurt|feel\s+(?:sick|bad|ill|unwell)|breathless|swelling|rash|bleed|vomit|diarrhoea|diarrhea|fatigue|tired|weak|headache)\b/i },
  { intent: 'medication_question', regex: /\b(?:medicine|drug|pill|prescription|dose|dosage|medication|tablet|capsule|take|refill|pharmacy|side effect|interaction|course|expired|remaining)\b/i },
  { intent: 'nutrition_question', regex: /\b(?:food|meal|eat|ate|breakfast|lunch|dinner|snack|diet|nutrition|calorie|protein|carb|fat|fibre|fiber|water|hydration|sugar)\b/i },
  { intent: 'exercise_question', regex: /\b(?:exercise|workout|walk|walking|run|running|yoga|gym|fitness|stretch|steps|active|cycling)\b/i },
  { intent: 'factual_record_query', regex: /\b(?:record|history|diagnosis|condition|allergy|allergies|blood\s+group|profile)\b/i },
  { intent: 'health_trend_question', regex: /\b(?:trend|heart\s+rate|hrv|sleep|spo2|oxygen|activity|tracker|wearable)\b/i },
  { intent: 'document_question', regex: /\b(?:document|file|report|test|lab|result|scan|x-ray|mri|upload|pdf)\b/i },
  { intent: 'general_health_question', regex: /\b(?:healthy|wellness|sleep|stress|routine)\b/i },
];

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
    pool = null,
    indianDrugRetriever = null,
    medicineSafetyValidator = null,
    nutritionService = null,
    medicationRepo = null,
  }) {
    this.encounterRepo = encounterRepo;
    this.clinicalRepo = clinicalRepo;
    this.documentRepo = documentRepo;
    this.clinicalRulesService = clinicalRulesService;
    this.llmService = llmService;
    this.geminiClient = geminiClient;
    this.pool = pool || null;
    this.nutritionService = nutritionService;
    this.medicationRepo = medicationRepo;

    // Use injected or create defaults
    this.symptomPriorityService = symptomPriorityService || new SymptomPriorityService();
    this.responseSafetyValidator = responseSafetyValidator || new ResponseSafetyValidator();
    this.indianDrugRetriever = indianDrugRetriever || new IndianDrugRetriever({ pool: this.pool });
    this.medicineSafetyValidator = medicineSafetyValidator || new MedicineSafetyValidator({ pool: this.pool });
  }

  /**
   * A file shared in the chat (photo, PDF, text, spreadsheet text, audio...): the assistant reads it together with the
   * person's question and their own chart, and both messages are kept in the conversation.
   * Types the reader cannot open (for example Word files) get an honest answer instead of a guess.
   */
  async handleAttachment({ patientId, encounterId = null, message = '', file }) {
    let encounter = isUuid(encounterId, { strictVersion: true })
      ? await this.encounterRepo.findEncounterById(encounterId).catch(() => null)
      : null;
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
      reply = 'Automatic file reading is unavailable right now. Please paste the key values or type your question here and I will help.';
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
    language = null,
    voiceMode = false,
    onProgress = null,
  }) {
    const startTime = Date.now();

    // ── Step 1: Resume or create encounter ─────────────────────────────────────
    let encounter = isUuid(encounterId, { strictVersion: true })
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

    const detectedLang = detectLanguage(message, language || encounter?.symptomState?.languageCode || null);

    // ── Step 2: Persist user message ───────────────────────────────────────────
    await this.encounterRepo.appendMessage(encounterId, patientId, {
      role: 'user',
      content: message,
    });

    // ── Step 2b: Handle unclear or noisy speech/text without guessing ──────────
    if (isUnclearSpeechInput(message)) {
      const clarify = buildClarificationPayload(detectedLang.code);
      const assistantMsg = await this.encounterRepo.appendMessage(encounterId, patientId, {
        role: 'assistant',
        content: clarify.message,
        latencyMs: Date.now() - startTime,
        meta: {
          clarificationNeeded: true,
          languageCode: detectedLang.code,
          languageTag: detectedLang.tag,
          spokenReply: clarify.spokenReply,
          interactiveQuestion: clarify.followUp,
          interactiveQuestions: [clarify.followUp],
          isComplete: false,
        },
      });
      return ClinicalTriageMapper.toChatResponseDto({
        encounterId,
        role: 'assistant',
        content: clarify.message,
        spokenReply: clarify.spokenReply,
        languageCode: detectedLang.code,
        languageTag: detectedLang.tag,
        languageName: detectedLang.name,
        riskLevel: 'low',
        status: 'in_progress',
        messageId: assistantMsg.id,
        latencyMs: Date.now() - startTime,
        interactiveQuestion: clarify.followUp,
        interactiveQuestions: [clarify.followUp],
        assessmentComplete: false,
        isComplete: false,
      });
    }

    // ── Step 3: Emergency red-flag screen (runs BEFORE anything else) ──────────
    const redFlagMatch = this.#screenRedFlags(message);
    if (redFlagMatch) {
      const alertResponse = detectedLang.code === 'en'
        ? `🚨 **EMERGENCY WARNING**: ${redFlagMatch.message} Please seek immediate emergency medical care (call 112 / 911 / 999) or go to the nearest emergency department right now.`
        : localizedEmergencyText(redFlagMatch.trigger, redFlagMatch.message, detectedLang.code);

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
          meta: { emergency: true, trigger: redFlagMatch.trigger, languageCode: detectedLang.code },
          latencyMs: Date.now() - startTime,
        }),
      ]);

      return ClinicalTriageMapper.toChatResponseDto({
        encounterId,
        role: 'assistant',
        content: alertResponse,
        spokenReply: toSpokenReply(alertResponse),
        languageCode: detectedLang.code,
        languageTag: detectedLang.tag,
        languageName: detectedLang.name,
        riskLevel: 'high',
        status: 'high_risk',
        messageId: assistantMsg.id,
        latencyMs: Date.now() - startTime,
        emergencyFlag: true,
        trigger: redFlagMatch.trigger,
      });
    }

    // ── Step 4: Parallel data fetch — verified profile, vitals, meds, prior chats, RAG ──
    onProgress?.('Checking your FitSure records and context...');
    
    const [patientContext, refreshedEncounter, ragEvidence, priorEncounters, semanticMemory, emotionState, liveLifestyle] = await Promise.all([
      this.clinicalRepo.getPatientContext(patientId),
      this.encounterRepo.findEncounterById(encounterId),
      this.#retrieveDualSearchEvidence(patientId, message),
      this.encounterRepo.listEncountersByPatient(patientId, MAX_PRIOR_ENCOUNTERS + 1).catch(() => []),
      this.#retrieveSemanticMemory(patientId, message),
      this.llmService.detectEmotion ? this.llmService.detectEmotion(message) : null, // NEW: Emotion Routing
      this.#fetchLiveLifestyleContext(patientId),
    ]);

    // ── Step 5: Structured symptom extraction & Adaptive Clinical Loop ─────────
    onProgress?.('Understanding your symptoms and question...');

    const currentSymptomState = refreshedEncounter?.symptomState || {};
    const isSymptomIntent = this.#classifyIntent(message) === 'symptom_report' ||
      this.symptomPriorityService.isSymptomReport(message) ||
      Boolean(detectMultilingualSymptom(message)) ||
      !!currentSymptomState?.primarySymptom;

    let updatedSymptomState = { ...currentSymptomState, languageCode: detectedLang.code };

    if (answers && typeof answers === 'object') {
      for (const [k, v] of Object.entries(answers)) {
        if (v !== null && v !== undefined && v !== '') {
          updatedSymptomState[k] = v;
        }
      }
    }

    if (field && answerValue !== null && answerValue !== undefined) {
      updatedSymptomState[field] = answerValue;
    }

    if (isSymptomIntent) {
      // Reset completed symptom assessment state if user starts a brand new symptom report in the same chat
      const isNewComplaintAfterComplete = Boolean(currentSymptomState?.assessmentComplete) &&
        Boolean(this.symptomPriorityService.isSymptomReport(message) || detectMultilingualSymptom(message)) &&
        !(/\b(approved.*medic\w*|recommend.*medic\w*|jan aushadhi|cdsco|home remed\w*|physician.*dossier|doctor.*dossier)\b/i.test(message));
      if (isNewComplaintAfterComplete) {
        updatedSymptomState = { languageCode: detectedLang.code };
      }

      // Advance inquiry turn count
      const prevTurnCount = Number(updatedSymptomState?.turnCount || 0);
      const turnCount = prevTurnCount + 1;
      updatedSymptomState.turnCount = turnCount;

      // 1. Primary symptom detection if absent
      if (!updatedSymptomState.primarySymptom) {
        const norm = this.symptomPriorityService.normaliseSymptom(message);
        if (norm && norm !== 'default') {
          updatedSymptomState.primarySymptom = norm;
        } else {
          const multiSym = detectMultilingualSymptom(message);
          if (multiSym) updatedSymptomState.primarySymptom = multiSym;
          else if (/stomach|abdomen|belly|acidity|gas|diarrh|loose motion|vomit/i.test(message)) updatedSymptomState.primarySymptom = 'stomach pain';
          else if (/headache|head pain|migraine/i.test(message)) updatedSymptomState.primarySymptom = 'headache';
          else if (/fever|chills|temperature/i.test(message)) updatedSymptomState.primarySymptom = 'fever';
          else if (/cough|cold|phlegm|wheez|sore throat|throat/i.test(message)) updatedSymptomState.primarySymptom = 'cough';
          else if (/rash|itch|hives|eczema|skin/i.test(message)) updatedSymptomState.primarySymptom = 'skin rash';
          else if (/back pain|joint|knee|neck pain|shoulder/i.test(message)) updatedSymptomState.primarySymptom = 'back pain';
          else if (/urine|urinary|burning.*pee|dysuria/i.test(message)) updatedSymptomState.primarySymptom = 'urinary discomfort';
          else if (/earache|ear pain|sinus|blocked nose/i.test(message)) updatedSymptomState.primarySymptom = 'ear or sinus discomfort';
          else if (/eye|blurred|red eye/i.test(message)) updatedSymptomState.primarySymptom = 'eye discomfort';
          else if (/dizz|vertigo|spinning/i.test(message)) updatedSymptomState.primarySymptom = 'dizziness';
          else if (/chest/i.test(message)) updatedSymptomState.primarySymptom = 'chest discomfort';
          else updatedSymptomState.primarySymptom = 'general symptoms';
        }
      }

      // 2. Clinical Domain Detection
      if (!updatedSymptomState.domain) {
        updatedSymptomState.domain = ClinicalDomainEngine.detectDomain(
          `${updatedSymptomState.primarySymptom} ${message} ${updatedSymptomState.associatedSymptoms?.join(' ') || ''}`
        );
      }

      // 3. Slot user answer into pending field from prior turn
      const prevField = currentSymptomState.pendingField || currentSymptomState.nextQuestionEnvelope?.field;
      if (!updatedSymptomState.answeredQuestionKeys) {
        updatedSymptomState.answeredQuestionKeys = [];
      }
      if (prevField) {
        if (!updatedSymptomState.answeredQuestionKeys.includes(prevField)) {
          updatedSymptomState.answeredQuestionKeys.push(prevField);
        }
        updatedSymptomState[prevField] = answerValue || message.trim();
      }

      // 4. Extract domain branching flags
      const lowerMsg = message.toLowerCase();
      if (/diarrh|loose motion|watery stool/i.test(lowerMsg)) {
        updatedSymptomState.hasDiarrhea = true;
        updatedSymptomState.giBranchChosen = 'diarrhea';
        if (!updatedSymptomState.associatedSymptoms) updatedSymptomState.associatedSymptoms = [];
        if (!updatedSymptomState.associatedSymptoms.includes('diarrhea')) updatedSymptomState.associatedSymptoms.push('diarrhea');
      }
      if (/acid|reflux|gerd|sour burp|burning/i.test(lowerMsg)) {
        updatedSymptomState.hasAcidity = true;
        updatedSymptomState.giBranchChosen = 'acidity';
        if (!updatedSymptomState.associatedSymptoms) updatedSymptomState.associatedSymptoms = [];
        if (!updatedSymptomState.associatedSymptoms.includes('acidity / burning')) updatedSymptomState.associatedSymptoms.push('acidity / burning');
      }
      if (/vomit|throwing up|emesis/i.test(lowerMsg)) {
        updatedSymptomState.hasVomiting = true;
        updatedSymptomState.giBranchChosen = 'vomiting';
        if (!updatedSymptomState.associatedSymptoms) updatedSymptomState.associatedSymptoms = [];
        if (!updatedSymptomState.associatedSymptoms.includes('vomiting')) updatedSymptomState.associatedSymptoms.push('vomiting');
      }

      // Severity / duration extraction fallback
      const SEVERITY_REGEX = /\b([0-9]|10)\s*(?:\/10|out of 10)\b|\bseverity (?:is )?([0-9]|10)\b/i;
      const DURATION_REGEX = /\b(\d+)\s*(days?|weeks?|months?|hours?|minutes?)\b/i;
      if (!updatedSymptomState.severity) {
        const sevMatch = SEVERITY_REGEX.exec(message);
        if (sevMatch) updatedSymptomState.severity = parseInt(sevMatch[1] || sevMatch[2], 10);
        else if (/\bmild\b/i.test(message)) updatedSymptomState.severity = 3;
        else if (/\bmoderate\b/i.test(message)) updatedSymptomState.severity = 5;
        else if (/\bsevere\b/i.test(message)) updatedSymptomState.severity = 8;
        else if (/\bworst\b/i.test(message)) updatedSymptomState.severity = 10;
      }
      if (!updatedSymptomState.duration) {
        const durMatch = DURATION_REGEX.exec(message);
        if (durMatch) updatedSymptomState.duration = `${durMatch[1]} ${durMatch[2]}`;
        else if (/\b(since morning|since this morning)\b/i.test(message)) updatedSymptomState.duration = 'since morning';
        else if (/\b(few hours|a few hours|couple hours)\b/i.test(message)) updatedSymptomState.duration = 'a few hours';
        else if (/\b(all day|today)\b/i.test(message)) updatedSymptomState.duration = '1 day';
      }

      // Calculate completeness score
      updatedSymptomState.completenessScore = this.symptomPriorityService.calculateCompletenessScore(updatedSymptomState);

      // Only jump straight to final summary when explicit guidance option is chosen OR sufficient context (>= 3 turns) gathered
      const explicitSummaryChoice = /\b(approved.*medic\w*|recommend.*medic\w*|jan aushadhi|cdsco|home remed\w*|physician.*dossier|doctor.*dossier)\b/i.test(message);
      const isMedicationOrGuidanceChoice = explicitSummaryChoice ||
        (turnCount >= 3 && (/\b(what.*take|can i take|tablet|syrup|medicine|capsule)\b/i.test(message) || intent === 'medication_question'));

      // 5. Get Next Question Envelope from Clinical Domain Engine
      const nextEnvelope = this.symptomPriorityService.getNextQuestionEnvelope(updatedSymptomState, message, patientContext);

      // Completion evaluation:
      // Minimum 7-8 inquiry turns before finalizing consultation, OR explicit guidance choice, OR final question reached
      const isAssessmentComplete = Boolean(
        isMedicationOrGuidanceChoice ||
        (turnCount >= 8) ||
        nextEnvelope?.is_final_question ||
        this.symptomPriorityService.isAssessmentComplete(updatedSymptomState)
      );

      // Assess risk
      let riskAssessment = null;
      if (isAssessmentComplete && !currentSymptomState?.riskAssessed) {
        riskAssessment = this.symptomPriorityService.assessRisk(updatedSymptomState, patientContext);
        updatedSymptomState.riskAssessed = true;
        updatedSymptomState.riskLevel = riskAssessment.riskLevel;
        updatedSymptomState.triggeredRules = riskAssessment.triggeredRules;
      }

      // Escalate HIGH risk encounters immediately
      if (riskAssessment?.riskLevel === 'high') {
        let escalationResponse = `⚠️ **Based on your symptom assessment**, your reported symptoms — particularly ${updatedSymptomState.primarySymptom || 'the symptoms described'} — warrant **urgent medical attention**.\n\n${riskAssessment.summary}\n\n**Please take one of the following actions immediately:**\n- Call your local emergency number (112 / 911 / 999)\n- Go to the nearest Emergency Department\n- Call your doctor or an emergency after-hours service right now\n\nDo not wait. This is not a diagnosis, but your symptoms require professional clinical evaluation without delay.`;
        if (detectedLang.code !== 'en' && this.llmService?.generateCompletion) {
          try {
            const locRes = await this.llmService.generateCompletion({
              messages: [{ role: 'user', content: `Translate and summarize warmly into natural ${detectedLang.name} (${detectedLang.tag}), preserving urgent emergency instruction (112 / ER): ${escalationResponse}` }],
              systemPrompt: `You are FitSure MediBot. Reply ONLY in ${detectedLang.name}. No markdown.`,
            });
            if (locRes?.content && locRes.content.length > 12) escalationResponse = locRes.content.trim();
          } catch {}
        }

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
            meta: { escalation: true, riskLevel: 'high', triggeredRules: riskAssessment.triggeredRules, languageCode: detectedLang.code },
            latencyMs: Date.now() - startTime,
          }),
        ]);

        return ClinicalTriageMapper.toChatResponseDto({
          encounterId,
          role: 'assistant',
          content: escalationResponse,
          spokenReply: toSpokenReply(escalationResponse),
          languageCode: detectedLang.code,
          languageTag: detectedLang.tag,
          languageName: detectedLang.name,
          riskLevel: 'high',
          status: 'high_risk',
          messageId: assistantMsg.id,
          latencyMs: Date.now() - startTime,
          symptomState: updatedSymptomState,
          riskAssessment,
          assessmentComplete: true,
          isComplete: true,
        });
      }

      // ─────────────────────────────────────────────────────────────────────────
      // BRANCH A: ACTIVE ADAPTIVE QUESTIONING (Turn 1 to Turn 8)
      // ─────────────────────────────────────────────────────────────────────────
      if (!isAssessmentComplete && nextEnvelope) {
        let activeEnvelope = localizeFallbackQuestion(nextEnvelope, detectedLang.code);
        updatedSymptomState.pendingField = activeEnvelope.field;
        updatedSymptomState.nextQuestionEnvelope = activeEnvelope;

        await this.encounterRepo.upsertSymptomState(encounterId, patientId, updatedSymptomState).catch(() => {});

        // Build concise, bedside conversational response with memory + language matching
        let finalReply = detectedLang.code === 'en'
          ? `I understand, and thank you for sharing that with me. ${activeEnvelope.question}`
          : activeEnvelope.question;

        if (this.llmService?.generateCompletion) {
          try {
            const historyTurns = (refreshedEncounter?.messages || [])
              .filter((m) => m.role === 'user' || m.role === 'assistant')
              .slice(-10)
              .map((m) => ({
                role: m.role,
                content: m.role === 'assistant' ? extractCleanReplyPayload(m.content).message.slice(0, 400) : String(m.content || '').slice(0, 400),
              }));
            const medNames = [...new Set([
              ...(patientContext.activeMedications || []).map((m) => m.name),
              ...(liveLifestyle?.savedMeds || []).map((m) => `${m.name}${m.dose ? ` ${m.dose}` : ''}`),
            ].filter(Boolean))].slice(0, 8).join(', ');
            const condNames = (patientContext.activeConditions || []).map((c) => c.name).filter(Boolean).slice(0, 5).join(', ');
            const vitalsLine = (liveLifestyle?.recentVitals || []).slice(0, 5).map((v) => `${v.metric}: ${v.value}${v.unit ? ` ${v.unit}` : ''}`).join(', ');
            const sysPrompt = `You are FitSure MediBot, a warm, careful AI health assistant helping a patient in ${detectedLang.name} (${detectedLang.tag}).
LANGUAGE (MANDATORY): Reply ENTIRELY in natural, everyday ${detectedLang.name} (${detectedLang.tag}).
VERIFIED FITSURE RECORDS (only cite what actually appears below; never invent data):
- Patient: ${patientContext.patient?.fullName || 'Not specified'}
- Conditions: ${condNames || 'None recorded'}
- Active/Saved Medicines: ${medNames || 'None recorded'}
- Recent Vitals: ${vitalsLine || 'None recorded'}
- Meals Logged Today: ${liveLifestyle?.nutritionDay?.meals?.length ?? 0}
CONVERSATION STATE SO FAR: ${JSON.stringify({ primarySymptom: updatedSymptomState.primarySymptom, onset: updatedSymptomState.onset, duration: updatedSymptomState.duration, severity: updatedSymptomState.severity, character: updatedSymptomState.character, associatedSymptoms: updatedSymptomState.associatedSymptoms })}.
EXACT FOLLOW-UP TOPIC & OPTIONS TO USE (${activeEnvelope.field}):
- Question: "${nextEnvelope.question}"
- Options (${Array.isArray(nextEnvelope.options) ? nextEnvelope.options.length : 0}): ${JSON.stringify(nextEnvelope.options || [])}
RULES:
- Speak in plain, friendly, everyday words. Never claim a diagnosis or say a thorough clinical exam/assessment was completed.
- Acknowledge what the user shared warmly in 1 sentence (using conversation context), give brief safe general guidance only if helpful, and ask the follow-up question above in ${detectedLang.name}.
- ${detectedLang.code === 'en' ? 'Keep "question" and "options" aligned with the exact English question and selectable options provided above.' : `Translate both "question" AND every item in "options" cleanly 1-to-1 into natural ${detectedLang.name} without dropping any options.`}
- Respond ONLY with valid JSON (escape newlines inside strings as \\n):
{
  "message": "[Warm conversational reply + the follow-up question in ${detectedLang.name}]",
  "question": "[The follow-up question in ${detectedLang.name}]",
  "options": ["Same number of translated/exact selectable options in ${detectedLang.name}"]
}`;

            const llmRes = await this.llmService.generateCompletion({
              messages: historyTurns.length > 0 ? historyTurns : [{ role: 'user', content: message }],
              systemPrompt: sysPrompt,
            });
            const extracted = extractCleanReplyPayload(llmRes?.content || '');
            const cleanCandidate = extracted.message;
            const isGenericEnFallback = (cleanCandidate.includes('prescribing physician') || cleanCandidate.includes('MediBot, your clinical health assistant') || cleanCandidate.includes('scale from 1 to 10'))
              && detectedLang.code !== 'en';

            if (cleanCandidate && cleanCandidate.length > 8 && !/"message"\s*:/.test(cleanCandidate) && !isGenericEnFallback) {
              finalReply = cleanCandidate;
              if (detectedLang.code !== 'en') {
                const qObj = extracted.followUp || extracted.parsed;
                if (qObj?.question) {
                  activeEnvelope = {
                    ...activeEnvelope,
                    question: String(qObj.question).trim(),
                    title: String(qObj.question).trim(),
                    options: Array.isArray(qObj.options) && qObj.options.length >= Math.min(2, (nextEnvelope.options || []).length)
                      ? qObj.options.map(String)
                      : activeEnvelope.options,
                  };
                }
              }
            }
          } catch (e) {
            logger.debug('LLM completion for active questioning failed, using concise fallback', { error: e.message });
          }
        }

        const spokenReply = toSpokenReply(finalReply, { maxChars: 3000 });
        const assistantMsg = await this.encounterRepo.appendMessage(encounterId, patientId, {
          role: 'assistant',
          content: finalReply,
          latencyMs: Date.now() - startTime,
          meta: {
            turnCount,
            nextField: activeEnvelope.field,
            languageCode: detectedLang.code,
            languageTag: detectedLang.tag,
            spokenReply,
            interactiveQuestion: activeEnvelope,
            interactiveQuestions: [activeEnvelope],
            assessmentComplete: false,
            isComplete: false,
          },
        });

        return ClinicalTriageMapper.toChatResponseDto({
          encounterId,
          role: 'assistant',
          content: finalReply,
          spokenReply,
          languageCode: detectedLang.code,
          languageTag: detectedLang.tag,
          languageName: detectedLang.name,
          riskLevel: refreshedEncounter?.riskLevel || 'low',
          status: 'in_progress',
          messageId: assistantMsg.id,
          latencyMs: Date.now() - startTime,
          symptomState: updatedSymptomState,
          nextField: activeEnvelope.field,
          nextQuestionEnvelope: activeEnvelope,
          interactiveQuestion: activeEnvelope,
          interactiveQuestions: [activeEnvelope],
          assessmentComplete: false,
          isComplete: false,
        });
      }

      // ─────────────────────────────────────────────────────────────────────────
      // BRANCH B: ASSESSMENT COMPLETE / PERSONALIZED GUIDANCE SUMMARY
      // ─────────────────────────────────────────────────────────────────────────
      onProgress?.('Preparing safe, personalized health guidance...');

      updatedSymptomState.assessmentComplete = true;
      updatedSymptomState.pendingField = null;
      updatedSymptomState.nextQuestionEnvelope = null;
      await this.encounterRepo.upsertSymptomState(encounterId, patientId, updatedSymptomState).catch(() => {});

      const primarySymptom = updatedSymptomState.primarySymptom || 'your concern';
      const domain = updatedSymptomState.domain || ClinicalDomainEngine.detectDomain(primarySymptom);
      const symptomsList = [primarySymptom, ...(updatedSymptomState.associatedSymptoms || [])];
      const [candidateList] = await Promise.all([
        this.indianDrugRetriever.retrieveCandidates({ primarySymptom, symptoms: symptomsList, domain }).catch(() => []),
      ]);

      const safetyAssessment = this.medicineSafetyValidator.validateCandidatesWithDb
        ? await this.medicineSafetyValidator.validateCandidatesWithDb(candidateList, patientContext)
        : this.medicineSafetyValidator.validateCandidates(candidateList, patientContext);

      const homeRemedies = generateTailoredHomeRemedies(domain, primarySymptom, updatedSymptomState);
      const ayurvedicRemedies = generateTailoredAyurvedicCare(domain, primarySymptom, updatedSymptomState);

      const verifiedMeds = [...new Set([
        ...(patientContext.activeMedications || []).map((m) => `${m.name}${m.dose ? ` ${m.dose}` : ''}`),
        ...(liveLifestyle?.savedMeds || []).map((m) => `${m.name}${m.dose ? ` ${m.dose}` : ''}`),
      ].filter(Boolean))];
      const verifiedAllergies = (patientContext.allergies || []).map((a) => a.substance || a.name).filter(Boolean);
      const verifiedVitals = (liveLifestyle?.recentVitals || []).slice(0, 5).map((v) => `${v.metric}: ${v.value}${v.unit ? ` ${v.unit}` : ''}`);
      const verifiedLabs = (patientContext.recentLabs || []).slice(0, 5).map((l) => `${l.name || l.testName}: ${l.valueNum ?? l.valueText ?? l.value} ${l.unit || ''}`);
      const otcNames = (safetyAssessment?.approvedOTC || []).map((m) => m.generic_name).filter(Boolean).slice(0, 3);
      const remedyTips = (homeRemedies || []).map((r) => `${r.title} (${r.instructions})`).slice(0, 3);

      // Default clean concise fallback (no fabricated medical claims)
      let consultationText = [
        `Based on what you shared about **${primarySymptom}**, here is safe general guidance — remember, this is educational AI guidance and not a medical diagnosis or full clinical exam.`,
        remedyTips.length > 0 ? `\n**Helpful self-care:**\n${remedyTips.map((t) => `- ${t}`).join('\n')}` : '\n**Helpful self-care:**\n- Rest, stay hydrated, and monitor how you feel over the next 24–48 hours.',
        otcNames.length > 0 ? `\n**Safe general options to discuss:**\n- Ask your doctor or pharmacist whether options like ${otcNames.join(', ')} are appropriate for you (verified against your FitSure allergy list${verifiedAllergies.length ? `: ${verifiedAllergies.join(', ')}` : ' — none recorded'}).` : '',
        '\n**When to see a doctor:**\n- See a healthcare professional promptly if symptoms worsen, last longer than 2–3 days, or include severe pain, high fever, breathing trouble, or confusion.',
      ].filter(Boolean).join('\n');

      if (this.llmService?.generateCompletion) {
        try {
          const historyTurns = (refreshedEncounter?.messages || [])
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .slice(-12)
            .map((m) => ({
              role: m.role,
              content: m.role === 'assistant' ? extractCleanReplyPayload(m.content).message.slice(0, 400) : String(m.content || '').slice(0, 400),
            }));
          const summaryRes = await this.llmService.generateCompletion({
            messages: historyTurns.length > 0 ? historyTurns : [{ role: 'user', content: message }],
            systemPrompt: `You are FitSure MediBot speaking in natural, caring ${detectedLang.name} (${detectedLang.tag}).
Write a concise, clear, structured answer (under 140 words) ENTIRELY in ${detectedLang.name}.
WHAT THE USER ACTUALLY REPORTED SO FAR: ${JSON.stringify({ primarySymptom, duration: updatedSymptomState.duration, severity: updatedSymptomState.severity, onset: updatedSymptomState.onset, character: updatedSymptomState.character, associatedSymptoms: updatedSymptomState.associatedSymptoms })}.
VERIFIED FITSURE RECORDS:
- Conditions: ${(patientContext.activeConditions || []).map((c) => c.name).join(', ') || 'None recorded'}
- Saved Medications: ${verifiedMeds.join(', ') || 'None recorded'}
- Recorded Allergies: ${verifiedAllergies.join(', ') || 'None recorded'}
- Recent Vitals: ${verifiedVitals.join(', ') || 'None recorded'}
- Recent Labs: ${verifiedLabs.join(', ') || 'None recorded'}
HOME CARE SUGGESTIONS: ${remedyTips.join('; ') || 'Rest & hydration'}
SAFE OTC OPTIONS (checked against allergies above): ${otcNames.join(', ') || 'None listed'}
STRICT RULES:
1. NEVER claim a clinical assessment/exam was completed, NEVER diagnose definitively, NEVER invent vitals, labs, medicines, or symptoms the user did not report.
2. Distinguish clearly between verified FitSure records (only mention if non-empty) and general AI educational guidance.
3. Organize clearly with short headings/bullets: what it could mean in plain words, safe next steps, and when to consult a doctor.
4. Reply ONLY as valid JSON: {"message": "...clean markdown in ${detectedLang.name}...", "spokenReply": "...matching natural spoken sentences in ${detectedLang.name}..."}`,
          });
          const extracted = extractCleanReplyPayload(summaryRes?.content || '');
          const cleanMsg = extracted.message;
          if (cleanMsg && cleanMsg.length > 20 && !/"message"\s*:/.test(cleanMsg) && !(detectedLang.code !== 'en' && cleanMsg.includes('prescribing physician'))) {
            consultationText = cleanMsg;
          }
        } catch (err) {
          logger.debug('Branch B synthesis bypassed', { error: err.message });
        }
      }

      const spokenReply = toSpokenReply(consultationText, { maxChars: 3000 });

      const assistantMsg = await this.encounterRepo.appendMessage(encounterId, patientId, {
        role: 'assistant',
        content: consultationText,
        latencyMs: Date.now() - startTime,
        meta: {
          turnCount,
          languageCode: detectedLang.code,
          languageTag: detectedLang.tag,
          spokenReply,
          assessmentComplete: true,
          isComplete: true,
          recommendedMedications: safetyAssessment.approvedOTC,
          safetyAssessment,
          homeRemedies,
          ayurvedicRemedies,
        },
      });

      // Background summary
      this.#summariseAndPersistEncounter(encounterId, patientId, refreshedEncounter?.messages || [])
        .catch((err) => logger.warn('ChatService: background summarisation failed', { error: err.message }));

      return ClinicalTriageMapper.toChatResponseDto({
        encounterId,
        role: 'assistant',
        content: consultationText,
        spokenReply,
        languageCode: detectedLang.code,
        languageTag: detectedLang.tag,
        languageName: detectedLang.name,
        riskLevel: riskAssessment?.riskLevel || 'low',
        status: 'in_progress',
        messageId: assistantMsg.id,
        latencyMs: Date.now() - startTime,
        symptomState: updatedSymptomState,
        assessmentComplete: true,
        isComplete: true,
        interactiveQuestion: null,
        interactiveQuestions: [],
        recommendedMedications: safetyAssessment.approvedOTC,
        safetyAssessment,
        homeRemedies,
        ayurvedicRemedies,
      });
    }

    // ── Non-symptom inquiries (Food, Medicine, Exercise, Records — identical in text & voice) ──
    const detectedIntent = this.#classifyIntent(message);
    const nextField = updatedSymptomState?.pendingField ?? null;
    const assessmentComplete = Boolean(updatedSymptomState?.assessmentComplete);

    // ── Step 9: Build system prompt ────────────────────────────────────────────
    const priorEncounterList = (priorEncounters || [])
      .filter((e) => e.id !== encounterId); // exclude current session

    const systemPrompt = this.#buildSystemPrompt(
      patientContext,
      updatedSymptomState,
      ragEvidence,
      priorEncounterList,
      semanticMemory,
      emotionState,
      nextField,
      isSymptomIntent,
      assessmentComplete,
      liveLifestyle,
      detectedLang,
      voiceMode,
      detectedIntent,
    );

    // ── Step 10: Build message history (windowed) ──────────────────────────────
    const allMessages = (refreshedEncounter?.messages || [])
      .map((m) => ({ role: m.role, content: m.content }));

    // Keep last N messages to avoid token overflow, always keep the first (if system)
    const windowedMessages = allMessages.length > MAX_CONTEXT_MESSAGES
      ? allMessages.slice(-MAX_CONTEXT_MESSAGES)
      : allMessages;

    // ── Step 11: LLM call (with tool-calling loop) ─────────────────────────────
    onProgress?.('Preparing a clear, personalized reply...');
    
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

    // ── Step 11.5: The Clinical Critic (only when allergies exist & draft suggests a medication) ─
    const hasAllergies = Array.isArray(patientContext.allergies) && patientContext.allergies.length > 0;
    const mentionsMedicine = /\b(tablet|capsule|syrup|mg|dose|take|paracetamol|ibuprofen|aspirin|antibiotic|cetirizine|pantoprazole|antacid)\b/i.test(finalContent || '');
    if (this.llmService.clinicalReviewAgent && hasAllergies && mentionsMedicine) {
      onProgress?.('Attending Physician Agent is reviewing the draft against your allergy list...');
      
      const allergiesText = patientContext.allergies.map(a => a.substance || a.name).join(', ');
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

    // ── Step 12: Parse structured JSON response first so safety checks operate on plain text ──
    const parsedLlm = this.#parseLlmResponseAndFollowUp(
      finalContent,
      {
        nextField,
        isSymptomIntent,
        assessmentComplete,
        symptomState: updatedSymptomState,
        langCode: detectedLang.code,
        intent: detectedIntent,
        message,
        liveLifestyle,
      }
    );
    let messageText = parsedLlm.messageText;
    const interactiveQuestion = parsedLlm.interactiveQuestion;
    const interactiveQuestions = parsedLlm.interactiveQuestions;
    const isAssessmentDone = Boolean(parsedLlm.isComplete || assessmentComplete);

    // ── Step 12.5: Response safety validation on parsed message text ───────────
    const validationResult = this.responseSafetyValidator.validate(messageText, {
      patientContext,
      symptomState: updatedSymptomState,
      isSymptomAssessment: isSymptomIntent && !assessmentComplete,
      nextRequiredField: nextField,
    });

    if (validationResult.status === 'REVISE' && validationResult.revisedContent) {
      messageText = detectedLang.code === 'en' ? validationResult.revisedContent : messageText;
      logger.info('ChatService: response revised by safety validator', { reason: validationResult.reason });
    } else if (validationResult.status === 'BLOCK') {
      logger.warn('ChatService: response BLOCKED by safety validator', { reason: validationResult.reason });
      messageText = detectedLang.code === 'hi'
        ? 'क्षमा करें, मैं इस पर सुरक्षित चिकित्सकीय उत्तर नहीं दे सकता। कृपया अपने डॉक्टर से सलाह लें।'
        : detectedLang.code === 'te'
        ? 'క్షమించండి, దీనికి సురక్షితమైన వైద్య సమాధానం ఇవ్వలేకపోతున్నాను. దయచేసి మీ డాక్టర్‌ను సంప్రదించండి.'
        : 'I\'m sorry, I wasn\'t able to generate an appropriate response for that. Please consult your healthcare provider for specific medical guidance.';
    }

    finalContent = messageText;
    const spokenReply = toSpokenReply(finalContent, { maxChars: 3000 });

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
          languageCode: detectedLang.code,
          languageTag: detectedLang.tag,
          spokenReply,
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
      spokenReply,
      languageCode: detectedLang.code,
      languageTag: detectedLang.tag,
      languageName: detectedLang.name,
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
      let queryVector = null;
      if (this.geminiClient?.apiKey && typeof this.geminiClient?.embedContent === 'function' && queryText) {
        queryVector = await this.geminiClient.embedContent(queryText).catch(() => null);
      }

      const [results, patientContext] = await Promise.all([
        Array.isArray(queryVector) && queryVector.length > 0
          ? this.documentRepo.searchEmbeddings(patientId, queryVector, 5)
          : [],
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

  // ── Private: Structured Clinical Consultation Formatter ────────────────────

  #buildClinicalConsultationMarkdown({
    primarySymptom,
    domain,
    symptomState,
    patientContext,
    safetyAssessment,
    homeRemedies,
    ayurvedicRemedies,
    diseaseProtocol = null,
  }) {
    const lines = [];

    lines.push('I have completed a thorough clinical assessment of your symptoms alongside your health records. Below is your structured differential evaluation, evidence-based supportive home care, CDSCO-approved Indian medications with Jan Aushadhi pricing, and physician consultation dossier.\n');

    // 1. Clinical Impression & Differentials
    lines.push('### 🩺 Clinical Impression & Differential Considerations');
    if (diseaseProtocol?.clinicalSummary) {
      lines.push(`**Matched Clinical Protocol (${diseaseProtocol.diseaseName})**: ${diseaseProtocol.clinicalSummary}`);
    }
    if (domain === CLINICAL_DOMAINS.GI || /stomach|diarrh|loose|motion|acid/i.test(primarySymptom)) {
      if (symptomState.hasDiarrhea || /diarrh|loose|watery/i.test(primarySymptom)) {
        lines.push('Based on your reported stool characteristics, frequency, and absence of acute peritoneal signs, your presentation most closely aligns with **Acute Secretory / Viral Gastroenteritis** or mild infectious enteritis. The primary immediate clinical priority is maintaining electrolyte and fluid homeostasis to prevent dehydration.');
        lines.push('- **Acute Infectious Gastroenteritis**: Benign self-limiting inflammation of GI tract, typically resolving within 3–5 days with adequate fluid and electrolyte replacement.');
        lines.push('- **Dietary Intolerance or Osmotic Diarrhea**: Temporary malabsorption secondary to dietary ingestion.');
      } else if (symptomState.hasAcidity || /acid|reflux|gerd|burn/i.test(primarySymptom)) {
        lines.push('Your symptoms align with **Acid Peptic Disease / Gastroesophageal Reflux (GERD)** or acute non-ulcer dyspepsia, characterized by upper gastric hyperacidity and epigastric burning.');
        lines.push('- **Gastroesophageal Reflux Disease (GERD)**: Acid regurgitation into lower esophagus exacerbated by meals or recumbent posture.');
        lines.push('- **Non-Ulcer Functional Dyspepsia**: Epigastric fullness and discomfort without structural lesion.');
      } else {
        lines.push('Your symptoms align with **Acute Dyspepsia / Non-Specific Abdominal Discomfort**, characterized by localized visceral cramping without red flags.');
      }
    } else if (domain === CLINICAL_DOMAINS.NEURO || /headache|migraine/i.test(primarySymptom)) {
      lines.push('Based on the gradual onset and absence of thunderclap severity, your symptoms most closely align with **Tension-Type Vascular Discomfort** or an **Acute Migraine Episode**.');
      lines.push('- **Primary Tension Headache**: Musculoskeletal tightness across pericranial muscles, aggravated by stress, screen glare, or poor posture.');
      lines.push('- **Migraine Pattern**: Pulsatile discomfort with photophobia or mild nausea.');
    } else if (domain === CLINICAL_DOMAINS.FEVER || /fever/i.test(primarySymptom)) {
      lines.push('Your presentation aligns with **Acute Febrile Illness (Likely Viral Pyrexia)**, presenting with systemic body aches and temperature elevation without localized focal infection.');
      lines.push('- **Viral Syndrome**: Acute viral illness resolving with rest, hydration, and safe antipyretic care.');
      lines.push('- **Endemic Fevers (Screening Recommended)**: Consider Dengue/Malaria testing if high fevers with chills or severe thrombocytopenia-related symptoms persist.');
    } else if (domain === CLINICAL_DOMAINS.RESPIRATORY || /cough|cold|breath|sputum/i.test(primarySymptom)) {
      lines.push('Your symptoms align with an **Acute Upper Respiratory Tract Infection (URTI) or Post-Viral Bronchial Irritation** with airway mucosal hypersensitivity.');
      lines.push('- **Viral Nasopharyngitis / Tracheobronchitis**: Self-limiting viral irritation, often causing cough, throat tickle, or nasal drainage.');
      lines.push('- **Allergic Airway Reactivity**: Triggered by dust, weather shifts, or allergens without high fever.');
    } else if (domain === CLINICAL_DOMAINS.ENT || /throat|ear|sinus/i.test(primarySymptom)) {
      lines.push('Your presentation suggests **Acute Pharyngitis, Rhinosinusitis, or Eustachian Tube Congestion** involving localized mucosal inflammation.');
      lines.push('- **Viral Pharyngitis / Rhinosinusitis**: Mild sore throat, nasal congestion, or sinus pressure that improves with warm saline care.');
    } else if (domain === CLINICAL_DOMAINS.DERMATOLOGY || domain === CLINICAL_DOMAINS.ALLERGY || /rash|itch|hives|skin/i.test(primarySymptom)) {
      lines.push('Your symptoms suggest **Acute Contact Dermatitis, Urticaria (Hives), or Localized Cutaneous Allergy** without airway compromise.');
      lines.push('- **Acute Histamine-Mediated Rash**: Itchy wheals or erythematous patches often triggered by food, medication, heat, or topical irritants.');
    } else if (domain === CLINICAL_DOMAINS.MSK || /back|joint|knee|neck|muscle/i.test(primarySymptom)) {
      lines.push('Your presentation aligns with **Acute Mechanical Musculoskeletal Strain or Myofascial Inflammation** without neurological root compression.');
      lines.push('- **Paraspinal / Joint Strain**: Localized soreness aggravated by posture or repetitive movement and eased by gentle rest and topical therapy.');
    } else if (domain === CLINICAL_DOMAINS.URINARY || /urin|dysuria/i.test(primarySymptom)) {
      lines.push('Your symptoms suggest **Uncomplicated Lower Urinary Tract Irritation (Acute Cystitis Pattern)** or concentrated urine dehydration irritation.');
      lines.push('- **Lower Urinary Tract Infection**: Frequency and burning urination requiring adequate hydration and urinalysis confirmation by a physician.');
    } else if (domain === CLINICAL_DOMAINS.EYE || /eye|vision/i.test(primarySymptom)) {
      lines.push('Your symptoms align with **Mild Allergic or Viral Conjunctival Irritation / Dry Eye Strain**, in the absence of severe photophobia or vision loss.');
    } else if (domain === CLINICAL_DOMAINS.METABOLIC) {
      lines.push('Your presentation reflects **Metabolic / Systemic Fatigue or Glycemic Fluctuation**, requiring hydration, balanced nutrition, and vital/glucose monitoring.');
    } else {
      lines.push(`Your presentation aligns with a mild, self-limiting acute ${primarySymptom} presentation. No critical red-flag features are currently triggered.`);
    }
    lines.push('');

    // 2. Practical At-Home Care & Supportive Relief
    lines.push('### 🩹 Practical At-Home Care & Supportive Relief');
    if (homeRemedies && homeRemedies.length > 0) {
      lines.push('**Evidence-Based Household Care:**');
      for (const r of homeRemedies) {
        lines.push(`- **${r.title}** (${r.category}): ${r.instructions} *Clinical benefit: ${r.clinicalBenefit}*`);
      }
    }
    if (ayurvedicRemedies && ayurvedicRemedies.length > 0) {
      lines.push('\n**Traditional Supportive Ayurvedic Care:**');
      for (const a of ayurvedicRemedies) {
        lines.push(`- **${a.title}** (${a.category}): ${a.instructions} *Clinical benefit: ${a.clinicalBenefit}*`);
      }
    }
    lines.push('');

    // 3. Red Flag Warning Signs
    lines.push('### ⚠️ Red Flag Warning Signs (Seek Emergency Care Immediately)');
    lines.push('Please seek immediate in-person emergency medical care if you develop any of the following:');
    if (domain === CLINICAL_DOMAINS.GI || /stomach|diarrh|acid/i.test(primarySymptom)) {
      lines.push('- Visible blood in stools (red or black tarry stools) or coffee-ground vomit');
      lines.push('- Intractable vomiting preventing oral fluid intake for more than 12 hours');
      lines.push('- Signs of severe dehydration: severe dizziness upon standing, dry mouth, little to no urination');
      lines.push('- High-grade persistent fever (>102°F / 38.9°C) with severe rigid abdominal tenderness');
    } else if (domain === CLINICAL_DOMAINS.NEURO || /headache/i.test(primarySymptom)) {
      lines.push('- Sudden explosive "thunderclap" headache reaching maximum intensity within seconds');
      lines.push('- Stiff neck with high fever, confusion, or altered mental clarity');
      lines.push('- Neurological deficits: slurred speech, facial weakness, vision loss, or arm numbness');
    } else if (domain === CLINICAL_DOMAINS.FEVER || /fever/i.test(primarySymptom)) {
      lines.push('- Fever persisting continuously for more than 3 consecutive days');
      lines.push('- Petechial skin rash (small purple/red spots), bleeding from gums or nose');
      lines.push('- Confusion, extreme drowsiness, or shortness of breath');
    } else if (domain === CLINICAL_DOMAINS.RESPIRATORY || domain === CLINICAL_DOMAINS.ENT || /cough|cold|throat/i.test(primarySymptom)) {
      lines.push('- Shortness of breath at rest, audible stridor, or oxygen saturation (SpO2) dropping below 94%');
      lines.push('- Chest pain with breathing, coughing up blood-streaked sputum, or inability to swallow liquids');
    } else if (domain === CLINICAL_DOMAINS.DERMATOLOGY || domain === CLINICAL_DOMAINS.ALLERGY) {
      lines.push('- Swelling of the lips, tongue, face, or throat, or sudden difficulty breathing (anaphylaxis)');
      lines.push('- Rapidly spreading blistering rash, painful skin peeling, or high fever');
    } else if (domain === CLINICAL_DOMAINS.MSK) {
      lines.push('- New numbness, tingling, or progressive weakness in the legs or feet');
      lines.push('- Loss of bowel or bladder control (saddle numbness), or pain after a major fall');
    } else if (domain === CLINICAL_DOMAINS.URINARY) {
      lines.push('- High fever with chills or severe flank/lower-back pain (concern for kidney involvement)');
      lines.push('- Visible blood in urine or complete inability to pass urine');
    } else if (domain === CLINICAL_DOMAINS.EYE) {
      lines.push('- Sudden loss or blurring of vision, severe deep eye pain, or halos around lights');
    } else {
      lines.push('- Sudden severe unrelenting pain or difficulty breathing');
      lines.push('- Loss of consciousness or sudden weakness');
    }
    lines.push('');

    // 4. Recommended Next Clinical Steps
    lines.push('### 📋 Recommended Next Clinical Steps');
    lines.push('- **Monitoring Timeline**: Closely observe symptom progression over the next 24 to 48 hours while following the hydration and rest plan.');
    lines.push('- **Physician Consultation**: If symptoms do not improve within 48 hours, worsen in intensity, or if red flags appear, consult a registered doctor (MBBS/MD) for in-person evaluation.');
    lines.push('- **Profile Sharing**: Take your FitSure health profile and symptom record to your appointment for continuity of care.');
    lines.push('');

    // 5. Validated Medication Guidance (CDSCO List O & Jan Aushadhi)
    lines.push('### 💊 Validated Medication Guidance (CDSCO List O & Jan Aushadhi)');
    if (safetyAssessment?.approvedOTC && safetyAssessment.approvedOTC.length > 0) {
      lines.push('The following Over-The-Counter (CDSCO List O) medications are clinically appropriate for self-care and have been cross-checked against your health profile:');
      for (const m of safetyAssessment.approvedOTC) {
        const brands = Array.isArray(m.brand_names) ? m.brand_names.join(', ') : (m.brand_names || 'Generic');
        lines.push(`- **${m.generic_name}** | Popular Brands: *${brands}* | **Jan Aushadhi (PMBJP)**: *${m.jan_aushadhi_name || m.generic_name}* (~₹${m.jan_aushadhi_mrp_inr || '10'})`);
        lines.push(`  - *Dosage & Direction*: ${m.dosage_guidelines_adult}`);
        if (m.red_flag_warnings) lines.push(`  - *Safety Warning*: ${m.red_flag_warnings}`);
      }
    } else {
      lines.push('No specific self-care OTC medications are recommended at this stage. Focus on oral hydration and supportive home care.');
    }
    lines.push('');

    // 6. Physician Clinical Dossier (Prescription Required)
    lines.push('### 👨‍⚕️ Physician Clinical Dossier (Prescription Required)');
    if (safetyAssessment?.physicianDossier && safetyAssessment.physicianDossier.length > 0) {
      lines.push('The following prescription-only (Schedule H / H1) therapeutic options require clinical evaluation and prescription by a registered medical doctor:');
      for (const m of safetyAssessment.physicianDossier) {
        const brands = Array.isArray(m.brand_names) ? m.brand_names.join(', ') : (m.brand_names || 'Generic');
        lines.push(`- **${m.generic_name}** (${m.regulatory_schedule || 'Schedule H'}) | Common Brands: *${brands}*`);
        lines.push(`  - *Clinical Indication*: ${m.primary_indication}`);
        lines.push(`  - *Prescription Advisory*: ⚠️ Requires in-person doctor prescription under CDSCO Telemedicine Practice Guidelines 2020. Do not take without medical consultation.`);
      }
    } else {
      lines.push('No prescription-only antimicrobial or Schedule H interventions are indicated at this triage stage.');
    }

    return lines.join('\n');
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
    if (typeof this.documentRepo?.searchGuidelineEmbeddings !== 'function' || !queryText) return [];
    try {
      let queryVector = null;
      if (this.geminiClient?.apiKey && typeof this.geminiClient?.embedContent === 'function') {
        queryVector = await this.geminiClient.embedContent(queryText).catch(() => null);
      }
      if (!Array.isArray(queryVector) || queryVector.length === 0) return [];
      return await this.documentRepo.searchGuidelineEmbeddings(queryVector, 3);
    } catch (err) {
      logger.debug('Guideline embedding search bypassed', { error: err.message });
      return [];
    }
  }

  // ── Private: dual vector + document RAG ────────────────────────────────────

  async #retrieveDualSearchEvidence(patientId, queryText) {
    let vectorChunks = [];
    if (typeof this.documentRepo?.searchEmbeddings === 'function' && queryText) {
      try {
        let queryVector = null;
        if (this.geminiClient?.apiKey && typeof this.geminiClient?.embedContent === 'function') {
          queryVector = await this.geminiClient.embedContent(queryText).catch(() => null);
        }
        if (Array.isArray(queryVector) && queryVector.length > 0) {
          vectorChunks = await this.documentRepo.searchEmbeddings(patientId, queryVector, 8);
        }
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

  // ── Private: live nutrition & medication adherence context ──────────────────

  async #fetchLiveLifestyleContext(patientId) {
    const now = new Date();
    let timeZone = 'Asia/Kolkata';
    if (this.pool) {
      const tzRow = await this.pool.query('SELECT timezone FROM members WHERE id = $1', [patientId]).catch(() => ({ rows: [] }));
      timeZone = tzRow.rows?.[0]?.timezone || timeZone;
    }
    const today = localDate(timeZone, now);
    const [nutritionDay, doses, vitalsRows, medsRows, activePrescriptions] = await Promise.all([
      typeof this.nutritionService?.getDay === 'function'
        ? this.nutritionService.getDay(patientId, today).catch(() => null)
        : null,
      typeof this.medicationRepo?.listDoses === 'function'
        ? this.medicationRepo.listDoses(patientId, today).catch(() => [])
        : [],
      this.pool
        ? this.pool.query(
            `SELECT DISTINCT ON (metric_type) metric_type AS metric, value, unit, recorded_at AS "recordedAt"
               FROM timeseries
              WHERE member_id = $1
                AND metric_type IN ('blood_pressure_systolic','blood_pressure_diastolic','blood_glucose','heart_rate','spo2','temperature','weight','steps')
              ORDER BY metric_type, recorded_at DESC`,
            [patientId],
          ).then((r) => r.rows).catch(() => [])
        : [],
      this.pool
        ? this.pool.query(
            `SELECT name, dose, notes FROM medications WHERE member_id = $1 AND active = true ORDER BY created_at DESC LIMIT 12`,
            [patientId],
          ).then((r) => r.rows).catch(() => [])
        : [],
      typeof this.medicationRepo?.listMedications === 'function'
        ? this.medicationRepo.listMedications(patientId, now).catch(() => [])
        : [],
    ]);
    const prescriptions = (Array.isArray(activePrescriptions) ? activePrescriptions : []).map((med) => ({
      id: med.id,
      name: med.name,
      dose: med.dose ?? null,
      frequency: med.frequency ?? null,
      ...evaluatePrescription(med, { timeZone, now }),
    }));
    return {
      timeZone,
      nutritionDay,
      doses: Array.isArray(doses) ? doses : [],
      recentVitals: Array.isArray(vitalsRows) ? vitalsRows : [],
      savedMeds: Array.isArray(medsRows) ? medsRows : [],
      prescriptions,
    };
  }

  // ── Private: red-flag screening ────────────────────────────────────────────

  #screenRedFlags(text = '') {
    const multi = detectMultilingualRedFlag(text);
    if (multi) return multi;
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
    assessmentComplete = false,
    liveLifestyle = null,
    detectedLang = { code: 'en', tag: 'en-IN', name: 'English' },
    voiceMode = false,
    detectedIntent = 'general_health_question',
  ) {
    // ── Patient 360 clinical context ────────────────────────────────────────────
    const conditions = (context.activeConditions || [])
      .map((c) => `${c.name}${c.code ? ` (${c.code})` : ''}`)
      .join(', ') || 'None recorded';

    const rxLines = (liveLifestyle?.prescriptions || []).map((p) => {
      const parts = [
        `${p.name}${p.dose ? ` ${p.dose}` : ''}`,
        p.frequency || null,
        p.courseDaysRemaining != null ? `${p.courseDaysRemaining}d course left (ends ${p.endsOn})` : (p.durationConfirmed ? 'ongoing' : 'duration unconfirmed'),
        p.availableQuantity != null ? `${p.availableQuantity} left` : null,
        p.stockStatus,
      ].filter(Boolean);
      return parts.join(' · ');
    });
    const mergedMeds = [
      ...rxLines,
      ...(context.activeMedications || []).map((m) => `${m.name}${m.dose ? ` ${m.dose}` : ''}${m.frequency ? `, ${m.frequency}` : ''}`),
      ...(liveLifestyle?.savedMeds || []).map((m) => `${m.name}${m.dose ? ` ${m.dose}` : ''}${m.notes ? ` (${m.notes})` : ''}`),
    ];
    const meds = [...new Set(mergedMeds)].join('\n  - ') || 'None recorded';

    const vitalsText = Array.isArray(liveLifestyle?.recentVitals) && liveLifestyle.recentVitals.length > 0
      ? liveLifestyle.recentVitals.map((v) => `${v.metric.replace(/_/g, ' ')}: ${v.value}${v.unit ? ` ${v.unit}` : ''}`).join(', ')
      : 'None recorded';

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

    // ── Live nutrition targets, logged meals & medication schedule ─────────────
    let nutritionText = 'No meal data logged today';
    const nd = liveLifestyle?.nutritionDay;
    if (nd) {
      const t = nd.targets || nd.goal || {};
      const c = nd.consumed || nd.totals || {};
      const r = nd.remaining || {};
      const mealNames = Array.isArray(nd.meals) && nd.meals.length > 0
        ? nd.meals.map((m) => `${m.mealType || 'meal'}: ${m.name || m.title || 'food'} (${Math.round(m.calories || 0)} kcal)`).join('; ')
        : 'None yet';
      nutritionText = `Target: ${Math.round(t.calories || 0)} kcal (P:${Math.round(t.proteinG || t.protein || 0)}g, C:${Math.round(t.carbsG || t.carbs || 0)}g, F:${Math.round(t.fatG || t.fat || 0)}g) | Consumed: ${Math.round(c.calories || 0)} kcal | Remaining: ${Math.round(r.calories || Math.max(0, (t.calories || 0) - (c.calories || 0)))} kcal | Logged meals today: ${mealNames}`;
    }

    const dosesList = Array.isArray(liveLifestyle?.doses) ? liveLifestyle.doses : [];
    const scheduleText = dosesList.length > 0
      ? dosesList.slice(0, 8).map((d) => `${d.title} at ${d.dueAt ? new Date(d.dueAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : 'scheduled'} [${d.status || 'pending'}]`).join('; ')
      : 'No scheduled doses recorded for today';

    const langObj = detectedLang || { code: 'en', tag: 'en-IN', name: 'English' };
    const langDirective = `LANGUAGE & CONVERSATION STYLE (CRITICAL — SAME FOR TEXT AND VOICE):
- The patient is speaking/writing in ${langObj.name} (${langObj.tag}). You MUST write your ENTIRE response ("message", "spokenReply", and any "followUp" question/options) ONLY in natural, conversational ${langObj.name}.
- Keep answers warm, clear, concise, and easy to both read on screen and hear aloud.`;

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

RECENT LAB RESULTS (Verified):
  ${labs}

RECENT VITALS & MEASUREMENTS (Verified):
  ${vitalsText}

TODAY NUTRITION & MEAL TARGETS:
  ${nutritionText}

TODAY MEDICATION SCHEDULE:
  ${scheduleText}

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
${langDirective}

CORE BEHAVIOURAL RULES (follow always):

1. VERIFIED DATA ONLY — NEVER FABRICATE: Only cite conditions, medicines, vitals, lab values, or meals shown above under Verified FitSure Records. If something says "None recorded", honestly state you do not have that record yet—never invent numbers, prescriptions, or exam findings, and never claim a thorough clinical assessment was completed when it was not.
2. CLEAR SEPARATION: Clearly distinguish verified FitSure records ("From your FitSure profile/records...") from general AI guidance ("This is general health guidance, not a medical diagnosis...").
3. NO CITATION TAGS OR RAW JSON: Never write [Record: ...], [Source: ...], internal debug text, or escaped "\\n" literals outside JSON strings.
4. SIMPLE, READABLE FORMAT: Use everyday warm language. For short replies keep to 1–3 brief sentences; when explaining a topic or next steps, organize cleanly with short headings or bullet points and a clear doctor recommendation when appropriate.
5. FOLLOW-UP FLOW: If the patient reports a symptom in any language, explain briefly what could help generally and ask ONE relevant clarifying question at a time in ${langObj.name} until enough context is gathered.

${isSymptomIntent && !assessmentComplete 
  ? `--- ACTIVE SYMPTOM CONVERSATION ---
You are talking with the patient in ${langObj.name}. Ask the single most helpful follow-up question for "${nextField || 'the symptom'}" in ${langObj.name}.
Respond in valid JSON ONLY:
{
  "message": "[Empathetic conversational reply + single question in ${langObj.name}. Simple words, no raw JSON or internal notes.]",
  "spokenReply": "[Exact natural spoken equivalent of message in ${langObj.name} without markdown symbols. Never abbreviate away key facts or the question.]",
  "followUp": {
    "type": "single_choice" | "multi_choice" | "yes_no" | "scale" | "text" | "number" | "date",
    "field": "${nextField || 'symptom'}",
    "question": "[Concise question in ${langObj.name}]",
    "options": ["Option 1 in ${langObj.name}", "Option 2 in ${langObj.name}"]
  },
  "isComplete": false
}`
  : `--- CONVERSATION RESPONSE (${detectedIntent}) ---
Use the SAME intelligent conversational logic whether the user typed or spoke (${voiceMode ? 'voice' : 'text'}).
${detectedIntent === 'medication_question' ? 'Topic: Medicines & prescriptions. Cite their real prescription schedule/duration/supply above. Ask a relevant follow-up if needed, and never advise extending/changing/stopping a prescription on your own.' : detectedIntent === 'nutrition_question' ? 'Topic: Food, meals & nutrition. Cite their live calorie/macro targets and today meals above, give practical guidance, and include a helpful follow-up question with options when clarifying.' : detectedIntent === 'exercise_question' ? 'Topic: Exercise & activity. Cite recorded steps/conditions above, give safe guidance, and include a helpful follow-up question with options.' : 'Respond warmly and clearly in ' + langObj.name + ' based only on real verified records and what the user asked.'}
Respond in valid JSON ONLY:
{
  "message": "[Clean, warm, well-formatted answer in ${langObj.name} with short headings/bullets if helpful. Never include debug text.]",
  "spokenReply": "[Exact natural spoken equivalent of message in ${langObj.name} containing the same full information and follow-up question, without markdown punctuation.]",
  "followUp": {
    "type": "single_choice",
    "field": "followup_topic",
    "question": "[Optional helpful contextual follow-up question in ${langObj.name}, or omit/null if none needed]",
    "options": ["2 to 4 clear short clickable options in ${langObj.name}"]
  },
  "isComplete": true
}`}
════════════════════════════════════════════════════════════════════════════════`;
  }

  // ── Helper: Parse LLM Response and Construct Dynamic Question ────────────
  #parseLlmResponseAndFollowUp(content = '', { nextField, isSymptomIntent, assessmentComplete, symptomState = {}, langCode = 'en', intent = 'general_health_question', message = '', liveLifestyle = null } = {}) {
    const extracted = extractCleanReplyPayload(content);
    const messageText = extracted.message;
    const spokenReply = extracted.spokenReply;
    let interactiveQuestion = null;
    let isComplete = assessmentComplete;

    if (extracted.followUp && typeof extracted.followUp === 'object' && extracted.followUp.question) {
      interactiveQuestion = {
        id: extracted.followUp.id || `q-${extracted.followUp.field || nextField || Date.now()}`,
        type: extracted.followUp.type || 'single_choice',
        field: extracted.followUp.field || nextField || 'followup_topic',
        question: extracted.followUp.question,
        title: extracted.followUp.question,
        options: Array.isArray(extracted.followUp.options) ? extracted.followUp.options.map(String) : [],
        scale: extracted.followUp.scale || null,
        placeholder: extracted.followUp.placeholder || '',
      };
    }
    if (extracted.isComplete !== undefined) {
      isComplete = Boolean(extracted.isComplete);
    }

    let interactiveQuestions = [];
    if (!isComplete && isSymptomIntent) {
      interactiveQuestions = this.#buildSymptomQuestionsBatch(symptomState).map((q) => localizeFallbackQuestion(q, langCode));
      if (!interactiveQuestion && interactiveQuestions.length > 0) {
        interactiveQuestion = interactiveQuestions[0];
      }
    } else if (!isSymptomIntent && !interactiveQuestion) {
      const topicFollowUp = this.#buildContextualTopicFollowUp(intent, message, liveLifestyle, langCode);
      if (topicFollowUp) {
        interactiveQuestion = topicFollowUp;
        interactiveQuestions = [topicFollowUp];
        isComplete = false;
      }
    } else if (interactiveQuestion) {
      interactiveQuestions = [interactiveQuestion];
    } else if (isComplete) {
      interactiveQuestion = null;
      interactiveQuestions = [];
    }

    const finalText = messageText || 'Could you please describe how you are feeling?';
    return {
      messageText: finalText,
      spokenReply: spokenReply || toSpokenReply(finalText, { maxChars: 3000 }),
      interactiveQuestion,
      interactiveQuestions,
      isComplete: Boolean(isComplete),
    };
  }

  #buildContextualTopicFollowUp(intent, message = '', liveLifestyle = null, langCode = 'en') {
    const qMap = {
      medication_question: {
        en: {
          question: 'Would you like to check a specific medicine, dose schedule, or prescription duration?',
          options: ['Check my today doses', 'Check remaining tablets & days', 'Side effects or food rule', 'Ask doctor about continuing'],
        },
        hi: {
          question: 'क्या आप किसी दवा का समय, बची हुई मात्रा या कोर्स के दिन देखना चाहते हैं?',
          options: ['आज की दवा का समय देखें', 'बची हुई गोलियां और दिन देखें', 'खाने से पहले या बाद नियम', 'दवा जारी रखने पर डॉक्टर से सलाह'],
        },
      },
      nutrition_question: {
        en: {
          question: 'Which meal or nutrition goal would you like help with next?',
          options: ['Breakfast ideas', 'Lunch or dinner balance', 'Today calories & protein left', 'Foods to limit for my health'],
        },
        hi: {
          question: 'आप किस भोजन या पोषण लक्ष्य के बारे में जानना चाहते हैं?',
          options: ['नाश्ते का विकल्प', 'दोपहर या रात का भोजन', 'आज की बची कैलोरी और प्रोटीन', 'सेहत के हिसाब से परहेज'],
        },
      },
      exercise_question: {
        en: {
          question: 'What kind of activity are you planning today?',
          options: ['15–20 min gentle walk', 'Home stretching / yoga', 'How hard was my workout?', 'Felt dizzy or tired while walking'],
        },
        hi: {
          question: 'आज आप किस तरह का व्यायाम करना चाहते हैं?',
          options: ['15–20 मिनट की हल्की सैर', 'घर पर स्ट्रेचिंग / योग', 'मेरा आज का स्टेप गोल', 'चलते समय थकान या चक्कर'],
        },
      },
    };
    const pack = qMap[intent];
    if (!pack) return null;
    // Skip redundant follow-up on pure greetings or if user already asked a very specific lookup
    if (String(message || '').trim().length < 3) return null;
    const localized = pack[langCode] || pack.en;
    return {
      id: `q-${intent}-${Date.now()}`,
      type: 'single_choice',
      field: `${intent}_followup`,
      question: localized.question,
      title: localized.question,
      options: localized.options,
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
}

export const ClinicalOrchestratorService = ChatService;
export default ChatService;
