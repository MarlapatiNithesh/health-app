import { logger } from '../../logger.js';
import { ClinicalDomainEngine, CLINICAL_DOMAINS } from '../../medibot/clinical/clinical-domain-engine.js';
import { detectMultilingualSymptom } from './language.js';

/**
 * SymptomPriorityService
 *
 * Implements complaint-specific clinical reasoning and adaptive questioning loops.
 * Dynamically branches based on primary complaint domain (GI, Neuro, Fever, Resp, etc.)
 * and prior user responses.
 */

const SYMPTOM_PRIORITY_TABLE = {
  chest_pain: ['radiation', 'associatedSymptoms', 'severity', 'character', 'onset', 'aggravatingFactors', 'relievingFactors', 'duration', 'location'],
  headache: ['onset', 'associatedSymptoms', 'character', 'severity', 'location', 'duration', 'aggravatingFactors', 'relievingFactors'],
  abdominal_pain: ['associatedSymptoms', 'character', 'duration', 'severity', 'location', 'onset', 'aggravatingFactors', 'relievingFactors'],
  back_pain: ['location', 'radiation', 'severity', 'onset', 'character', 'aggravatingFactors', 'relievingFactors', 'associatedSymptoms', 'duration'],
  breathlessness: ['onset', 'severity', 'associatedSymptoms', 'aggravatingFactors', 'relievingFactors', 'character', 'duration'],
  fever: ['severity', 'duration', 'associatedSymptoms', 'onset', 'character', 'location'],
  cough: ['character', 'associatedSymptoms', 'duration', 'onset', 'aggravatingFactors', 'relievingFactors', 'severity'],
  dizziness: ['character', 'onset', 'associatedSymptoms', 'duration', 'aggravatingFactors', 'relievingFactors', 'severity'],
  joint_pain: ['location', 'onset', 'character', 'severity', 'duration', 'associatedSymptoms'],
  hypoglycemia: ['associatedSymptoms', 'onset', 'severity', 'relievingFactors', 'duration'],
  hyperglycemia: ['associatedSymptoms', 'onset', 'severity', 'duration'],
  diabetic_neuropathy: ['location', 'character', 'severity', 'onset', 'duration', 'associatedSymptoms'],
  default: ['associatedSymptoms', 'character', 'severity', 'duration', 'onset'],
};

const SYMPTOM_KEYWORD_MAP = [
  { key: 'chest_pain',     patterns: ['chest pain', 'chest ache', 'chest tight', 'chest pressure', 'heart', 'cardiac', 'सीने में दर्द', 'ఛాతీ నొప్పి', 'seene mein dard'] },
  { key: 'headache',       patterns: ['headache', 'head pain', 'migraine', 'head ache', 'head hurts', 'skull', 'सिरदर्द', 'सर दर्द', 'తలనొప్పి', 'sar dard', 'sir dard', 'sirdard', 'talanoppi', 'talai vali'] },
  { key: 'abdominal_pain', patterns: ['stomach', 'abdomen', 'abdominal', 'belly', 'tummy', 'gut', 'bowel', 'diarrhea', 'loose motion', 'acidity', 'constipat', 'पेट दर्द', 'कब्ज', 'दस्त', 'కడుపు నొప్పి', 'pet dard', 'kadupu noppi'] },
  { key: 'back_pain',      patterns: ['back pain', 'backache', 'lumbar', 'spine', 'back ache', 'back hurts', 'कमर दर्द', 'పీఠం నొప్పి', 'నడుము నొప్పి', 'kamar dard', 'nadumu noppi'] },
  { key: 'breathlessness', patterns: ['breath', 'breathless', 'dyspnea', 'shortness', 'wheeze', 'asthma', 'सांस', 'శ్వాస'] },
  { key: 'fever',          patterns: ['fever', 'temperature', 'febrile', 'chills', 'rigor', 'बुखार', 'జ్వరం', 'காய்ச்சல்', 'ಜ್ವರ', 'പനി', 'bukhar', 'bukhaar', 'jwaram', 'kaichal', 'jvara', 'pani'] },
  { key: 'cough',          patterns: ['cough', 'coughing', 'खांसी', 'दग्गु', 'దగ్గు', 'khansi', 'daggu', 'irumal'] },
  { key: 'dizziness',      patterns: ['dizzy', 'dizziness', 'vertigo', 'lightheaded', 'faint', 'spinning', 'चक्कर', 'తలతిరగడం', 'chakkar'] },
  { key: 'joint_pain',     patterns: ['joint', 'knee', 'hip', 'shoulder', 'wrist', 'ankle', 'arthritis', 'rheumat', 'जोड़ों', 'కీళ్ల నొప్పి'] },
  { key: 'hypoglycemia',   patterns: ['shaking', 'sweating', 'hypo', 'low blood sugar', 'low sugar', 'confused', 'faint'] },
  { key: 'hyperglycemia',  patterns: ['thirsty', 'thirst', 'urination', 'peeing a lot', 'high blood sugar', 'high sugar', 'blurry vision', 'blurred vision'] },
  { key: 'diabetic_neuropathy', patterns: ['tingling', 'numb', 'numbness', 'burning feet', 'foot pain', 'pins and needles'] },
];

