/**
 * MediBot Clinical Symptom Profile Schema (Phase 5)
 *
 * Implements a validated, multi-axial clinical data model for structured symptom representation.
 * Explicitly separates:
 *  - Confirmed parameters (directly stated/confirmed by patient during conversation)
 *  - Record-derived parameters (derived from telemetry vitals, uploaded prescriptions, lab history)
 *  - Inferred parameters (clinically inferred with confidence and justification)
 *  - Unknown / Unassessed parameters (missing clinical dimensions)
 *  - Pertinent negatives (explicitly denied associated symptoms)
 *  - Red flags (emergency and urgent escalation triggers)
 *  - Differential diagnoses (clinical possibilities with confidence and rationale)
 */

export const CLINICAL_EVIDENCE_SOURCE = {
  PATIENT_EXPLICIT: 'patient_explicit',
  RECORD_DERIVED: 'record_derived',
  CLINICAL_INFERRED: 'clinical_inferred',
  UNASSESSED: 'unassessed',
};

export class ClinicalSymptomProfile {
  constructor(data = {}) {
    this.primaryComplaint = {
      name: data.primaryComplaint?.name || data.primarySymptom || 'unspecified',
      domain: data.primaryComplaint?.domain || 'general',
      onset: data.primaryComplaint?.onset || null,
      duration: data.primaryComplaint?.duration || null,
      severity: data.primaryComplaint?.severity ?? null,
      character: data.primaryComplaint?.character || null,
      location: data.primaryComplaint?.location || null,
    };

    // Parameters explicitly confirmed by patient input
    this.confirmedSymptoms = Array.isArray(data.confirmedSymptoms) ? data.confirmedSymptoms : [];

    // Parameters extracted from patient EHR, telemetry, vitals, uploaded documents
    this.recordDerivedSymptoms = Array.isArray(data.recordDerivedSymptoms) ? data.recordDerivedSymptoms : [];

    // Parameters clinically inferred by medical reasoning models
    this.inferredSymptoms = Array.isArray(data.inferredSymptoms) ? data.inferredSymptoms : [];

    // Parameters relevant to the domain that remain unassessed or unknown
    this.unknownOrUnassessed = Array.isArray(data.unknownOrUnassessed) ? data.unknownOrUnassessed : [];

    // Pertinent negatives (explicitly denied by patient, e.g. "no fever", "no blood in stool")
    this.pertinentNegatives = Array.isArray(data.pertinentNegatives) ? data.pertinentNegatives : [];

    // Red flag indicators requiring urgent care or emergency escalation
    this.redFlags = Array.isArray(data.redFlags) ? data.redFlags : [];

    // Ranked differential diagnosis hypotheses
    this.differentialDiagnoses = Array.isArray(data.differentialDiagnoses) ? data.differentialDiagnoses : [];

    // Information completeness score (0.0 to 1.0)
    this.clinicalCompletenessScore = typeof data.clinicalCompletenessScore === 'number'
      ? data.clinicalCompletenessScore
      : 0.0;

    this.turnCount = data.turnCount || 0;
    this.isAssessmentComplete = Boolean(data.isAssessmentComplete);
    this.timestamp = data.timestamp || new Date().toISOString();
  }

  /**
   * Validate schema integrity and return validation result
   */
  validate() {
    const errors = [];
    if (!this.primaryComplaint.name || this.primaryComplaint.name === 'unspecified') {
      errors.push('Primary complaint name is required');
    }
    if (this.clinicalCompletenessScore < 0.0 || this.clinicalCompletenessScore > 1.0) {
      errors.push('clinicalCompletenessScore must be between 0.0 and 1.0');
    }
    return {
      isValid: errors.length === 0,
      errors,
    };
  }

  /**
   * Serialize into canonical JSON representation
   */
  toJSON() {
    return {
      primaryComplaint: this.primaryComplaint,
      confirmedSymptoms: this.confirmedSymptoms,
      recordDerivedSymptoms: this.recordDerivedSymptoms,
      inferredSymptoms: this.inferredSymptoms,
      unknownOrUnassessed: this.unknownOrUnassessed,
      pertinentNegatives: this.pertinentNegatives,
      redFlags: this.redFlags,
      differentialDiagnoses: this.differentialDiagnoses,
      clinicalCompletenessScore: this.clinicalCompletenessScore,
      turnCount: this.turnCount,
      isAssessmentComplete: this.isAssessmentComplete,
      timestamp: this.timestamp,
    };
  }

