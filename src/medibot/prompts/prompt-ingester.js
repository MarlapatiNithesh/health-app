/**
 * MediBot Prompt Ingestion Engine
 * Ingests, formats, and binds dynamic clinical contexts (Patient 360, RAG chunks,
 * episodic memories, emotional states, and symptom triage progress) into LangChain prompt templates.
 */

import { CLINICAL_SYSTEM_PROMPT_TEMPLATE } from './prompt-templates.js';

export class MediBotPromptIngester {
  /**
   * Ingest context and produce a complete formatted system prompt string.
   */
  static async ingestClinicalPrompt({
    patientContext = {},
    ragEvidence = null,
    semanticMemory = [],
    priorEncounters = [],
    emotionState = null,
    symptomState = null,
    nextField = null,
    nextQuestionEnvelope = null,
    isSymptomIntent = false,
    assessmentComplete = false,
    recommendedMedications = [],
    safetyAssessment = null,
    userMessage = '',
  }) {
    // 1. Demographics
    const demographics = [
      patientContext.name ? `Name: ${patientContext.name}` : null,
      patientContext.gender ? `Gender: ${patientContext.gender}` : null,
      patientContext.bloodGroup ? `Blood Group: ${patientContext.bloodGroup}` : null,
      patientContext.dateOfBirth ? `DOB: ${patientContext.dateOfBirth}` : null,
    ].filter(Boolean).join(', ') || 'Standard profile';

    // 2. Conditions
    const conditions = (patientContext.activeConditions || [])
      .map((c) => `${c.name || c.conditionName}${c.code ? ` (${c.code})` : ''}`)
      .join(', ') || 'None recorded';

    // 3. Medications
    const medications = (patientContext.activeMedications || [])
      .map((m) => `${m.name || m.medicationName}${m.dose ? ` ${m.dose}` : ''}${m.frequency ? ` (${m.frequency})` : ''}`)
      .join(', ') || 'None active';

    // 4. Allergies
    const allergies = (patientContext.allergies || [])
      .map((a) => `${a.substance || a.name || a.allergen}${a.severity ? ` [${a.severity}]` : ''}`)
      .join(', ') || 'No known drug allergies (NKDA)';

    // 5. Recent Labs
    const recentLabs = (patientContext.recentLabs || [])
      .map((l) => `${l.name || l.testName}: ${l.valueNum || l.valueText || ''} ${l.unit || ''} (Ref: ${l.refLow || '?'}-${l.refHigh || '?'})`)
      .join('; ') || 'None on file';

    // 6. Vitals
    const vitals = patientContext.recentVitals
      ? Object.entries(patientContext.recentVitals)
          .map(([k, v]) => `${k}: ${v?.value || v}`)
          .join(', ')
      : 'No recent telemetry recorded';

    // 7. RAG Evidence (Patient documents & vector chunks)
    let ragEvidenceText = 'No relevant prior documents retrieved.';
    if (ragEvidence) {
      const parts = [];
      if (ragEvidence.vectorChunks && ragEvidence.vectorChunks.length > 0) {
        parts.push(
          'Clinical Document Chunks:\n' +
          ragEvidence.vectorChunks
            .map((c, i) => `[Chunk ${i + 1} - Sec: ${c.section || 'General'}] ${c.contentText}`)
            .join('\n')
        );
      }
      if (ragEvidence.documents && ragEvidence.documents.length > 0) {
        parts.push(
          'Uploaded Documents Summary:\n' +
          ragEvidence.documents
            .map((d) => `- ${d.originalFilename || d.docType}: ${d.summary || 'Uploaded document'}`)
            .join('\n')
        );
      }
      if (parts.length > 0) {
        ragEvidenceText = parts.join('\n\n');
      }
    }

    // 8. Prior Encounters
    const priorEncountersText = (priorEncounters || [])
      .slice(0, 3)
      .map((e, idx) => `[Visit ${idx + 1} (${e.createdAt ? new Date(e.createdAt).toLocaleDateString() : 'recent'})] Intent: ${e.intent || 'General'}, Summary: ${e.summary || 'None'}`)
      .join('\n') || 'None recorded.';

    // 9. Semantic Memory
    const semanticMemoryText = (semanticMemory || [])
      .slice(0, 2)
      .map((m, idx) => `[Recall ${idx + 1}]: ${typeof m === 'string' ? m : m.summaryText || JSON.stringify(m)}`)
      .join('\n') || 'No previous relevant memories retrieved.';

    // 10. Emotion & Guidance
    let emotionGuidance = 'Patient affect appears calm and neutral. Maintain standard empathetic clinical tone.';
    if (emotionState?.emotion && emotionState.emotion !== 'neutral') {
      emotionGuidance = `Detected Patient Emotion: ${emotionState.emotion.toUpperCase()} (Intensity: ${emotionState.intensity || 'moderate'}). Tone Directive: ${emotionState.guidance || 'Respond with reassurance, warmth, and supportive validation.'}`;
    }

    // 11. Symptom State & Next Field
    let symptomStateText = 'No active symptom report being evaluated.';
    let isAssessmentActive = 'false';
    let nextFieldDirective = 'None (Open medical discussion)';

    if (isSymptomIntent && symptomState) {
      isAssessmentActive = assessmentComplete ? 'Assessment Complete (Sufficient Information Gathered)' : 'Active - Gathering Clinical Details';
      const fields = Object.entries(symptomState)
        .filter(([k, v]) => v && !['riskAssessed', 'riskLevel', 'triggeredRules', 'summaryGenerated', 'socrates', 'symptoms', 'pertinentNegatives', 'redFlags', 'contradictions', 'turnCount', 'completenessScore'].includes(k))
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
      
      const extras = [];
      if (symptomState.completenessScore !== undefined) {
        extras.push(`Clinical Completeness: ${(symptomState.completenessScore * 100).toFixed(0)}%`);
      }
      if (symptomState.turnCount !== undefined) {
        extras.push(`Inquiry Turn: ${symptomState.turnCount}/8`);
      }
      if (symptomState.pertinentNegatives && symptomState.pertinentNegatives.length > 0) {
        extras.push(`Pertinent Negatives: [${symptomState.pertinentNegatives.join('; ')}]`);
      }
      if (symptomState.redFlags && symptomState.redFlags.length > 0) {
        extras.push(`🚨 Red Flags: [${symptomState.redFlags.join('; ')}]`);
      }
      if (symptomState.contradictions && symptomState.contradictions.length > 0) {
        extras.push(`⚠️ Contradictions: [${symptomState.contradictions.join('; ')}]`);
      }

      symptomStateText = [...fields, ...extras].join(' | ') || 'Initiating assessment';

      if (!assessmentComplete && (nextQuestionEnvelope || nextField)) {
        const questionText = nextQuestionEnvelope?.question || `Please share more about your ${nextField}.`;
        const rationale = nextQuestionEnvelope?.clinicalRationale || `Assessing ${nextField} for clinical decision support.`;

        nextFieldDirective = `
ACTIVE SPECIALIST QUESTIONING DIRECTIVE:
You are a senior physician conducting an adaptive clinical follow-up interview.
- Clinical Domain: ${(symptomState.domain || 'General').toUpperCase()}
- Clinical Rationale: ${rationale}
- REQUIRED NEXT QUESTION: "${questionText}"

STRICT CONCISE RESPONSE RULES FOR THIS TURN:
1. BE EXTREMELY CONCISE: Maximum 2 short sentences total.
2. Structure:
   - Sentence 1: A brief, warm bedside acknowledgement of what the patient reported.
   - Sentence 2: Ask the exact clinical question: "${questionText}"
3. ABSOLUTELY NO MARKDOWN HEADERS OR BADGES: Do NOT write "🎯 Primary Focus:", do NOT write "### Follow-up & Feedback Questions:".
4. ABSOLUTELY NO BULLET POINTS: Do NOT list option choices in your text (the interactive mobile UI renders the option chips separately).
5. DO NOT suggest medications, home remedies, or long differential diagnoses yet.
`.trim();
      } else if (assessmentComplete) {
        nextFieldDirective = `
CLINICAL ASSESSMENT COMPLETE DIRECTIVE:
All clinical details collected.
STRICT RESPONSE RULES:
1. BE CONCISE: 2 to 3 sentences total.
2. Structure:
   - Sentence 1: Warmly synthesize the findings in 1 brief sentence.
   - Sentence 2: State clearly: "Diagnostic inquiry complete. Please select whether you would like me to recommend approved Indian OTC medications, evidence-based home remedies, or a doctor consultation dossier."
3. DO NOT output headers or long lectures in your text.
`.trim();
      }
    }

    // Ingest into LangChain template
    if (safetyAssessment && (safetyAssessment.approvedOTC?.length > 0 || safetyAssessment.physicianDossier?.length > 0 || safetyAssessment.contraindicated?.length > 0)) {
      const medLines = ['\n\n     ### 💊 Validated Medication & Supportive Guidance (Indian Healthcare Context)'];
      if (safetyAssessment.approvedOTC && safetyAssessment.approvedOTC.length > 0) {
        medLines.push('     Approved Over-the-Counter (List O / OTC) Supportive Options:');
        for (const m of safetyAssessment.approvedOTC) {
          const brands = Array.isArray(m.brand_names) ? m.brand_names.join(', ') : (m.brand_names || 'Generic');
          medLines.push(`     • Generic: **${m.generic_name}** (Popular Indian Brands: ${brands}) | Jan Aushadhi (PMBJP): ${m.jan_aushadhi_name || m.generic_name} (~₹${m.jan_aushadhi_mrp_inr || '10'})`);
          medLines.push(`       - Approved Self-Care Direction: ${m.dosage_guidelines_adult}`);
          if (m.red_flag_warnings) medLines.push(`       - Key Safety Warning: ${m.red_flag_warnings}`);
        }
      }
      if (safetyAssessment.physicianDossier && safetyAssessment.physicianDossier.length > 0) {
        medLines.push('\n     Prescription Discussion Topics (Schedule H - Requires In-Person Doctor Visit):');
        for (const m of safetyAssessment.physicianDossier) {
          const brands = Array.isArray(m.brand_names) ? m.brand_names.join(', ') : (m.brand_names || 'Prescription');
          medLines.push(`     • **${m.generic_name}** (${brands}) - [Schedule H Prescription Only]. Inform patient: *"Requires an in-person physical consultation with a registered medical practitioner (RMP) for prescription; do not self-administer."*`);
        }
      }
      if (safetyAssessment.contraindicated && safetyAssessment.contraindicated.length > 0) {
        medLines.push('\n     ⚠️ Contraindicated Medications (Strictly Avoid Due to Patient Profile):');
        for (const m of safetyAssessment.contraindicated) {
          const reasons = Array.isArray(m.reasons) ? m.reasons.join(' ') : (m.reasons || 'Contraindicated');
          medLines.push(`     • Avoid **${m.generic_name}**: ${reasons}`);
        }
      }
      nextFieldDirective += medLines.join('\n');
    }

    return await CLINICAL_SYSTEM_PROMPT_TEMPLATE.format({
      demographics,
      conditions,
      medications,
      allergies,
      recentLabs,
      vitals,
      ragEvidenceText,
      priorEncountersText,
      semanticMemoryText,
      emotionGuidance,
      symptomStateText,
      isAssessmentActive,
      nextFieldDirective,
    });
  }
}