export const FIELD_LABELS = {
  primarySymptom:     'the main symptom the patient is experiencing',
  severity:           'how severe the symptom is (0 = none, 10 = worst imaginable)',
  duration:           'how long the symptom has been present',
  onset:              'how the symptom started (sudden or gradual)',
  character:          'what the symptom feels like (e.g. sharp, dull, throbbing, pressure)',
  location:           'exactly where in the body the symptom is felt',
  radiation:          'whether the symptom spreads or radiates to another area',
  aggravatingFactors: 'anything that makes the symptom worse',
  relievingFactors:   'anything that makes the symptom better',
  associatedSymptoms: 'any other symptoms occurring alongside the main one',
};

export class SymptomPriorityService {
  normaliseSymptom(symptomName = '') {
    if (!symptomName) return 'default';
    const lower = symptomName.toLowerCase().trim();
    for (const { key, patterns } of SYMPTOM_KEYWORD_MAP) {
      if (patterns.some((p) => lower.includes(p))) return key;
    }
    const multi = detectMultilingualSymptom(symptomName);
    if (multi) {
      for (const { key, patterns } of SYMPTOM_KEYWORD_MAP) {
        if (patterns.some((p) => multi.includes(p) || p.includes(multi))) return key;
      }
      if (multi === 'stomach pain') return 'abdominal_pain';
    }
    return 'default';
  }

  getPriorityList(symptomName) {
    const key = this.normaliseSymptom(symptomName);
    return SYMPTOM_PRIORITY_TABLE[key] || SYMPTOM_PRIORITY_TABLE.default;
  }

