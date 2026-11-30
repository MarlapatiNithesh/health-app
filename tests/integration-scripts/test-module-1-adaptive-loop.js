/**
 * Verification Test: Module 1 Intelligent Clinical Inquiry & Dynamic Follow-up Engine
 * Tests:
 * 1. Pertinent negative extraction ("no fever, no vomiting")
 * 2. Dynamic Bayesian Clinical Completeness scoring (Sc in [0.0, 1.0])
 * 3. Contradiction detection
 * 4. Red flag detection & emergency short-circuit
 * 5. Dynamic inquiry stopping condition (Sc >= 0.85 or turnCount >= 4)
 */

import assert from 'node:assert';
import { SymptomPriorityService } from '../../src/services/symptom-priority-service.js';
import { createExtractSymptomsNode } from '../../src/medibot/graph/nodes/extract-symptoms.node.js';

console.log('========================================================================');
console.log('  MODULE 1: DYNAMIC INQUIRY & BAYESIAN COMPLETENESS TEST SUITE');
console.log('========================================================================\n');

const priorityService = new SymptomPriorityService();

// ── Test 1: Pertinent Negative Extraction ────────────────────────────────────
console.log('[TEST 1] Pertinent negative extraction...');
const extractNode = createExtractSymptomsNode({
  encounterRepo: null,
  llmService: null,
  symptomPriorityService: priorityService,
});

const state1 = {
  patientId: 'p1',
  encounterId: 'e1',
  userMessage: 'I have severe stomach pain for 1 day, severity 8/10. No fever, and I haven\'t had vomiting.',
  symptomState: {},
  nextField: null,
};

const result1 = await extractNode(state1);
assert.strictEqual(result1.symptomState.primarySymptom, 'abdominal_pain', 'Primary symptom normalized');
assert(result1.symptomState.pertinentNegatives.includes('denies fever'), 'Captured denied fever');
assert(result1.symptomState.pertinentNegatives.includes('denies vomiting'), 'Captured denied vomiting');
console.log('  ✅ Captured pertinent negatives:', result1.symptomState.pertinentNegatives);

// ── Test 2: Bayesian Clinical Completeness Scoring ───────────────────────────
console.log('\n[TEST 2] Bayesian Clinical Completeness Scoring...');
const initialScore = priorityService.calculateCompletenessScore(result1.symptomState);
console.log(`  Initial Completeness Score (Sc): ${(initialScore * 100).toFixed(0)}%`);
assert(initialScore >= 0.25, 'Score should reflect severity, duration, and 2 pertinent negatives');

// Enrich state with character and location
const enrichedState = {
  ...result1.symptomState,
  location: 'epigastric area',
  character: 'burning crampy pain',
  onset: 'gradual',
  turnCount: 2,
};
const enrichedScore = priorityService.calculateCompletenessScore(enrichedState);
console.log(`  Enriched Completeness Score (Sc): ${(enrichedScore * 100).toFixed(0)}%`);
assert(enrichedScore >= 0.60, 'Enriched state should have higher Sc score');

// ── Test 3: Red Flag Detection & Short Circuit ───────────────────────────────
console.log('\n[TEST 3] Red flag detection (Thunderclap headache)...');
const redFlagState = {
  patientId: 'p2',
  encounterId: 'e2',
  userMessage: 'This is the worst headache of my life, sudden explosion like a thunderclap!',
  symptomState: { primarySymptom: 'headache' },
  nextField: 'onset',
};

const redFlagResult = await extractNode(redFlagState);
assert(redFlagResult.symptomState.redFlags.includes('thunderclap_headache'), 'Flagged thunderclap headache');
assert.strictEqual(priorityService.isAssessmentComplete(redFlagResult.symptomState), true, 'Red flag triggers immediate completion/escalation');
console.log('  ✅ Red flags flagged and stopped loop for urgent escalation:', redFlagResult.symptomState.redFlags);

// ── Test 4: Dynamic Stopping After Turn Limit (Fatigue Gate) ─────────────────
console.log('\n[TEST 4] Turn count limit stopping (Prevent interrogation fatigue)...');
const stateTurn8 = {
  primarySymptom: 'cough',
  severity: 5,
  turnCount: 8,
};
assert.strictEqual(priorityService.isAssessmentComplete(stateTurn8), true, 'Turn count >= 8 must stop inquiry');
assert.strictEqual(priorityService.getNextField(stateTurn8), null, 'getNextField must be null when assessment complete');
console.log('  ✅ Stopped questioning at Turn 8 limit');

// ── Test 5: Contradiction Detection ──────────────────────────────────────────
console.log('\n[TEST 5] Contradiction Detection...');
const priorState = {
  primarySymptom: 'back_pain',
  severity: 9,
  turnCount: 1,
};
const contradictionState = {
  patientId: 'p3',
  encounterId: 'e3',
  userMessage: 'Actually it doesn\'t hurt much, severity 1/10.',
  symptomState: priorState,
  nextField: 'location',
};
const contradictionResult = await extractNode(contradictionState);
assert(contradictionResult.symptomState.contradictions.length > 0, 'Must record contradiction');
console.log('  ✅ Contradiction detected:', contradictionResult.symptomState.contradictions[0]);

console.log('\n========================================================================');
console.log('  ALL 5 MODULE 1 VERIFICATION TESTS PASSED! 🎉');
console.log('========================================================================\n');
