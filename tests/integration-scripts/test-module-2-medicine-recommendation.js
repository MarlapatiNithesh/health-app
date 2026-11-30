/**
 * Verification Test: Module 2 Indian Healthcare Medicine Guidance & Deterministic Safety Matrix
 * Tests:
 * 1. Indian formulary symptom retrieval (Paracetamol, Cetirizine, ORS, etc.)
 * 2. CDSCO schedule categorization (OTC List O vs Schedule H Physician Dossier)
 * 3. Allergy Cross-Reactivity Gate (Penicillin allergy blocks Amoxicillin/Augmentin)
 * 4. Drug-Drug Interaction Gate (Warfarin blocks Ibuprofen with severe bleeding risk)
 * 5. Comorbidity Gate (Severe liver disease flags Paracetamol)
 */

import assert from 'node:assert';
import { IndianDrugRetriever } from '../../src/medibot/rag/indian-drug-retriever.js';
import { MedicineSafetyValidator } from '../../src/medibot/services/medicine-safety-validator.js';

console.log('========================================================================');
console.log('  MODULE 2: INDIAN MEDICINE GUIDANCE & SAFETY MATRIX TEST SUITE');
console.log('========================================================================\n');

const retriever = new IndianDrugRetriever();
const validator = new MedicineSafetyValidator();

// ── Test 1: Indian Formulary Retrieval for Fever & Headache ───────────────────
console.log('[TEST 1] Retrieving Indian formulary matches for fever and headache...');
const feverCandidates = await retriever.retrieveCandidates({
  primarySymptom: 'fever',
  symptoms: ['headache', 'body ache'],
  associatedSymptoms: ['chills'],
});

assert(feverCandidates.length > 0, 'Must retrieve candidate medications');
const hasParacetamol = feverCandidates.some((m) => m.generic_name === 'Paracetamol');
assert(hasParacetamol, 'Paracetamol must be recommended for fever');
const paracetamol = feverCandidates.find((m) => m.generic_name === 'Paracetamol');
assert.strictEqual(paracetamol.cdsco_schedule, 'OTC', 'Paracetamol is an OTC medicine in India');
assert(paracetamol.brand_names.includes('Dolo 650'), 'Includes popular Indian brand Dolo 650');
assert(paracetamol.brand_names.includes('Crocin'), 'Includes popular Indian brand Crocin');
assert(paracetamol.jan_aushadhi_code, 'Includes PMBJP Jan Aushadhi code');
console.log(`  ✅ Retrieved ${feverCandidates.length} candidate medicines (Paracetamol, Dolo 650, Jan Aushadhi: ${paracetamol.jan_aushadhi_name})`);

// ── Test 2: CDSCO Schedule H vs OTC Classification ───────────────────────────
console.log('\n[TEST 2] CDSCO Schedule Gate (Telemedicine Practice Guidelines 2020)...');
const profileStandard = {
  allergies: [],
  activeMedications: [],
  activeConditions: [],
};

const validationStandard = validator.validateCandidates(feverCandidates, profileStandard);
assert(validationStandard.approvedOTC.length > 0, 'Must have approved OTC medicines for home self-care');
assert(validationStandard.approvedOTC.some((m) => m.generic_name === 'Paracetamol'), 'Paracetamol approved for OTC symptomatic relief');

// Check Schedule H drugs (e.g. Ibuprofen or Antibiotics)
const coldCandidates = await retriever.retrieveCandidates({
  primarySymptom: 'cough',
  symptoms: ['fever', 'sore throat'],
  associatedSymptoms: [],
});
const validationCold = validator.validateCandidates(coldCandidates, profileStandard);
for (const med of validationCold.physicianDossier) {
  assert.strictEqual(med.cdsco_schedule, 'Schedule H', 'Non-OTC drugs must be classified as Schedule H');
  assert.strictEqual(med.safetyStatus, 'REQUIRES_PHYSICIAN_PRESCRIPTION', 'Autonomous prescription blocked');
}
console.log(`  ✅ Passed Schedule Gate: ${validationCold.approvedOTC.length} OTC approved, ${validationCold.physicianDossier.length} routed to Physician Dossier`);

// ── Test 3: Allergy Cross-Reactivity Gate ─────────────────────────────────────
console.log('\n[TEST 3] Allergy Gate: Patient with Penicillin Allergy...');
const profilePenicillinAllergic = {
  allergies: [{ substance: 'Penicillin', severity: 'Severe Anaphylaxis' }],
  activeMedications: [],
  activeConditions: [],
};

const antibioticCandidate = [{
  generic_name: 'Amoxicillin and Potassium Clavulanate',
  brand_names: ['Augmentin 625', 'Clavam 625'],
  cdsco_schedule: 'Schedule H',
  indications: ['infection'],
}];

const validationAllergy = validator.validateCandidates(antibioticCandidate, profilePenicillinAllergic);
assert.strictEqual(validationAllergy.contraindicated.length, 1, 'Must block Amoxicillin due to cross-reactivity');
assert(validationAllergy.contraindicated[0].reasons[0].includes('Cross-reactivity risk'), 'Reason specifies cross-reactivity');
console.log('  ✅ Penicillin allergy successfully blocked beta-lactam antibiotic:', validationAllergy.contraindicated[0].reasons[0]);

// ── Test 4: Drug-Drug Interaction Gate ───────────────────────────────────────
console.log('\n[TEST 4] DDI Gate: Patient on Warfarin (Blood Thinner)...');
const profileWarfarin = {
  allergies: [],
  activeMedications: [{ name: 'Warfarin 5mg' }],
  activeConditions: [],
};

const nsaidCandidate = [{
  generic_name: 'Ibuprofen',
  brand_names: ['Brufen 400'],
  cdsco_schedule: 'Schedule H',
  indications: ['pain'],
}];

const validationDDI = validator.validateCandidates(nsaidCandidate, profileWarfarin);
assert.strictEqual(validationDDI.contraindicated.length, 1, 'Must block Ibuprofen for patient taking Warfarin');
assert(validationDDI.contraindicated[0].reasons[0].includes('DDI (CONTRAINDICATED)'), 'Flagged as contraindicated DDI');
console.log('  ✅ DDI successfully blocked Ibuprofen with Warfarin:', validationDDI.contraindicated[0].reasons[0]);

// ── Test 5: Comorbidity & Organ Impairment Gate ──────────────────────────────
console.log('\n[TEST 5] Comorbidity Gate: Patient with Chronic Hepatitis / Liver Disease...');
const profileHepatitis = {
  allergies: [],
  activeMedications: [],
  activeConditions: [{ name: 'Chronic Hepatitis B with severe liver impairment' }],
};

const paracetamolCandidate = [{
  generic_name: 'Paracetamol',
  brand_names: ['Dolo 650'],
  cdsco_schedule: 'OTC',
  indications: ['fever'],
}];

const validationComorbidity = validator.validateCandidates(paracetamolCandidate, profileHepatitis);
assert.strictEqual(validationComorbidity.contraindicated.length, 1, 'Must flag Paracetamol in severe liver disease');
console.log('  ✅ Organ impairment check passed:', validationComorbidity.contraindicated[0].reasons[0]);

console.log('\n========================================================================');
console.log('  ALL 5 MODULE 2 VERIFICATION TESTS PASSED! 🎉');
console.log('========================================================================\n');
