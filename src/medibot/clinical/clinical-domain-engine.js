/**
 * MediBot Clinical Domain Reasoning Engine
 *
 * Implements complaint-specific clinical reasoning trees and dynamic inquiry branching
 * across 12 distinct clinical domains:
 *  1. Gastrointestinal (GI)
 *  2. Neurological (Headache / Migraine)
 *  3. Respiratory (Cough / Dyspnea)
 *  4. Dermatological (Rash / Lesions)
 *  5. Musculoskeletal (Back / Joint pain)
 *  6. Cardiovascular (Chest discomfort / Palpitations)
 *  7. Urinary (Dysuria / Flank pain)
 *  8. ENT (Sore throat / Earache)
 *  9. General Infections & Fever
 * 10. Eye (Redness / Vision change)
 * 11. Allergic (Urticaria / Anaphylaxis screen)
 * 12. General / Metabolic (Fatigue / Polyuria)
 *
 * Each domain has 4 structured, depth-graded inquiry steps:
 *  Step 1: Primary Branch & Cardinal Feature Selector (unique choices)
 *  Step 2: Branch Specifics, Timeline & Severity (unique choices)
 *  Step 3: Red Flags, Complications & Systemic Signs (unique choices)
 *  Step 4: Exposures, Triggers & Prior Medications Tried (unique choices)
 *  Step 5: Completion Gate -> Clinical Guidance Menu (Medicines, Home Remedies, Doctor Dossier)
 */

import { logger } from '../../logger.js';

export const CLINICAL_DOMAINS = {
  GI: 'gastrointestinal',
  NEURO: 'neurological',
  RESPIRATORY: 'respiratory',
  DERMATOLOGY: 'dermatological',
  MSK: 'musculoskeletal',
  CARDIO: 'cardiovascular',
  URINARY: 'urinary',
  ENT: 'ent',
  FEVER: 'fever_infection',
  EYE: 'ophthalmology',
  ALLERGY: 'allergic',
  METABOLIC: 'metabolic_general',
};

const DOMAIN_KEYWORD_PATTERNS = [
  {
    domain: CLINICAL_DOMAINS.GI,
    patterns: [
      'stomach', 'abdomen', 'abdominal', 'belly', 'tummy', 'gut', 'diarrhea', 'diarrhoea',
      'loose motion', 'motions', 'constipation', 'vomit', 'vomiting', 'nausea', 'acidity',
      'gas', 'bloating', 'heartburn', 'gerd', 'sour burp', 'indigestion', 'cramp in stomach',
    ],
  },
  {
    domain: CLINICAL_DOMAINS.NEURO,
    patterns: [
      'headache', 'head ache', 'head hurts', 'migraine', 'temple pain', 'forehead pain',
      'back of head', 'thunderclap', 'throbbing head', 'dizzy', 'dizziness', 'vertigo',
      'lightheaded', 'faint', 'spinning head',
    ],
  },
  {
    domain: CLINICAL_DOMAINS.FEVER,
    patterns: [
      'fever', 'temperature', 'febrile', 'chills', 'rigor', 'shivering', 'pyrexia',
      'body ache', 'viral fever', 'high temperature',
    ],
  },
  {
    domain: CLINICAL_DOMAINS.RESPIRATORY,
    patterns: [
      'cough', 'coughing', 'sputum', 'phlegm', 'shortness of breath', 'breathless',
      'breathing difficulty', 'dyspnea', 'wheezing', 'wheeze', 'asthma', 'chest congestion',
    ],
  },
  {
    domain: CLINICAL_DOMAINS.CARDIO,
    patterns: [
      'chest pain', 'chest tight', 'chest pressure', 'chest ache', 'palpitations',
      'racing heart', 'fluttering heart', 'heart', 'cardiac',
    ],
  },
  {
    domain: CLINICAL_DOMAINS.DERMATOLOGY,
    patterns: [
      'rash', 'itching', 'itchy', 'hives', 'welts', 'skin breakout', 'red spots',
      'eczema', 'skin peeling', 'boil', 'blister',
    ],
  },
  {
    domain: CLINICAL_DOMAINS.MSK,
    patterns: [
      'back pain', 'backache', 'lumbar', 'sciatica', 'joint pain', 'knee pain',
      'hip pain', 'shoulder pain', 'wrist pain', 'ankle pain', 'neck pain', 'muscle pain',
    ],
  },
  {
    domain: CLINICAL_DOMAINS.URINARY,
    patterns: [
      'urine', 'urination', 'burning pee', 'dysuria', 'frequent urination', 'peeing often',
      'blood in urine', 'hematuria', 'flank pain', 'kidney pain',
    ],
  },
  {
    domain: CLINICAL_DOMAINS.ENT,
    patterns: [
      'sore throat', 'throat pain', 'throat irritation', 'ear pain', 'earache',
      'runny nose', 'nasal congestion', 'blocked nose', 'sinus', 'tonsil',
    ],
  },
  {
    domain: CLINICAL_DOMAINS.EYE,
    patterns: [
      'eye pain', 'red eye', 'eye redness', 'eye irritation', 'blurry eye', 'gritty eye',
      'watery eye', 'eye discharge', 'photophobia',
    ],
  },
  {
    domain: CLINICAL_DOMAINS.ALLERGY,
    patterns: [
      'allergy', 'allergic', 'swollen lips', 'swollen face', 'sneezing', 'food allergy',
      'pollen', 'dust allergy',
    ],
  },
  {
    domain: CLINICAL_DOMAINS.METABOLIC,
    patterns: [
      'sugar', 'glucose', 'shaking', 'sweating', 'hypo', 'thirsty', 'fatigue',
      'weakness', 'tiredness', 'weight loss',
    ],
  },
];