  /**
   * Determine the next structured clinical question envelope using complaint-specific branching.
   * Returns { question, question_type, options, allow_multiple, allow_custom_response, is_final_question, field, clinicalRationale, step, totalSteps }
   */
  getNextQuestionEnvelope(symptomState = {}, userMessage = '', patientContext = {}) {
    if (!symptomState.primarySymptom) {
      return {
        field: 'primarySymptom',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Establishes the chief complaint to initiate targeted clinical pathway.',
        question: 'What is the primary health concern or symptom that prompted your consultation today?',
        question_type: 'single_choice',
        options: [
          'Stomach pain, acidity, or loose motions',
          'Headache or head pressure',
          'Fever, chills, or body aches',
          'Cough, cold, or breathing discomfort',
          'Skin rash, allergy, or itching',
          'Back or joint discomfort',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    const domain = symptomState.domain || ClinicalDomainEngine.detectDomain(
      `${symptomState.primarySymptom} ${userMessage} ${symptomState.associatedSymptoms?.join(' ') || ''}`
    );

    const turnCount = symptomState.turnCount || 0;
    const domainQuestion = ClinicalDomainEngine.getNextClinicalQuestion({
      domain,
      symptomState,
      userMessage,
      turnCount,
      patientContext,
    });

    if (domainQuestion) {
      return domainQuestion;
    }

    return ClinicalDomainEngine.getGuidanceMenuEnvelope(symptomState.primarySymptom);
  }

  calculateCompletenessScore(symptomState = {}) {
    if (!symptomState.primarySymptom) return 0.0;

    const socratesFields = ['severity', 'duration', 'onset', 'character'];
    let filledCount = 0;
    for (const f of socratesFields) {
      const val = symptomState[f] || symptomState.socrates?.[f];
      if (val !== null && val !== undefined && val !== '' && !(Array.isArray(val) && val.length === 0)) {
        filledCount++;
      }
    }
    const wSocrates = (filledCount / socratesFields.length) * 0.35;

    const hasAssoc = (Array.isArray(symptomState.associatedSymptoms) && symptomState.associatedSymptoms.length > 0) ||
      (Array.isArray(symptomState.symptoms) && Object.keys(symptomState.symptoms).length > 1) ||
      Boolean(symptomState.stoolCharacteristics || symptomState.temperatureReading || symptomState.coughType || symptomState.rashAppearance);
    const wAssociated = hasAssoc ? 0.30 : (symptomState.associatedAssessed ? 0.20 : 0.0);

    const negCount = (symptomState.pertinentNegatives || []).length;
    const wNegatives = negCount >= 2 ? 0.20 : (negCount === 1 ? 0.12 : 0.0);

    const redFlagAssessed = (symptomState.redFlags && symptomState.redFlags.length > 0) ||
      symptomState.redFlagsChecked === true ||
      Boolean(symptomState.headacheOnsetRedFlag || symptomState.neuroMeningealFlags || symptomState.cardiacAcsScreen || symptomState.dermAnaphylaxisScreen);
    const wRedFlags = redFlagAssessed ? 0.15 : 0.05;

    return Number(Math.min(1.0, wSocrates + wAssociated + wNegatives + wRedFlags).toFixed(2));
  }

  isAssessmentComplete(symptomState = {}) {
    if (!symptomState.primarySymptom) return false;

    // Immediate stop on red flag
    if (Array.isArray(symptomState.redFlags) && symptomState.redFlags.length > 0) {
      return true;
    }

    // Require at least 7-8 inquiry rounds to collect adequate depth
    const turns = symptomState.turnCount || 0;
    if (turns < 7) {
      return false;
    }

    if (turns >= 8) {
      return true;
    }

    const envelope = this.getNextQuestionEnvelope(symptomState);
    if (!envelope || envelope.is_final_question) {
      return true;
    }

    const score = this.calculateCompletenessScore(symptomState);
    return score >= 0.85;
  }

  getNextField(symptomState = {}, userMessage = '') {
    if (!symptomState.primarySymptom) return 'primarySymptom';
    if (this.isAssessmentComplete(symptomState)) return null;
    const envelope = this.getNextQuestionEnvelope(symptomState, userMessage);
    if (!envelope || envelope.is_final_question) return null;
    return envelope?.field || null;
  }

  isMinimumComplete(symptomState = {}) {
    return this.isAssessmentComplete(symptomState);
  }

  isFullyComplete(symptomState = {}) {
    return this.isAssessmentComplete(symptomState);
  }

  buildSymptomAssessmentBlock(symptomState = {}, userMessage = '') {
    if (!symptomState || Object.keys(symptomState).length === 0) return '';

    const envelope = this.getNextQuestionEnvelope(symptomState, userMessage);
    const completenessScore = this.calculateCompletenessScore(symptomState);
    const turnCount = symptomState.turnCount || 0;
    const isComplete = this.isAssessmentComplete(symptomState);

    const lines = [
      '════════════════════════════════════════════════════════════════════════════════',
      'ACTIVE CLINICAL SYMPTOM INQUIRY (Dynamic Multi-Turn Adaptive Loop)',
      `Primary Complaint: ${symptomState.primarySymptom || 'Not yet determined'}`,
      `Clinical Domain: ${(symptomState.domain || 'General').toUpperCase()}`,
      `Progress: Turn ${turnCount}/8 | Diagnostic Completeness: ${(completenessScore * 100).toFixed(0)}%`,
    ];

    if (envelope && !isComplete) {
      lines.push(
        '',
        `QUESTION TO ASK: "${envelope.question}"`,
        `Clinical Objective: ${envelope.clinicalRationale}`,
        '',
        'STRICT CONCISE INSTRUCTION FOR THIS TURN:',
        '1. Keep your reply VERY CONCISE (maximum 2 sentences).',
        '2. Sentence 1: Acknowledge what the patient said with warm bedside empathy.',
        '3. Sentence 2: Ask the exact clinical question: "' + envelope.question + '".',
        '4. DO NOT write markdown headers (no "🎯 Primary Focus", no "### Follow-up & Feedback Questions").',
        '5. DO NOT list bullet point choices in the text (the mobile UI chips will show the options).',
        '6. DO NOT prescribe or suggest medications yet.',
      );
    } else {
      lines.push(
        '',
        'STATUS: Diagnostic inquiry complete.',
        'INSTRUCTION: Warmly state in 1-2 concise sentences that you have gathered the key details, and ask whether they would like to review approved Indian medications, home remedies, or a doctor consultation dossier.',
      );
    }

    lines.push('════════════════════════════════════════════════════════════════════════════════');
    return lines.join('\n');
  }

  isSymptomReport(text = '') {
    const lower = String(text || '').toLowerCase();
    const symptomKeywords = [
      'pain', 'ache', 'hurt', 'fever', 'cough', 'breathless', 'dizzy',
      'nausea', 'vomit', 'swelling', 'rash', 'bleeding', 'chest', 'headache',
      'migraine', 'fatigue', 'tired', 'weak', 'palpitation', 'shortness',
      'sore', 'discharge', 'itching', 'burning', 'cramp', 'spasm', 'loose motion',
      'diarrhea', 'constipation', 'acidity', 'gas',
      // Hindi / Telugu / Tamil / Kannada / Malayalam / Hinglish symptom words
      'dard', 'bukhar', 'bukhaar', 'khansi', 'chakkar', 'talanoppi', 'jwaram', 'daggu', 'noppi', 'kaichal', 'thalaivali', 'jvara', 'talenovu', 'pani', 'thalavedana',
      'दर्द', 'बुखार', 'खांसी', 'चक्कर', 'सिरदर्द', 'తలనొప్పి', 'జ్వరం', 'దగ్గు', 'కడుపు నొప్పి', 'నొప్పి', 'காய்ச்சல்', 'தலைவலி', 'ಜ್ವರ', 'ತಲೆನೋವು', 'പനി', 'തലവേദന',
    ];
    return symptomKeywords.some((kw) => lower.includes(kw));
  }

  assessRisk(symptomState = {}, patientContext = {}) {
    const rules = [];
    let riskLevel = 'low';

    const s = symptomState;
    const conditions = (patientContext.activeConditions || []).map((c) => (c.name || '').toLowerCase());

    if ((s.primarySymptom || '').toLowerCase().includes('chest')) {
      if (s.radiation && /arm|jaw|shoulder|back/i.test(String(s.radiation))) {
        riskLevel = 'high';
        rules.push('chest_pain_with_radiation — possible ACS');
      }
      if (s.associatedSymptoms && Array.isArray(s.associatedSymptoms) &&
          s.associatedSymptoms.some((sym) => /breath|sweat|nausea/i.test(sym))) {
        riskLevel = 'high';
        rules.push('chest_pain_with_systemic_symptoms — possible ACS');
      }
    }

    if ((s.primarySymptom || '').toLowerCase().includes('head')) {
      if (s.onset && /sudden|thunder|worst.*life/i.test(String(s.onset))) {
        riskLevel = 'high';
        rules.push('sudden_onset_headache — exclude SAH');
      }
      if (s.associatedSymptoms && Array.isArray(s.associatedSymptoms) &&
          s.associatedSymptoms.some((sym) => /vision|speech|weakness|numb|neck.*stiff/i.test(sym))) {
        if (riskLevel !== 'high') riskLevel = 'medium';
        rules.push('headache_with_neurological_signs — clinical evaluation required');
      }
    }

    if (s.redFlags && s.redFlags.length > 0) {
      riskLevel = 'high';
      rules.push(...s.redFlags.map(rf => `red_flag_alert: ${rf}`));
    }

    const sev = Number(s.severity);
    if (sev >= 9) {
      if (riskLevel !== 'high') riskLevel = 'medium';
      rules.push(`very_high_severity_${sev} — clinical evaluation warranted`);
    }

    if (conditions.some((c) => /diabet/i.test(c))) {
      if ((s.primarySymptom || '').toLowerCase().includes('chest')) {
        rules.push('diabetic_patient_with_chest_pain — atypical presentation possible');
        riskLevel = 'high';
      }
      if (/shak|sweat|sugar|hypo|dizzy/i.test(String(s.primarySymptom)) || this.normaliseSymptom(s.primarySymptom) === 'hypoglycemia') {
        if (s.associatedSymptoms && Array.isArray(s.associatedSymptoms) && s.associatedSymptoms.some(sym => /confus|faint|pass/i.test(sym))) {
          rules.push('severe_hypoglycemia_with_cns_symptoms — immediate medical attention required');
          riskLevel = 'high';
        } else if (riskLevel !== 'high') {
          riskLevel = 'medium';
          rules.push('symptomatic_hypoglycemia_in_diabetic — fast-acting carbs protocol');
        }
      }
    }

    const summary = riskLevel === 'high'
      ? 'High clinical risk detected. Immediate medical evaluation or emergency consultation recommended.'
      : riskLevel === 'medium'
      ? 'Moderate clinical risk. In-person medical review advised if symptoms persist.'
      : 'Low clinical risk. Safe for guided supportive care and authorized OTC monitoring.';

    return {
      riskLevel,
      triggeredRules: rules,
      summary,
    };
  }
}

export default SymptomPriorityService;