  /**
   * Factory to construct profile from LangGraph state and Patient Context
   */
  static fromState(state = {}, patientContext = {}) {
    const symptomState = state.symptomState || {};
    const confirmed = [];
    const recordDerived = [];
    const inferred = [];
    const unknowns = [];
    const negatives = [...(symptomState.pertinentNegatives || [])];
    const redFlags = [...(symptomState.redFlags || [])];

    // Check confirmed from SOCRATES fields
    const socratesKeys = ['severity', 'duration', 'onset', 'character', 'location', 'radiation', 'aggravatingFactors', 'relievingFactors'];
    for (const key of socratesKeys) {
      const val = symptomState[key];
      if (val !== undefined && val !== null && val !== '') {
        confirmed.push({
          parameter: key,
          value: Array.isArray(val) ? val.join(', ') : String(val),
          source: CLINICAL_EVIDENCE_SOURCE.PATIENT_EXPLICIT,
        });
      } else {
        unknowns.push({
          parameter: key,
          clinicalRelevance: `Missing ${key} dimension for complete clinical staging.`,
        });
      }
    }

    // Associated symptoms confirmed
    if (Array.isArray(symptomState.associatedSymptoms)) {
      for (const sym of symptomState.associatedSymptoms) {
        confirmed.push({
          parameter: 'associated_symptom',
          value: sym,
          source: CLINICAL_EVIDENCE_SOURCE.PATIENT_EXPLICIT,
        });
      }
    }

    // Record-derived evidence from patient telemetry / vitals
    if (patientContext.recentVitals) {
      for (const [vKey, vVal] of Object.entries(patientContext.recentVitals)) {
        recordDerived.push({
          parameter: `vital_${vKey}`,
          value: typeof vVal === 'object' ? `${vVal.value} ${vVal.unit || ''}` : String(vVal),
          source: CLINICAL_EVIDENCE_SOURCE.RECORD_DERIVED,
          recordType: 'telemetry_stream',
        });
      }
    }

    // Active conditions from Patient 360
    if (Array.isArray(patientContext.activeConditions)) {
      for (const cond of patientContext.activeConditions) {
        recordDerived.push({
          parameter: 'comorbidity',
          value: cond.name || cond.conditionName,
          source: CLINICAL_EVIDENCE_SOURCE.RECORD_DERIVED,
          recordType: 'medical_history',
        });
      }
    }

    // Differentials generation based on confirmed domain and branch
    const domain = symptomState.domain || 'general';
    const differentials = generateDifferentialHypotheses(symptomState, domain);

    return new ClinicalSymptomProfile({
      primaryComplaint: {
        name: symptomState.primarySymptom || 'General indisposition',
        domain,
        onset: symptomState.onset || null,
        duration: symptomState.duration || null,
        severity: symptomState.severity ?? null,
        character: symptomState.character || null,
        location: symptomState.location || null,
      },
      confirmedSymptoms: confirmed,
      recordDerivedSymptoms: recordDerived,
      inferredSymptoms: inferred,
      unknownOrUnassessed: unknowns,
      pertinentNegatives: negatives,
      redFlags,
      differentialDiagnoses: differentials,
      clinicalCompletenessScore: symptomState.completenessScore || 0.0,
      turnCount: symptomState.turnCount || 0,
      isAssessmentComplete: Boolean(state.assessmentComplete),
    });
  }
}

function generateDifferentialHypotheses(symptomState, domain) {
  const diffs = [];
  const primary = (symptomState.primarySymptom || '').toLowerCase();
  const text = JSON.stringify(symptomState).toLowerCase();

  if (domain === 'gastrointestinal' || primary.includes('stomach') || primary.includes('abdomen')) {
    if (text.includes('diarrh') || text.includes('loose motion')) {
      diffs.push({
        condition: 'Acute Infectious Gastroenteritis (Food Poisoning / Viral / Bacterial Enteritis)',
        confidence: 'high',
        supportingFindings: ['Reported loose/watery stools', 'Abdominal cramping'],
        conflictingFindings: text.includes('blood') ? ['Presence of blood suggests invasive dysentery rather than simple viral enteritis'] : [],
        icd10Hint: 'A09 (Infectious gastroenteritis and colitis, unspecified)',
      });
    }
    if (text.includes('acid') || text.includes('burn') || text.includes('reflux')) {
      diffs.push({
        condition: 'Gastroesophageal Reflux Disease (GERD) / Dyspepsia',
        confidence: 'high',
        supportingFindings: ['Retrosternal or epigastric burning', 'Acidity symptoms'],
        conflictingFindings: [],
        icd10Hint: 'K21.9 (Gastroesophageal reflux disease without esophagitis)',
      });
    }
    if (text.includes('constipat')) {
      diffs.push({
        condition: 'Functional Constipation / Dysmotility',
        confidence: 'moderate',
        supportingFindings: ['Hard or infrequent bowel movements'],
        conflictingFindings: [],
        icd10Hint: 'K59.0 (Constipation)',
      });
    }
  } else if (domain === 'neurological' || primary.includes('headache')) {
    if (text.includes('migraine') || text.includes('throbbing') || text.includes('nausea') || text.includes('light')) {
      diffs.push({
        condition: 'Migraine without Aura',
        confidence: 'high',
        supportingFindings: ['Pulsating/throbbing headache', 'Photophobia or nausea'],
        conflictingFindings: [],
        icd10Hint: 'G43.0 (Migraine without aura)',
      });
    } else {
      diffs.push({
        condition: 'Tension-Type Headache',
        confidence: 'high',
        supportingFindings: ['Band-like or bilateral headache', 'Absence of focal neurological signs'],
        conflictingFindings: [],
        icd10Hint: 'G44.2 (Tension-type headache)',
      });
    }
  } else if (domain === 'fever_infection' || primary.includes('fever')) {
    diffs.push({
      condition: 'Acute Febrile Illness (Viral Syndrome vs Vector-Borne Infection)',
      confidence: 'high',
      supportingFindings: ['Elevated temperature', 'Systemic symptoms'],
      conflictingFindings: [],
      icd10Hint: 'R50.9 (Fever, unspecified)',
    });
  } else {
    diffs.push({
      condition: 'Symptomatic Evaluation in Progress',
      confidence: 'moderate',
      supportingFindings: ['Patient reported discomfort'],
      conflictingFindings: [],
      icd10Hint: 'R68.89 (Other general symptoms and signs)',
    });
  }

  return diffs;
}
