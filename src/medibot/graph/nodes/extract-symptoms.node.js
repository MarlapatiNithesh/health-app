/**
 * LangGraph Node: Extract Symptoms
 * Classifies user intent and extracts structured clinical symptom attributes,
 * persisting updates to the active encounter.
 */

import { SYMPTOM_EXTRACTION_PROMPT } from '../../prompts/prompt-templates.js';
import { medibotConfig } from '../../config/medibot-config.js';
import { ClinicalDomainEngine } from '../../clinical/clinical-domain-engine.js';
import { ClinicalSymptomProfile } from '../../schemas/clinical-symptom-profile.schema.js';
import { logger } from '../../../logger.js';

export function createExtractSymptomsNode({ encounterRepo, llmService, symptomPriorityService }) {
  const SEVERITY_REGEX = /\b([0-9]|10)\s*(?:\/10|out of 10)\b|\bseverity (?:is )?([0-9]|10)\b/i;
  const DURATION_REGEX = /\b(\d+)\s*(days?|weeks?|months?|hours?|minutes?)\b/i;

  return async function extractSymptomsNode(state) {
    state.onProgress?.('Running clinical triage and symptom classification...');

    const { patientId, encounterId, userMessage } = state;
    const currentSymptomState = state.symptomState || {};

    // 1. Intent Classification
    let intent = state.intent;
    if (!intent) {
      for (const item of medibotConfig.intentMapping) {
        if (item.regex.test(userMessage)) {
          intent = item.intent;
          break;
        }
      }
      if (!intent) intent = 'out_of_scope';
    }

    const isSymptomIntent = intent === 'symptom_report' ||
      symptomPriorityService?.isSymptomReport?.(userMessage) ||
      !!currentSymptomState?.primarySymptom;

    let updatedSymptomState = { ...currentSymptomState };

    if (isSymptomIntent) {
      let extracted = {};

      // Detect and persist clinical domain
      const detectedDomain = ClinicalDomainEngine.detectDomain(
        `${userMessage} ${currentSymptomState.primarySymptom || ''} ${currentSymptomState.associatedSymptoms?.join(' ') || ''}`
      );
      if (!updatedSymptomState.domain) {
        updatedSymptomState.domain = detectedDomain;
      }

      // Attempt LLM structured extraction if available
      try {
        if (llmService?.generateJsonExtraction) {
          extracted = await llmService.generateJsonExtraction(userMessage, currentSymptomState);
        } else {
          const prompt = await SYMPTOM_EXTRACTION_PROMPT.format({
            existingStateJson: JSON.stringify(currentSymptomState),
            userMessage,
          });
          if (llmService?.generateCompletion) {
            const rawRes = await llmService.generateCompletion({ messages: [{ role: 'user', content: prompt }] });
            const cleaned = (rawRes.content || '{}').replace(/```json|```/g, '').trim();
            extracted = JSON.parse(cleaned);
          }
        }
      } catch (err) {
        logger.debug('Structured LLM extraction fallback to clinical regex', { error: err.message });
      }

      // Regex / keyword fallbacks for primarySymptom, severity & duration
      if (!extracted.primarySymptom && symptomPriorityService?.normaliseSymptom) {
        const norm = symptomPriorityService.normaliseSymptom(userMessage);
        if (norm && norm !== 'default') {
          extracted.primarySymptom = norm;
        } else if (!updatedSymptomState.primarySymptom) {
          // Extract primary symptom from message keywords
          if (/stomach|abdomen|belly/i.test(userMessage)) extracted.primarySymptom = 'stomach pain';
          else if (/headache|head pain/i.test(userMessage)) extracted.primarySymptom = 'headache';
          else if (/fever|chills/i.test(userMessage)) extracted.primarySymptom = 'fever';
          else if (/cough/i.test(userMessage)) extracted.primarySymptom = 'cough';
          else if (/rash|itch/i.test(userMessage)) extracted.primarySymptom = 'skin rash';
          else if (/back pain/i.test(userMessage)) extracted.primarySymptom = 'back pain';
          else if (/chest/i.test(userMessage)) extracted.primarySymptom = 'chest discomfort';
        }
      }

      if (!extracted.severity) {
        const sevMatch = SEVERITY_REGEX.exec(userMessage);
        if (sevMatch) {
          extracted.severity = parseInt(sevMatch[1] || sevMatch[2], 10);
        } else if (/\bmild\b/i.test(userMessage)) {
          extracted.severity = 3;
        } else if (/\bmoderate\b/i.test(userMessage)) {
          extracted.severity = 5;
        } else if (/\bsevere\b/i.test(userMessage)) {
          extracted.severity = 8;
        } else if (/\bworst\b/i.test(userMessage)) {
          extracted.severity = 10;
        }
      }

      if (!extracted.duration) {
        const durMatch = DURATION_REGEX.exec(userMessage);
        if (durMatch) {
          extracted.duration = `${durMatch[1]} ${durMatch[2]}`;
        } else if (/\b(since morning|since this morning)\b/i.test(userMessage)) {
          extracted.duration = 'since morning';
        } else if (/\b(few hours|a few hours|couple hours)\b/i.test(userMessage)) {
          extracted.duration = 'a few hours';
        } else if (/\b(all day|today)\b/i.test(userMessage)) {
          extracted.duration = '1 day';
        }
      }

      // Domain-specific branching state capture
      const lowerMsg = userMessage.toLowerCase();
      if (!updatedSymptomState.answeredQuestionKeys) updatedSymptomState.answeredQuestionKeys = [];

      if (/diarrh|loose motion|watery stool/i.test(lowerMsg)) {
        updatedSymptomState.hasDiarrhea = true;
        updatedSymptomState.giBranchChosen = 'diarrhea';
        if (!updatedSymptomState.associatedSymptoms) updatedSymptomState.associatedSymptoms = [];
        if (!updatedSymptomState.associatedSymptoms.includes('diarrhea')) updatedSymptomState.associatedSymptoms.push('diarrhea');
      }
      if (/constipat|hard stool|cannot pass stool/i.test(lowerMsg)) {
        updatedSymptomState.hasConstipation = true;
        updatedSymptomState.giBranchChosen = 'constipation';
        if (!updatedSymptomState.associatedSymptoms) updatedSymptomState.associatedSymptoms = [];
        if (!updatedSymptomState.associatedSymptoms.includes('constipation')) updatedSymptomState.associatedSymptoms.push('constipation');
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
      if (/none of these|just pain|cramp/i.test(lowerMsg)) {
        updatedSymptomState.giBranchChosen = 'cramping';
      }

      // Check if answering prior branch questions
      let prevField = currentSymptomState.pendingField || state.nextQuestionEnvelope?.field || state.nextField;

      if (!prevField && Array.isArray(state.messages) && state.messages.length > 0) {
        for (let i = state.messages.length - 1; i >= 0; i--) {
          const m = state.messages[i];
          if (m.role === 'assistant') {
            if (m.meta?.nextField) { prevField = m.meta.nextField; break; }
            if (m.meta?.nextQuestionEnvelope?.field) { prevField = m.meta.nextQuestionEnvelope.field; break; }
            const c = (m.content || '').toLowerCase();
            if (c.includes('loose stool') || c.includes('appearance')) { prevField = 'stoolCharacteristics'; break; }
            if (c.includes('bowel movement') || c.includes('pass gas')) { prevField = 'bowelObstructionCheck'; break; }
            if (c.includes('burning sensation') && c.includes('worsen')) { prevField = 'acidityTiming'; break; }
            if (c.includes('vomited') || c.includes('keep water')) { prevField = 'vomitingRedFlags'; break; }
            if (c.includes('pain felt most intensely')) { prevField = 'crampingLocation'; break; }
            if (c.includes('fever') || c.includes('dizziness') || c.includes('dark / reduced urination')) { prevField = 'hydrationExposure'; break; }
            if (c.includes('street') || c.includes('outside food') || c.includes('taken any medicine')) { prevField = 'exposureAndMeds'; break; }
            if (c.includes('suddenly or gradually') || c.includes('thunderclap')) { prevField = 'headacheOnsetRedFlag'; break; }
            if (c.includes('stiff neck') || c.includes('light')) { prevField = 'neuroMeningealFlags'; break; }
            if (c.includes('body temperature') || c.includes('thermometer')) { prevField = 'temperatureReading'; break; }
            if (c.includes('dry') || c.includes('coughing up phlegm')) { prevField = 'coughType'; break; }
            if (c.includes('difficulty breathing') || c.includes('short of breath')) { prevField = 'respiratoryRedFlags'; break; }
            if (c.includes('rash look') || c.includes('itch intensely')) { prevField = 'rashAppearance'; break; }
            if (c.includes('accompanied by swelling') || c.includes('lip') || c.includes('throat')) { prevField = 'dermAnaphylaxisScreen'; break; }
            if (c.includes('burning') && (c.includes('urinat') || c.includes('pee'))) { prevField = 'urinaryBurningSeverity'; break; }
            if (c.includes('injury') || c.includes('twist') || c.includes('fall')) { prevField = 'mskInjuryMechanism'; break; }
            if (c.includes('past medical history') || c.includes('chronic conditions') || c.includes('similar episodes') || c.includes('in your life')) { prevField = 'patientHistoryCorrelation'; break; }
            if (c.includes('vitals') || c.includes('wearable') || c.includes('scheduled medicines') || c.includes('thermometer') || c.includes('relief pill')) { prevField = 'wearablesAndMedAdherence'; break; }
            if (c.includes('along with your')) { prevField = 'branch_selector'; break; }
          }
        }
      }

      if (prevField && !updatedSymptomState.answeredQuestionKeys.includes(prevField)) {
        updatedSymptomState.answeredQuestionKeys.push(prevField);
      }

      if (prevField === 'branch_selector') {
        updatedSymptomState.giBranchChosen = true;
      } else if (prevField === 'stoolCharacteristics') {
        updatedSymptomState.stoolCharacteristics = userMessage.trim();
      } else if (prevField === 'bowelObstructionCheck') {
        updatedSymptomState.bowelObstructionCheck = userMessage.trim();
      } else if (prevField === 'acidityTiming') {
        updatedSymptomState.acidityTiming = userMessage.trim();
      } else if (prevField === 'vomitingRedFlags') {
        updatedSymptomState.vomitingRedFlags = userMessage.trim();
      } else if (prevField === 'crampingLocation') {
        updatedSymptomState.crampingLocation = userMessage.trim();
      } else if (prevField === 'hydrationExposure') {
        updatedSymptomState.hydrationExposure = userMessage.trim();
      } else if (prevField === 'exposureAndMeds') {
        updatedSymptomState.exposureAndMeds = userMessage.trim();
      } else if (prevField === 'headacheOnsetRedFlag') {
        updatedSymptomState.headacheOnsetRedFlag = userMessage.trim();
        if (/thunderclap|explosive|worst/i.test(lowerMsg)) updatedSymptomState.onset = 'sudden thunderclap';
        else updatedSymptomState.onset = 'gradual';
      } else if (prevField === 'neuroMeningealFlags') {
        updatedSymptomState.neuroMeningealFlags = userMessage.trim();
      } else if (prevField === 'triggersAndMeds') {
        updatedSymptomState.triggersAndMeds = userMessage.trim();
      } else if (prevField === 'temperatureReading') {
        updatedSymptomState.temperatureReading = userMessage.trim();
      } else if (prevField === 'feverAssociatedFeatures') {
        updatedSymptomState.feverAssociatedFeatures = userMessage.trim();
      } else if (prevField === 'feverFocalSource') {
        updatedSymptomState.feverFocalSource = userMessage.trim();
      } else if (prevField === 'exposureAndAntipyretics') {
        updatedSymptomState.exposureAndAntipyretics = userMessage.trim();
      } else if (prevField === 'coughType') {
        updatedSymptomState.coughType = userMessage.trim();
      } else if (prevField === 'respiratoryRedFlags') {
        updatedSymptomState.respiratoryRedFlags = userMessage.trim();
      } else if (prevField === 'systemicSigns') {
        updatedSymptomState.systemicSigns = userMessage.trim();
      } else if (prevField === 'triggersAndSyrups') {
        updatedSymptomState.triggersAndSyrups = userMessage.trim();
      } else if (prevField === 'rashAppearance') {
        updatedSymptomState.rashAppearance = userMessage.trim();
      } else if (prevField === 'dermAnaphylaxisScreen') {
        updatedSymptomState.dermAnaphylaxisScreen = userMessage.trim();
      } else if (prevField === 'rashLocation') {
        updatedSymptomState.rashLocation = userMessage.trim();
      } else if (prevField === 'triggersAndCreams') {
        updatedSymptomState.triggersAndCreams = userMessage.trim();
      } else if (prevField === 'patientHistoryCorrelation') {
        updatedSymptomState.patientHistoryCorrelation = userMessage.trim();
      } else if (prevField === 'wearablesAndMedAdherence') {
        updatedSymptomState.wearablesAndMedAdherence = userMessage.trim();
      } else if (prevField) {
        updatedSymptomState[prevField] = userMessage.trim();
      }

      updatedSymptomState.turnCount = (currentSymptomState.turnCount || 0) + 1;

      // SOCRATES heuristic fallbacks
      if (!extracted.character) {
        if (/\b(throbbing|pulsating|pounding)\b/i.test(userMessage)) extracted.character = 'throbbing';
        else if (/\b(sharp|stabbing|knife-like)\b/i.test(userMessage)) extracted.character = 'sharp';
        else if (/\b(dull|aching|pressure|tightness|heavy)\b/i.test(userMessage)) extracted.character = 'dull pressure';
        else if (/\b(burning|hot|searing)\b/i.test(userMessage)) extracted.character = 'burning';
        else if (/\b(cramp|colicky|spasm)\b/i.test(userMessage)) extracted.character = 'cramping';
      }

      if (!extracted.onset) {
        if (/\b(not?\s+(?:sudden|abrupt)|gradual|slowly|over time|built up)\b/i.test(userMessage)) extracted.onset = 'gradual';
        else if (/\b(sudden|abrupt|out of nowhere|instant)\b/i.test(userMessage)) extracted.onset = 'sudden';
      }

      // Pertinent Negatives Extraction
      const pertinentNegatives = [...(currentSymptomState.pertinentNegatives || [])];
      const negativePatterns = [
        { regex: /\b(no|not having|don'?t have|haven'?t had|no sign of|without)\s+fever\b/i, label: 'denies fever' },
        { regex: /\b(no|not having|don'?t have|haven'?t had|without)\s+(vomit|vomiting)\b/i, label: 'denies vomiting' },
        { regex: /\b(no|not having|don'?t have|haven'?t had|without)\s+nausea\b/i, label: 'denies nausea' },
        { regex: /\b(no|not having|don'?t have|haven'?t had|without)\s+(chest pain|chest tightness|pressure in chest)\b/i, label: 'denies chest pain' },
        { regex: /\b(no|not having|don'?t have|haven'?t had|without)\s+(shortness of breath|breathlessness|breathing difficulty)\b/i, label: 'denies breathlessness' },
        { regex: /\b(no|doesn'?t|not)\s+(spread|radiat(e|ing)|travel)\b|\bstays? in (one|the same) spot\b/i, label: 'denies symptom radiation' },
        { regex: /\b(no|not having|don'?t have|haven'?t had|without)\s+(dizziness|lightheadedness|fainting)\b/i, label: 'denies dizziness' },
        { regex: /\b(no|not having|don'?t have|without)\s+(vision|visual)\s*(changes?|blur|disturbances?)\b/i, label: 'denies visual disturbances' },
        { regex: /\b(no|not having|don'?t have|without)\s+(neck stiffness|stiff neck)\b/i, label: 'denies neck stiffness' },
        { regex: /\b(no|not having|don'?t have|without)\s+(rash|rashes|itching)\b/i, label: 'denies rash' },
        { regex: /\b(no blood|no mucus|stool is normal color)\b/i, label: 'denies blood or mucus in stool' },
      ];

      for (const { regex, label } of negativePatterns) {
        if (regex.test(userMessage) && !pertinentNegatives.includes(label)) {
          pertinentNegatives.push(label);
        }
      }

      // Red Flags Detection
      const redFlags = [...(currentSymptomState.redFlags || [])];
      if (/\b(worst.*life|thunderclap|sudden explosion in head)\b/i.test(userMessage)) {
        if (!redFlags.includes('thunderclap_headache')) redFlags.push('thunderclap_headache');
      }
      if (/\b(cough(ing)?\s+blood|haemoptysis|hemoptysis)\b/i.test(userMessage)) {
        if (!redFlags.includes('hemoptysis')) redFlags.push('hemoptysis');
      }
      if (/\b(black\s+stool|blood in stool|vomiting blood|hematemesis)\b/i.test(userMessage)) {
        if (!redFlags.includes('gi_bleeding')) redFlags.push('gi_bleeding');
      }
      if (/\b(fainted|passed out|syncope|lost consciousness)\b/i.test(userMessage)) {
        if (!redFlags.includes('syncope')) redFlags.push('syncope');
      }
      if (/\b(cannot swallow saliva|drooling|cannot open mouth)\b/i.test(userMessage)) {
        if (!redFlags.includes('airway_compromise_trismus')) redFlags.push('airway_compromise_trismus');
      }
      if (/\b(swollen lips|swollen tongue|throat closing|stridor)\b/i.test(userMessage)) {
        if (!redFlags.includes('anaphylaxis_airway_risk')) redFlags.push('anaphylaxis_airway_risk');
      }

      // Merge newly extracted fields
      for (const [key, val] of Object.entries(extracted || {})) {
        if (val !== null && val !== undefined && val !== '') {
          updatedSymptomState[key] = val;
        }
      }

      updatedSymptomState.pertinentNegatives = pertinentNegatives;
      updatedSymptomState.redFlags = redFlags;

      // Contradiction detection
      const contradictions = [...(currentSymptomState.contradictions || [])];
      if (
        currentSymptomState.severity !== undefined &&
        extracted.severity !== undefined &&
        Math.abs(currentSymptomState.severity - extracted.severity) >= 4
      ) {
        contradictions.push(
          `Severity contradiction: previously reported ${currentSymptomState.severity}/10, currently reports ${extracted.severity}/10.`
        );
      }
      updatedSymptomState.contradictions = contradictions;
      
      // Increment turn count when user responds during active consultation
      if (currentSymptomState.primarySymptom || updatedSymptomState.primarySymptom) {
        updatedSymptomState.turnCount = (currentSymptomState.turnCount || 0) + 1;
      }

      // Dynamic completeness score calculation
      if (symptomPriorityService?.calculateCompletenessScore) {
        updatedSymptomState.completenessScore = symptomPriorityService.calculateCompletenessScore(updatedSymptomState);
      }

      // Persist merged symptom state
      await encounterRepo?.upsertSymptomState?.(encounterId, patientId, updatedSymptomState).catch(() => {});
    }

    // Determine the next clinical question envelope
    const nextQuestionEnvelope = symptomPriorityService?.getNextQuestionEnvelope?.(
      updatedSymptomState,
      userMessage
    ) || null;

    // Generate validated clinical symptom profile (Phase 5 schema)
    const clinicalProfile = ClinicalSymptomProfile.fromState(
      { symptomState: updatedSymptomState, assessmentComplete: state.assessmentComplete },
      state.patientContext || {}
    );

    return {
      intent,
      isSymptomIntent,
      symptomState: updatedSymptomState,
      nextQuestionEnvelope,
      clinicalProfile: clinicalProfile.toJSON(),
    };
  };
}
