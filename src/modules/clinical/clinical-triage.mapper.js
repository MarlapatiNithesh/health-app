import { toSpokenText } from '../chat/language.js';

export class ClinicalTriageMapper {
  static toChatResponseDto({
    encounterId,
    role = 'assistant',
    content,
    riskLevel = 'low',
    status = 'in_progress',
    messageId,
    latencyMs = 0,
    languageCode = 'en',
    languageTag = 'en-IN',
    languageName = 'English',
    spokenReply = null,
    // ── Symptom assessment fields ─────────────────────────────────────────────
    symptomState = null,
    nextField = null,
    nextQuestionEnvelope = null,
    assessmentComplete = false,
    emergencyFlag = false,
    trigger = null,
    riskAssessment = null,
    interactiveQuestion = null,
    interactiveQuestions = [],
    isComplete = false,
    recommendedMedications = [],
    safetyAssessment = null,
    homeRemedies = [],
    ayurvedicRemedies = [],
  }) {
    const rawActive = interactiveQuestion || nextQuestionEnvelope || (interactiveQuestions?.[0] ?? null);
    const activeQuestion = rawActive && !rawActive.type
      ? { ...rawActive, type: rawActive.question_type || 'single_choice' }
      : rawActive;
    const rawList = Array.isArray(interactiveQuestions) && interactiveQuestions.length > 0
      ? interactiveQuestions
      : (activeQuestion ? [activeQuestion] : []);
    const activeQuestions = rawList.map((q) => (q && !q.type ? { ...q, type: q.question_type || 'single_choice' } : q));

    const dto = {
      encounterId,
      role,
      content,
      riskLevel,
      status,
      messageId,
      latencyMs,
      languageCode: languageCode || 'en',
      languageTag: languageTag || 'en-IN',
      languageName: languageName || 'English',
      spokenReply: spokenReply || toSpokenText(content),
      interactiveQuestion: activeQuestion,
      interactiveQuestions: activeQuestions,
      followUpQuestion: activeQuestion,
      isComplete: Boolean(isComplete || assessmentComplete),
      homeRemedies: Array.isArray(homeRemedies) ? homeRemedies : [],
      ayurvedicRemedies: Array.isArray(ayurvedicRemedies) ? ayurvedicRemedies : [],
      recommendedMedications: Array.isArray(recommendedMedications) ? recommendedMedications : [],
      medications: safetyAssessment || { approvedOTC: recommendedMedications },
      safetyAssessment: safetyAssessment || null,
    };

    // Only include symptom assessment metadata if an assessment is active
    if (symptomState && symptomState.primarySymptom) {
      dto.symptomAssessment = {
        primarySymptom: symptomState.primarySymptom,
        isComplete: assessmentComplete,
        nextField: nextField || null,
        collectedFields: Object.keys(symptomState).filter((k) => {
          const v = symptomState[k];
          return v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0) &&
            !['riskAssessed', 'riskLevel', 'triggeredRules'].includes(k);
        }),
      };
    }

    if (emergencyFlag) {
      dto.emergency = { flag: true, trigger };
    }

    if (riskAssessment) {
      dto.riskAssessment = {
        level: riskAssessment.riskLevel,
        summary: riskAssessment.summary,
        triggeredRules: riskAssessment.triggeredRules || [],
      };
    }

    return dto;
  }

  static toRagResponseDto({ query, results = [], structuredEvidence = {} }) {
    return {
      query,
      results: results.map((r) => ({
        id: r.id,
        contentText: r.contentText || r.content_text || '',
        similarity: r.similarity !== undefined ? Number(r.similarity) : 1.0,
      })),
      structuredEvidence,
    };
  }

  static toSafetyCheckDto({ status = 'SAFE', reasons = [], sources = [], timestamp = null }) {
    return {
      status,
      reasons,
      sources,
      timestamp: timestamp || new Date().toISOString(),
    };
  }
}
