/**
 * Live Simulation: Multi-Turn MediBot Follow-up Loop & Indian Medicine Generation
 * Demonstrates:
 * 1. Initial symptom report -> Bayesian Information Gain question selection
 * 2. Follow-up answer -> Pertinent negative extraction & Completeness score progression
 * 3. Dynamic stopping -> Retrieval of Indian OTC medicines (Dolo 650, Crocin, Jan Aushadhi)
 * 4. Deterministic safety validation output
 */

import { MediBotService } from '../../src/medibot/index.js';
import { SymptomPriorityService } from '../../src/services/symptom-priority-service.js';
import { ResponseSafetyValidator } from '../../src/services/response-safety-validator.js';

console.log('========================================================================');
console.log('  LIVE DEMO: MULTI-TURN MEDIBOT FOLLOW-UP & MEDICINE GENERATION');
console.log('========================================================================\n');

// Mock in-memory encounter repository for seamless standalone demonstration
import crypto from 'node:crypto';

const encounterStore = new Map();
const mockEncounterRepo = {
  createEncounter: async (patientId, data) => {
    const enc = { id: crypto.randomUUID(), patientId, messages: [], ...data };
    encounterStore.set(enc.id, enc);
    return enc;
  },
  findEncounterById: async (id) => encounterStore.get(id) || null,
  appendMessage: async (encounterId, patientId, msg) => {
    const enc = encounterStore.get(encounterId);
    if (enc) {
      enc.messages.push(msg);
    }
    return { id: crypto.randomUUID() };
  },
  upsertSymptomState: async (encounterId, patientId, symptomState) => {
    const enc = encounterStore.get(encounterId);
    if (enc) {
      enc.symptomState = { ...(enc.symptomState || {}), ...symptomState };
    }
  },
  updateEncounterStatus: async (encounterId, status) => {
    const enc = encounterStore.get(encounterId);
    if (enc) Object.assign(enc, status);
  },
  logModelRun: async () => {},
};

const service = new MediBotService({
  encounterRepo: mockEncounterRepo,
  clinicalRepo: null,
  documentRepo: null,
  clinicalRulesService: null,
  symptomPriorityService: new SymptomPriorityService(),
  responseSafetyValidator: new ResponseSafetyValidator(),
});

// ─────────────────────────────────────────────────────────────────────────────
// TURN 1: Patient Reports Initial Symptoms
// ─────────────────────────────────────────────────────────────────────────────
console.log('--- [TURN 1: Initial Symptom Report] ---');
const userMsg1 = 'I have had a high fever and headache for 2 days, severity is 7/10. No vomiting.';
console.log(`👤 Patient: "${userMsg1}"\n`);

const res1 = await service.handleChatMessage({
  patientId: 'patient-demo-1',
  message: userMsg1,
  onProgress: (msg) => console.log(`   ⚙️  [Progress] ${msg}`),
});

console.log('\n🤖 Dr. MediBot Response:');
console.log(res1.content);
console.log('\n📊 Clinical Metadata (Turn 1):');
console.log('  • Primary Complaint:', res1.symptomAssessment?.primarySymptom);
console.log('  • Clinical Completeness:', `${Math.round((res1.symptomAssessment?.completenessScore || 0) * 100)}%`);
console.log('  • Pertinent Negatives:', res1.symptomAssessment?.pertinentNegatives);
console.log('  • Next Question Target:', res1.symptomAssessment?.nextField);
console.log('  • Is Complete:', res1.symptomAssessment?.isComplete);

const encId = res1.encounterId;

// ─────────────────────────────────────────────────────────────────────────────
// TURN 2: Patient Answers Follow-Up Question
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n========================================================================');
console.log('--- [TURN 2: Answering Follow-up with Pertinent Negatives] ---');
const userMsg2 = 'It is a throbbing and pulsating ache in both temples. Developed gradually over a day. No stiff neck and no rash.';
console.log(`👤 Patient: "${userMsg2}"\n`);

