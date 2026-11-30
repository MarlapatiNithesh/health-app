/**
 * LangGraph Node: Assess Triage
 * Evaluates clinical priority rules, determines the single next required inquiry field,
 * and performs clinical risk assessment when minimum data collection is met.
 */

import { logger } from '../../../logger.js';

export function createAssessTriageNode({ symptomPriorityService, encounterRepo }) {
  return async function assessTriageNode(state) {
    const { patientId, encounterId, isSymptomIntent, symptomState, patientContext, userMessage } = state;

    if (!isSymptomIntent) {
      return {
        nextField: null,
        nextQuestionEnvelope: null,
        assessmentComplete: false,
        riskAssessment: null,
      };
    }

    const turnCount = symptomState.turnCount || 0;
    const questionsAnswered = (symptomState.answeredQuestionKeys || []).length;
    const hasRedFlag = Array.isArray(symptomState.redFlags) && symptomState.redFlags.length > 0;
    const isExplicitWrapUp = /\b(ready for recommendation|recommend.*?(medic\w*|treatment\w*)|what medicine|which medicine|prescribe|that is all|nothing else|finish|summarize|home remed|guidance)\b/i.test(userMessage || '');

    let assessmentComplete = false;
    if (hasRedFlag) {
      assessmentComplete = true;
    } else if (turnCount >= 8 || questionsAnswered >= 8 || isExplicitWrapUp) {
      assessmentComplete = true;
    }

    const nextQuestionEnvelope = symptomPriorityService?.getNextQuestionEnvelope?.(symptomState, userMessage, patientContext) || state.nextQuestionEnvelope || null;
    const nextField = nextQuestionEnvelope?.field || (assessmentComplete ? null : 'character');

    let riskAssessment = null;

    // Immediate Red Flag Escalation check
    if (symptomState.redFlags && symptomState.redFlags.length > 0) {
      riskAssessment = {
        riskLevel: 'high',
        triggeredRules: symptomState.redFlags.map((rf) => `red_flag_detected: ${rf}`),
        summary: `Urgent clinical alert: Detected red flag (${symptomState.redFlags.join(', ')}). Immediate medical evaluation is required.`,
      };
      logger.warn('AssessTriageNode: Red flag triggered emergency escalation', { redFlags: symptomState.redFlags });
      
      await encounterRepo?.updateEncounterStatus?.(encounterId, {
        riskLevel: 'high',
        flaggedForReview: true,
      }).catch(() => {});

      return {
        nextField: null,
        nextQuestionEnvelope: null,
        assessmentComplete: true,
        riskAssessment,
        symptomState: {
          ...symptomState,
          riskAssessed: true,
          riskLevel: 'high',
        },
      };
    }

    if (assessmentComplete && !symptomState?.riskAssessed) {
      riskAssessment = symptomPriorityService?.assessRisk?.(symptomState, patientContext) || null;
      logger.info('AssessTriageNode: symptom assessment complete, risk assessed', {
        riskLevel: riskAssessment?.riskLevel,
        rules: riskAssessment?.triggeredRules,
      });

      if (riskAssessment?.riskLevel === 'high') {
        await encounterRepo?.updateEncounterStatus?.(encounterId, {
          riskLevel: 'high',
          flaggedForReview: true,
        }).catch(() => {});
      } else if (riskAssessment?.riskLevel === 'medium') {
        await encounterRepo?.updateEncounterStatus?.(encounterId, { riskLevel: 'medium' }).catch(() => {});
      }

      const updatedWithRisk = {
        ...symptomState,
        riskAssessed: true,
        riskLevel: riskAssessment?.riskLevel,
        triggeredRules: riskAssessment?.triggeredRules,
      };

      await encounterRepo?.upsertSymptomState?.(encounterId, patientId, updatedWithRisk).catch(() => {});

      return {
        nextField: nextField || null,
        nextQuestionEnvelope,
        assessmentComplete: true,
        riskAssessment,
        symptomState: updatedWithRisk,
      };
    }

    return {
      nextField,
      nextQuestionEnvelope,
      assessmentComplete,
      riskAssessment,
    };
  };
}