export class ClinicalDomainEngine {
  static detectDomain(text = '') {
    if (!text || typeof text !== 'string') return CLINICAL_DOMAINS.METABOLIC;
    const lower = text.toLowerCase();
    for (const item of DOMAIN_KEYWORD_PATTERNS) {
      if (item.patterns.some((p) => lower.includes(p))) {
        return item.domain;
      }
    }
    return CLINICAL_DOMAINS.METABOLIC;
  }

  static getNextClinicalQuestion({ domain, symptomState = {}, userMessage = '', turnCount = 0, patientContext = {} }) {
    const historyText = [
      symptomState.primarySymptom || '',
      symptomState.character || '',
      symptomState.associatedSymptoms?.join(' ') || '',
      userMessage || '',
    ].join(' ').toLowerCase();

    // Check if assessment reached completion (at least 8 questions answered)
    const questionsAnswered = (symptomState.answeredQuestionKeys || []).length;
    if (turnCount >= 8 || questionsAnswered >= 8) {
      return this.getGuidanceMenuEnvelope(symptomState.primarySymptom || 'symptoms');
    }

    let domainQuestion = null;
    switch (domain) {
      case CLINICAL_DOMAINS.GI:
        domainQuestion = this.getGiBranchQuestion(symptomState, historyText, turnCount, patientContext);
        break;
      case CLINICAL_DOMAINS.NEURO:
        domainQuestion = this.getNeuroBranchQuestion(symptomState, historyText, turnCount, patientContext);
        break;
      case CLINICAL_DOMAINS.FEVER:
        domainQuestion = this.getFeverBranchQuestion(symptomState, historyText, turnCount, patientContext);
        break;
      case CLINICAL_DOMAINS.RESPIRATORY:
        domainQuestion = this.getRespiratoryBranchQuestion(symptomState, historyText, turnCount, patientContext);
        break;
      case CLINICAL_DOMAINS.DERMATOLOGY:
        domainQuestion = this.getDermBranchQuestion(symptomState, historyText, turnCount, patientContext);
        break;
      case CLINICAL_DOMAINS.CARDIO:
        domainQuestion = this.getCardioBranchQuestion(symptomState, historyText, turnCount, patientContext);
        break;
      case CLINICAL_DOMAINS.MSK:
        domainQuestion = this.getMskBranchQuestion(symptomState, historyText, turnCount, patientContext);
        break;
      case CLINICAL_DOMAINS.URINARY:
        domainQuestion = this.getUrinaryBranchQuestion(symptomState, historyText, turnCount, patientContext);
        break;
      case CLINICAL_DOMAINS.ENT:
        domainQuestion = this.getEntBranchQuestion(symptomState, historyText, turnCount, patientContext);
        break;
      case CLINICAL_DOMAINS.EYE:
        domainQuestion = this.getEyeBranchQuestion(symptomState, historyText, turnCount, patientContext);
        break;
      case CLINICAL_DOMAINS.ALLERGY:
        domainQuestion = this.getAllergyBranchQuestion(symptomState, historyText, turnCount, patientContext);
        break;
      default:
        domainQuestion = this.getGeneralBranchQuestion(symptomState, historyText, turnCount, patientContext);
        break;
    }

    // If domain-specific questions reached their end, seamlessly conduct Step 7 (Patient 360 History) and Step 8 (Wearables/Vitals/Meds)
    if (!domainQuestion || domainQuestion.is_final_question) {
      if (!symptomState.patientHistoryCorrelation) {
        return this.getPatientHistoryQuestion(symptomState, patientContext, 8);
      }
      if (!symptomState.wearablesAndMedAdherence) {
        return this.getWearablesAndVitalsQuestion(symptomState, patientContext, 8);
      }
      return this.getGuidanceMenuEnvelope(symptomState.primarySymptom || 'symptoms');
    }

    return domainQuestion;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // STEP 7: PATIENT 360 & MEDICAL HISTORY INTEGRATION
  // ─────────────────────────────────────────────────────────────────────────────
  static getPatientHistoryQuestion(state, patientContext = {}, totalSteps = 8) {
    const conditions = (patientContext.activeConditions || [])
      .map((c) => c.name || c.conditionName)
      .filter((n) => n && !/demo/i.test(n));
    
    let condRef = '';
    if (conditions.length > 0) {
      condRef = ` (such as your documented history of ${conditions.slice(0, 2).join(' or ')})`;
    }

    return {
      field: 'patientHistoryCorrelation',
      step: 7,
      totalSteps,
      clinicalRationale: 'Correlates acute symptoms with chronic comorbidities, prior similar episodes, or genetic/familial patterns from Patient 360.',
      question: `Do you have any past medical history${condRef}, previous similar episodes in your life, or family history of these symptoms?`,
      question_type: 'single_choice',
      options: [
        'I have known chronic conditions (e.g. Diabetes, Blood Pressure, Acidity) under active treatment',
        'I have experienced similar episodes in the past that resolved on their own or with medication',
        'This is the very first time in my life I am experiencing an episode like this',
        'Family member has history of related conditions (e.g. migraines, heart disease, or digestive problems)',
      ],
      allow_multiple: false,
      allow_custom_response: true,
      is_final_question: false,
    };
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // STEP 8: WEARABLES, TELEMETRY & MEDICATION ADHERENCE INTEGRATION
  // ─────────────────────────────────────────────────────────────────────────────
  static getWearablesAndVitalsQuestion(state, patientContext = {}, totalSteps = 8) {
    const vitals = patientContext.recentVitals || {};
    let vitalsRef = '';
    if (vitals.bloodPressure || vitals.heartRate || vitals.spo2) {
      const parts = [];
      if (vitals.bloodPressure) parts.push(`BP: ${vitals.bloodPressure}`);
      if (vitals.heartRate) parts.push(`HR: ${vitals.heartRate} bpm`);
      if (parts.length > 0) vitalsRef = ` (Recent telemetry shows ${parts.join(', ')})`;
    }

    return {
      field: 'wearablesAndMedAdherence',
      step: 8,
      totalSteps,
      clinicalRationale: 'Evaluates hemodynamic and telemetry stability (pulse, BP, SpO2, temperature) and current medication adherence.',
      question: `Have you checked your vitals today${vitalsRef} (wearable heart rate tracker, blood pressure cuff, or thermometer) and have you taken all your regular scheduled medicines or any relief pill today?`,
      question_type: 'single_choice',
      options: [
        'Wearable pulse / heart rate is resting comfortably (<85 bpm), blood pressure is stable, no fever',
        'Wearable indicates elevated resting heart rate (>95-100 bpm) or noticing palpitations',
        'Checked temperature with a thermometer: mild to high fever present (>100°F / 37.8°C)',
        'I missed or delayed one of my regular prescribed morning/evening doses today',
        'Already took an over-the-counter pill (e.g. Paracetamol / antacid) with minimal or no relief',
      ],
      allow_multiple: false,
      allow_custom_response: true,
      is_final_question: false,
    };
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // COMPLETION GATE: CLINICAL GUIDANCE MENU
  // ─────────────────────────────────────────────────────────────────────────────
  static getGuidanceMenuEnvelope(primarySymptom = 'symptoms') {
    return {
      field: 'guidance_menu',
      step: 8,
      totalSteps: 8,
      clinicalRationale: 'Diagnostic assessment complete. Patient selects preferred guidance category.',
      question: `I have gathered sufficient clinical details regarding your ${primarySymptom} across 8 diagnostic checkpoints. Which guidance would you like to review?`,
      question_type: 'single_choice',
      options: [
        '💊 Recommend approved Indian medications (with Jan Aushadhi ₹)',
        '🍵 Recommend home remedies & household measures',
        '🌿 Authentic classical Ayurvedic care (AYUSH)',
        '🩺 Doctor consultation dossier (Schedule H)',
        '⚠️ When to seek emergency care',
      ],
      allow_multiple: false,
      allow_custom_response: true,
      is_final_question: true,
    };
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 1. GASTROINTESTINAL BRANCHING (4 Deep Steps)
  // ─────────────────────────────────────────────────────────────────────────────
  static getGiBranchQuestion(state, history, turn) {
    const hasDiarrhea = /diarrh|loose motion|watery stool|frequent stool/i.test(history) || state.hasDiarrhea;
    const hasConstipation = /constipat|hard stool|no bowel|can't poop|cannot pass stool/i.test(history) || state.hasConstipation;
    const hasAcidity = /acid|burning|reflux|gerd|heartburn|sour burp/i.test(history) || state.hasAcidity;
    const hasVomiting = /vomit|throwing up|emesis|puke/i.test(history) || state.hasVomiting;

    // STEP 1: Cardinal Branch Selector (Turn 0 or when no branch chosen)
    if (!state.giBranchChosen && !hasDiarrhea && !hasConstipation && !hasAcidity && !hasVomiting) {
      return {
        field: 'branch_selector',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Differentiates gastroenteritis, dyspepsia, obstruction, or colicky pain.',
        question: 'Have you experienced any of these along with your stomach discomfort?',
        question_type: 'single_choice',
        options: [
          'Loose motions or watery diarrhea',
          'Constipation or hard, infrequent stools',
          'Acidity, sour burps, or burning sensation',
          'Nausea or actual vomiting',
          'None of these (just pain / cramping)',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 2: Branch Specifics & Characterization
    if (!state.stoolCharacteristics && !state.bowelObstructionCheck && !state.acidityTiming && !state.vomitingRedFlags && !state.crampingLocation) {
      if (hasDiarrhea) {
        return {
          field: 'stoolCharacteristics',
          step: 2,
          totalSteps: 8,
          clinicalRationale: 'Screens for invasive/dysenteric pathogens (blood/mucus) and calculates volume dehydration risk.',
          question: 'How many times have you passed loose stool today, and what is its appearance?',
          question_type: 'single_choice',
          options: [
            '1 to 3 times, loose / semi-liquid',
            '4 to 6 times, purely watery',
            'More than 6 times, very frequent watery stools',
            'Noticeable mucus or red streaks in stool',
          ],
          allow_multiple: false,
          allow_custom_response: true,
          is_final_question: false,
        };
      }
      if (hasConstipation) {
        return {
          field: 'bowelObstructionCheck',
          step: 2,
          totalSteps: 8,
          clinicalRationale: 'Screens for acute intestinal obstruction (absence of flatus, severe distension).',
          question: 'How many days has it been since your last bowel movement, and can you pass gas (flatus)?',
          question_type: 'single_choice',
          options: [
            'Last stool was 2 to 3 days ago; passing gas normally',
            'More than 4 days ago; passing gas normally with hard pellets',
            'Cannot pass gas at all and stomach feels severely bloated / distended',
            'Passing small hard stools with painful straining and rectal soreness',
          ],
          allow_multiple: false,
          allow_custom_response: true,
          is_final_question: false,
        };
      }
      if (hasAcidity) {
        return {
          field: 'acidityTiming',
          step: 2,
          totalSteps: 8,
          clinicalRationale: 'Distinguishes peptic ulcer disease from GERD and esophageal reflux.',
          question: 'When does the burning sensation usually worsen, and does it travel up toward your chest?',
          question_type: 'single_choice',
          options: [
            'Worsens within 30-60 mins after heavy or spicy meals',
            'Worsens late at night when lying down flat in bed',
            'Constant retrosternal burning with sour acidic burps',
            'Hungry burning ache temporarily eased by food or cold milk',
          ],
          allow_multiple: false,
          allow_custom_response: true,
          is_final_question: false,
        };
      }
      if (hasVomiting) {
        return {
          field: 'vomitingRedFlags',
          step: 2,
          totalSteps: 8,
          clinicalRationale: 'Screens for upper GI bleeding (hematemesis) or high intestinal obstruction.',
          question: 'How many times have you vomited today, and can you keep water down?',
          question_type: 'single_choice',
          options: [
            'Vomited 1-2 times, able to sip water slowly',
            'Vomited 3-5 times, struggling to retain liquids',
            'Vomit contains dark green fluid or brownish flecks',
            'Only dry retching / nausea without throwing up',
          ],
          allow_multiple: false,
          allow_custom_response: true,
          is_final_question: false,
        };
      }
      // Cramping without bowel changes
      return {
        field: 'crampingLocation',
        step: 2,
        totalSteps: 8,
        clinicalRationale: 'Pinpoints quadrant localization (RUQ cholecystitis vs RLQ appendicitis vs diffuse colic).',
        question: 'Where in your stomach is the pain felt most intensely, and what does it feel like?',
        question_type: 'single_choice',
        options: [
          'Upper abdomen above the navel (dull or burning pressure)',
          'Lower right side of belly (sharp or tender to touch)',
          'Lower belly cramps across both sides (spasmodic)',
          'Diffuse cramping all over the abdomen',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 3: Red Flags, Hydration & Systemic Features
    if (!state.hydrationExposure && !state.systemicRedFlags) {
      return {
        field: 'hydrationExposure',
        step: 3,
        totalSteps: 8,
        clinicalRationale: 'Assesses hemodynamic volume status, orthostatic dizziness, and fever.',
        question: 'Are you experiencing any high fever, dizziness when standing up, or dark / reduced urination?',
        question_type: 'single_choice',
        options: [
          'No fever, normal urine color, feeling physically stable',
          'Feeling dizzy or lightheaded upon standing up',
          'Noticeably dark yellow urine and dry, sticky mouth',
          'High fever with shivering along with stomach discomfort',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 4: Food Exposures, Sick Contacts & Prior Treatments
    if (!state.exposureAndMeds) {
      return {
        field: 'exposureAndMeds',
        step: 4,
        totalSteps: 8,
        clinicalRationale: 'Identifies epidemiological foodborne source and prior medication response.',
        question: 'Did you recently eat street / outside food, are others ill, or have you taken any medicine for relief?',
        question_type: 'single_choice',
        options: [
          'Ate outside / street food in the last 24-48 hours',
          'Others in my family/group who ate the same food are also unwell',
          'Already took an antacid or painkiller (with minimal relief)',
          'Home-cooked food only, no sick contacts or medications yet',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 5: Radiation & Spatial Localization
    if (!state.giPainRadiation) {
      return {
        field: 'giPainRadiation',
        step: 5,
        totalSteps: 8,
        clinicalRationale: 'Pinpoints visceral vs. parietal peritoneal irritation and organ-specific radiation pathways.',
        question: 'Does the discomfort stay in one spot, or does it travel to your back, chest, or lower side?',
        question_type: 'single_choice',
        options: [
          'Stays strictly in the middle or upper stomach area',
          'Radiates straight through to my mid-back',
          'Shifts down toward the lower right side of my abdomen',
          'Spreads upward into my chest with an acidic burning sensation',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 6: Provocative & Relieving Factors
    if (!state.giTriggersRelief) {
      return {
        field: 'giTriggersRelief',
        step: 6,
        totalSteps: 8,
        clinicalRationale: 'Differentiates acid-peptic meal timing from visceral inflammatory aggravation.',
        question: 'How does eating food or resting affect the stomach discomfort?',
        question_type: 'single_choice',
        options: [
          'Eating food makes the pain or nausea noticeably worse',
          'Eating food or drinking cold milk temporarily soothes the burning',
          'Discomfort worsens when lying flat, especially at night',
          'Constant discomfort that is not affected by meals or posture',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // All 6 clinical rounds complete -> guidance menu
    return this.getGuidanceMenuEnvelope(state.primarySymptom || 'stomach pain');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 2. NEUROLOGICAL (HEADACHE) BRANCHING (4 Deep Steps)
  // ─────────────────────────────────────────────────────────────────────────────
  static getNeuroBranchQuestion(state, history, turn) {
    // STEP 1: Onset & SAH Thunderclap Red Flag
    if (!state.headacheOnsetRedFlag) {
      return {
        field: 'headacheOnsetRedFlag',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Screens for subarachnoid hemorrhage (SAH) thunderclap presentation peaking within 60 seconds.',
        question: 'Did your headache peak suddenly like an explosive thunderclap within seconds, or build up gradually?',
        question_type: 'single_choice',
        options: [
          'Built up gradually over several hours',
          'Sudden, explosive peak within 60 seconds (worst headache ever in my life)',
          'Slowly developed over 1 to 2 days',
          'Feels like my usual recurring tension / screen fatigue headache',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 2: Meningeal and Neurological Red Flags
    if (!state.neuroMeningealFlags) {
      return {
        field: 'neuroMeningealFlags',
        step: 2,
        totalSteps: 8,
        clinicalRationale: 'Screens for meningitis (fever, nuchal rigidity, photophobia) and intracranial focal deficits.',
        question: 'Do you have any neck stiffness, high fever, or sensitivity to bright light (photophobia)?',
        question_type: 'single_choice',
        options: [
          'No neck stiffness, no fever, normal light tolerance',
          'Painful stiff neck (cannot touch chin to chest) with fever',
          'Eyes hurt in bright light (photophobia) with nausea',
          'Visual blurriness, seeing flashing zig-zags or blind spots',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 3: Character & Location (Migraine vs Tension vs Sinus)
    if (!state.character) {
      return {
        field: 'character',
        step: 3,
        totalSteps: 8,
        clinicalRationale: 'Differentiates unilateral throbbing migraine from bilateral band-like tension headache.',
        question: 'Where is the pain located, and what is the physical sensation?',
        question_type: 'single_choice',
        options: [
          'One side only (unilateral), throbbing / pulsating pain with queasiness',
          'Tight band squeezing across forehead and both temples (dull ache)',
          'Deep facial throbbing and pressure behind eyes, forehead, and cheeks',
          'Sharp, piercing pain centered strictly around one eye with tearing',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 4: Triggers, Sleep, and Prior Pain Relievers
    if (!state.triggersAndMeds) {
      return {
        field: 'triggersAndMeds',
        step: 4,
        totalSteps: 8,
        clinicalRationale: 'Assesses sensory triggers, sleep deprivation, and analgesics consumed.',
        question: 'Did lack of sleep, screen glare, or stress trigger this, and have you taken any pain reliever?',
        question_type: 'single_choice',
        options: [
          'Triggered by screen glare, lack of sleep, or mental stress',
          'Triggered by missed meal, dehydration, or hot sun',
          'Already took Paracetamol (Dolo/Crocin) or Combiflam with partial relief',
          'Have not taken any medication yet',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 5: Focal Neurological Deficit Screening
    if (!state.neuroFocalDeficits) {
      return {
        field: 'neuroFocalDeficits',
        step: 5,
        totalSteps: 8,
        clinicalRationale: 'Screens for acute focal ischemia, transient ischemic attack (TIA), or acute structural lesion.',
        question: 'Are you experiencing any facial weakness, arm/leg numbness, speech difficulty, or loss of balance?',
        question_type: 'single_choice',
        options: [
          'No weakness, no numbness, speech and balance are completely normal',
          'Mild feeling of being unsteady or lightheaded, but strength is normal',
          'Tingling or pins-and-needles in one arm or around the face',
          'Noticeable weakness in one hand or difficulty speaking clearly',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 6: History & Prior Headache Recurrence
    if (!state.neuroPriorHistory) {
      return {
        field: 'neuroPriorHistory',
        step: 6,
        totalSteps: 8,
        clinicalRationale: 'Distinguishes primary recurring headache disorders from new-onset secondary headache etiology.',
        question: 'Have you had similar headaches before in your life, or is this pattern completely new?',
        question_type: 'single_choice',
        options: [
          'I have a known history of recurring migraines or tension headaches',
          'This is a completely new headache pattern I have never experienced before',
          'Occasional mild headaches from fatigue, but this one feels distinctly stronger',
          'Happens almost every day in the afternoon or evening after work',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    return this.getGuidanceMenuEnvelope(state.primarySymptom || 'headache');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 3. FEVER & INFECTIONS BRANCHING (4 Deep Steps)
  // ─────────────────────────────────────────────────────────────────────────────
  static getFeverBranchQuestion(state, history, turn) {
    // STEP 1: Measured Temperature & Duration
    if (!state.temperatureReading) {
      return {
        field: 'temperatureReading',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Quantifies pyrexia grade and establishes hyperacute vs prolonged febrile illness.',
        question: 'Have you measured your body temperature with a thermometer, and how many days has it lasted?',
        question_type: 'single_choice',
        options: [
          'Mild fever (99°F to 100.4°F) for 1-2 days',
          'Moderate fever (100.5°F to 102°F) for 2-3 days',
          'High fever (above 102°F / 39°C) for several days',
          'Feeling very hot and flushed (thermometer not available)',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 2: Chills, Rigors & Endemic Vector Features (Malaria / Dengue)
    if (!state.feverAssociatedFeatures) {
      return {
        field: 'feverAssociatedFeatures',
        step: 2,
        totalSteps: 8,
        clinicalRationale: 'Screens for vector-borne endemic illnesses (malaria rigors, dengue severe myalgia/rash).',
        question: 'Are you experiencing severe shivering with teeth-chattering (rigors), joint pain, or red skin spots?',
        question_type: 'single_choice',
        options: [
          'Severe teeth-chattering chills (rigors) followed by high fever spikes',
          'Intense body ache, joint pain, and pain behind eyes (Dengue warning)',
          'Cold-like symptoms: runny nose, sneezing, mild throat tickle',
          'Generalized warmth and mild fatigue, no severe shivering or rash',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 3: Localizing Focus (UTI, Chest, GI)
    if (!state.feverFocalSource) {
      return {
        field: 'feverFocalSource',
        step: 3,
        totalSteps: 8,
        clinicalRationale: 'Pinpoints focal infection (urinary dysuria, chest pneumonia, gastroenteritis).',
        question: 'Do you have any burning during urination, productive cough, or stomach cramps?',
        question_type: 'single_choice',
        options: [
          'Burning sensation or frequent urgency when urinating (UTI risk)',
          'Productive cough with yellow/green phlegm or chest pain',
          'Loose motions, nausea, or abdominal cramps',
          'None of these (no burning urine, no cough, no stomach upset)',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    // STEP 4: Mosquito Exposure, Monsoon Travel & Antipyretics
    if (!state.exposureAndAntipyretics) {
      return {
        field: 'exposureAndAntipyretics',
        step: 4,
        totalSteps: 8,
        clinicalRationale: 'Evaluates environmental vector exposure and antipyretic dosing.',
        question: 'Were you exposed to mosquitoes, waterlogged areas, or have you taken Paracetamol today?',
        question_type: 'single_choice',
        options: [
          'Frequent mosquito exposure / monsoon waterlogged area',
          'Recent travel out of town or consumed unboiled water outside',
          'Took Paracetamol (Dolo 650 / Crocin) with temporary fever drop',
          'No mosquito exposure, have not taken any fever medicine yet',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    return this.getGuidanceMenuEnvelope(state.primarySymptom || 'fever');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 4. RESPIRATORY (COUGH / BREATHLESSNESS) BRANCHING (4 Deep Steps)
  // ─────────────────────────────────────────────────────────────────────────────
  static getRespiratoryBranchQuestion(state, history, turn) {
    if (!state.coughType) {
      return {
        field: 'coughType',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Differentiates dry irritant cough from productive bacterial/viral bronchial secretion.',
        question: 'Is your cough dry and hacking, or are you coughing up phlegm (sputum)?',
        question_type: 'single_choice',
        options: [
          'Dry, tickly, hacking cough with no phlegm',
          'Productive cough with clear or whitish phlegm',
          'Productive cough with thick yellow or greenish phlegm',
          'Phlegm contains specks of blood or rust color',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    if (!state.respiratoryRedFlags) {
      return {
        field: 'respiratoryRedFlags',
        step: 2,
        totalSteps: 8,
        clinicalRationale: 'Screens for respiratory compromise (dyspnea, wheezing, pleurisy).',
        question: 'Are you experiencing any shortness of breath, wheezing, or chest tightness?',
        question_type: 'single_choice',
        options: [
          'No breathing trouble, breathing feels completely normal',
          'Mild chest tightness or wheezing when walking upstairs',
          'Short of breath even while resting or speaking full sentences',
          'Sharp chest pain when taking a deep breath (pleuritic pain)',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    if (!state.systemicSigns) {
      return {
        field: 'systemicSigns',
        step: 3,
        totalSteps: 8,
        clinicalRationale: 'Screens for pneumonia, tuberculosis, or nocturnal asthma.',
        question: 'Do you have high fever, night sweats, or worsening cough when lying flat?',
        question_type: 'single_choice',
        options: [
          'No fever or night sweats; cough is worse in cold morning air',
          'High fever with shivering and profound exhaustion',
          'Waking up at night coughing or feeling choked (lying flat worsens it)',
          'Prolonged cough lasting more than 3 weeks with weight loss',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    if (!state.triggersAndSyrups) {
      return {
        field: 'triggersAndSyrups',
        step: 4,
        totalSteps: 8,
        clinicalRationale: 'Identifies dust/allergen triggers and previous cough medication use.',
        question: 'Did dust, pollen, or smoke trigger this, and have you taken any cough syrup or inhaler?',
        question_type: 'single_choice',
        options: [
          'Triggered by dust, cold drinks, or seasonal weather change',
          'Exposure to vehicle exhaust, cigarette smoke, or fumes',
          'Already using an inhaler or cough syrup with some relief',
          'Have not taken any syrup or medication yet',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    return this.getGuidanceMenuEnvelope(state.primarySymptom || 'cough');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 5. DERMATOLOGICAL BRANCHING (4 Deep Steps)
  // ─────────────────────────────────────────────────────────────────────────────
  static getDermBranchQuestion(state, history, turn) {
    if (!state.rashAppearance) {
      return {
        field: 'rashAppearance',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Categorizes rash (urticaria vs contact dermatitis vs fungal vs viral exanthem).',
        question: 'What does the rash look like, and is it intensely itchy?',
        question_type: 'single_choice',
        options: [
          'Raised, red, itchy welts or hives that appear and disappear (Urticaria)',
          'Red, dry, scaly patch with severe itching (Eczema / Contact rash)',
          'Circular ring-like red lesion with clearer center (Fungal / Ringworm)',
          'Tiny red blisters or spreading painful warm redness (Cellulitis / Shingles)',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    if (!state.dermAnaphylaxisScreen) {
      return {
        field: 'dermAnaphylaxisScreen',
        step: 2,
        totalSteps: 8,
        clinicalRationale: 'Crucial screen for systemic anaphylaxis / angioedema.',
        question: 'Are you having any swelling of your lips, face, or tongue, or throat tightness?',
        question_type: 'single_choice',
        options: [
          'No swelling of lips/face, breathing is completely normal',
          'Noticeable swelling in lips, eyelids, or face',
          'Throat feels tight or hoarse with difficulty swallowing/breathing',
          'Started immediately after taking a new medication or insect sting',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    if (!state.rashLocation) {
      return {
        field: 'rashLocation',
        step: 3,
        totalSteps: 8,
        clinicalRationale: 'Traces dermatomal or anatomical distribution.',
        question: 'Where on your body is the rash located, and is it spreading?',
        question_type: 'single_choice',
        options: [
          'Limited to arms or hands only',
          'Mainly on legs, thighs, or groin folds',
          'Centered on chest, back, and stomach',
          'Widespread all over the entire body',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    if (!state.triggersAndCreams) {
      return {
        field: 'triggersAndCreams',
        step: 4,
        totalSteps: 8,
        clinicalRationale: 'Screens for topical triggers and prior creams applied.',
        question: 'Did you use a new soap, cosmetic, or detergent, and have you applied any lotion or cream?',
        question_type: 'single_choice',
        options: [
          'Used a new soap, lotion, detergent, or cosmetic recently',
          'Possible insect bite or contact with outdoor garden plants',
          'Applied Calamine lotion or coconut oil with temporary soothing',
          'Have not applied any creams or taken allergy tablets yet',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    return this.getGuidanceMenuEnvelope(state.primarySymptom || 'skin rash');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 6. CARDIOVASCULAR BRANCHING
  // ─────────────────────────────────────────────────────────────────────────────
  static getCardioBranchQuestion(state, history, turn) {
    if (!state.cardiacAcsScreen) {
      return {
        field: 'cardiacAcsScreen',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Immediate screen for acute coronary syndrome (ACS).',
        question: 'Does the chest discomfort feel like heavy squeezing pressure radiating to your left arm or jaw?',
        question_type: 'single_choice',
        options: [
          'Heavy crushing pressure radiating to left arm, neck, or jaw with cold sweat',
          'Sharp, stabbing pain that worsens when coughing or breathing deeply',
          'Burning retrosternal sensation related to meals or lying down',
          'Tender to touch over the chest wall ribs or muscles',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }
    return this.getGuidanceMenuEnvelope(state.primarySymptom || 'chest discomfort');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 7. MUSCULOSKELETAL BRANCHING
  // ─────────────────────────────────────────────────────────────────────────────
  static getMskBranchQuestion(state, history, turn) {
    if (!state.mskRedFlags) {
      return {
        field: 'mskRedFlags',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Screens for cauda equina syndrome, spinal fracture, or radiculopathy.',
        question: 'Did this pain start after heavy lifting or an injury, and do you have any numbness in your legs/groin?',
        question_type: 'single_choice',
        options: [
          'No numbness, no bladder issues; started after heavy lifting or poor posture',
          'Electric shooting pain running down the back of the leg past the knee (Sciatica)',
          'Loss of bladder or bowel control or numbness in the groin/saddle area',
          'Severe trauma or fall directly onto the back / joint',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }
    return this.getGuidanceMenuEnvelope(state.primarySymptom || 'back pain');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 8. URINARY BRANCHING
  // ─────────────────────────────────────────────────────────────────────────────
  static getUrinaryBranchQuestion(state, history, turn) {
    if (!state.urinaryPyelonephritisCheck) {
      return {
        field: 'urinaryPyelonephritisCheck',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Differentiates lower UTI (cystitis) from upper UTI (pyelonephritis).',
        question: 'Do you have high fever with shivering, back/flank pain, or visible blood in your urine?',
        question_type: 'single_choice',
        options: [
          'Burning and frequent urge to pee, but no fever or flank pain (Lower UTI)',
          'High fever with chills and severe ache in my lower back/flank (Pyelonephritis risk)',
          'Visible pink, red, or brownish blood in urine',
          'Sudden severe wave-like flank pain radiating to groin (Kidney stone risk)',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }
    return this.getGuidanceMenuEnvelope(state.primarySymptom || 'urinary discomfort');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 9. ENT BRANCHING
  // ─────────────────────────────────────────────────────────────────────────────
  static getEntBranchQuestion(state, history, turn) {
    if (!state.entCentorCheck) {
      return {
        field: 'entCentorCheck',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Applies modified Centor criteria for bacterial pharyngitis vs viral cold.',
        question: 'Do you have difficulty swallowing saliva, high fever, or swollen white tonsils?',
        question_type: 'single_choice',
        options: [
          'Mild throat scratchiness along with runny nose and sneezing (Viral cold)',
          'Severe throat pain, high fever, swollen white tonsils, and no cough (Strep risk)',
          'Cannot swallow saliva (drooling) or cannot open mouth fully (Peritonsillar risk)',
          'Ear fullness, earache, or fluid draining from ear',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }
    return this.getGuidanceMenuEnvelope(state.primarySymptom || 'sore throat');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 10. EYE BRANCHING
  // ─────────────────────────────────────────────────────────────────────────────
  static getEyeBranchQuestion(state, history, turn) {
    if (!state.eyeRedFlags) {
      return {
        field: 'eyeRedFlags',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Screens for acute glaucoma, corneal abrasion, or iritis vs conjunctivitis.',
        question: 'Is there any severe eye pain, foreign object/chemical splash, or vision changes?',
        question_type: 'single_choice',
        options: [
          'No severe pain, vision is normal; mild itching and watery discharge',
          'Severe deep aching eye pain, seeing haloes around lights, or blurred vision',
          'Chemical splash or recent scratch/injury to the eye',
          'Extreme light sensitivity (photophobia) making it painful to open eyes',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }
    return this.getGuidanceMenuEnvelope(state.primarySymptom || 'eye discomfort');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 11. ALLERGY BRANCHING
  // ─────────────────────────────────────────────────────────────────────────────
  static getAllergyBranchQuestion(state, history, turn) {
    if (!state.allergyAnaphylaxis) {
      return {
        field: 'allergyAnaphylaxis',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Immediate airway, breathing, circulation safety gate for acute allergy.',
        question: 'Are you experiencing any breathing difficulty, throat tightness, or facial swelling?',
        question_type: 'single_choice',
        options: [
          'No breathing trouble or throat tightness; strictly localized skin itching or sneezing',
          'Throat feels like closing up, voice is hoarse, or wheezing (Emergency Anaphylaxis)',
          'Swelling in lips, tongue, or around eyes',
          'Dizziness, lightheadedness, or sudden drop in alertness',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }
    return this.getGuidanceMenuEnvelope(state.primarySymptom || 'allergy');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 12. GENERAL / METABOLIC BRANCHING
  // ─────────────────────────────────────────────────────────────────────────────
  static getGeneralBranchQuestion(state, history, turn) {
    if (!state.duration) {
      return {
        field: 'duration',
        step: 1,
        totalSteps: 8,
        clinicalRationale: 'Determines acuity and progression of systemic symptoms.',
        question: 'How long have you been noticing these symptoms, and have they been constant or intermittent?',
        question_type: 'single_choice',
        options: [
          'Started today (a few hours ago)',
          'Present for 2 to 4 days',
          'Ongoing for more than a week',
          'Comes and goes intermittently throughout the day',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    if (!state.redFlagSystemic) {
      return {
        field: 'redFlagSystemic',
        step: 2,
        totalSteps: 8,
        clinicalRationale: 'Screens for constitutional red flags (unintended weight loss, night sweats).',
        question: 'Have you noticed any unintended weight loss, heavy night sweats, or extreme exhaustion?',
        question_type: 'single_choice',
        options: [
          'No weight loss, no night sweats, standard energy levels',
          'Significant unintended weight loss over the past month',
          'Waking up drenched in cold sweat at night',
          'Excessive thirst, dry mouth, and waking multiple times to urinate',
        ],
        allow_multiple: false,
        allow_custom_response: true,
        is_final_question: false,
      };
    }

    return this.getGuidanceMenuEnvelope(state.primarySymptom || 'general discomfort');
  }
}