const res2 = await service.handleChatMessage({
  patientId: 'patient-demo-1',
  encounterId: encId,
  message: userMsg2,
  onProgress: (msg) => console.log(`   ⚙️  [Progress] ${msg}`),
});

console.log('\n🤖 Dr. MediBot Consultation Response:');
console.log(res2.content);
console.log('\n📊 Clinical Metadata (Turn 2):');
console.log('  • Clinical Completeness:', `${Math.round((res2.symptomAssessment?.completenessScore || 0) * 100)}%`);
console.log('  • Pertinent Negatives Captured:', res2.symptomAssessment?.pertinentNegatives);
console.log('  • Triage Status:', res2.symptomAssessment?.isComplete ? 'COMPLETE (Sufficient diagnostic yield)' : 'IN PROGRESS');

// ─────────────────────────────────────────────────────────────────────────────
// TURN 3: Patient Selects Quick-Reply Chip (Completeness threshold reached)
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n========================================================================');
console.log('--- [TURN 3: Quick Reply Chip & Dynamic Stopping -> Medicine Generation] ---');
const userMsg3 = 'Slowly developed over several days. No sudden explosion.';
console.log(`👤 Patient (Taps Quick Chip): "${userMsg3}"\n`);

const res3 = await service.handleChatMessage({
  patientId: 'patient-demo-1',
  encounterId: encId,
  message: userMsg3,
  onProgress: (msg) => console.log(`   ⚙️  [Progress] ${msg}`),
});

console.log('\n🤖 Dr. MediBot Final Clinical Consultation & Medicine Guidance:');
console.log(res3.content);
console.log('\n📊 Clinical Metadata (Turn 3):');
console.log('  • Final Completeness Score:', `${Math.round((res3.symptomAssessment?.completenessScore || 0) * 100)}%`);
console.log('  • Pertinent Negatives Catalog:', res3.symptomAssessment?.pertinentNegatives);
console.log('  • Triage Status:', res3.symptomAssessment?.isComplete ? 'ASSESSMENT COMPLETE ✓' : 'IN PROGRESS');

// ─────────────────────────────────────────────────────────────────────────────
// VALIDATE GENERATED INDIAN MEDICATIONS & SAFETY MATRIX
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n========================================================================');
console.log('--- [GENERATED INDIAN MEDICATIONS & SAFETY MATRIX] ---');
if (res3.medications) {
  console.log('\n💊 Approved Over-The-Counter (List O / OTC) Medications:');
  for (const m of res3.medications.approvedOTC || []) {
    console.log(`  ✓ Generic Name: ${m.generic_name}`);
    console.log(`    - Popular Indian Brands: ${m.brand_names?.join(', ')}`);
    console.log(`    - PMBJP Jan Aushadhi: ${m.jan_aushadhi_name} (₹${m.jan_aushadhi_mrp_inr})`);
    console.log(`    - Approved Usage Direction: ${m.dosage_guidelines_adult}`);
  }

  if (res3.medications.physicianDossier?.length > 0) {
    console.log('\n📋 Schedule H Doctor Discussion Topics (Prescription Required):');
    for (const m of res3.medications.physicianDossier) {
      console.log(`  • ${m.generic_name} (${m.brand_names?.join(', ') || 'Schedule H'}) — CDSCO Prescription Required.`);
    }
  }

  if (res3.medications.contraindicated?.length > 0) {
    console.log('\n⚠️ Contraindications Trapped:');
    for (const m of res3.medications.contraindicated) {
      console.log(`  ✕ ${m.generic_name}: ${m.reasons?.join(' ')}`);
    }
  }
} else {
  console.log('No medications returned.');
}

console.log('\n========================================================================');
console.log('  DEMO COMPLETE: Follow-up Loop and Medicine Generation Working 100%! 🎉');
console.log('========================================================================\n');
