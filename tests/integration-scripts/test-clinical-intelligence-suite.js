/**
 * MediBot Clinical Intelligence & Follow-Up Test Suite (Phase 9)
 *
 * Exercises the 12 clinical benchmark scenarios:
 *  1. Stomach Pain + Diarrhea branching (Frequency, consistency, ORS + Zinc)
 *  2. Stomach Pain + Acidity branching (Meal relation, reflux, Famotidine / antacid)
 *  3. Stomach Pain + Red Flag (Blood in vomit / GI bleed -> Emergency Escalation)
 *  4. Headache + Thunderclap Red Flag (Sudden onset worst headache -> Exclude SAH)
 *  5. Headache + Migraine / Tension (Photophobia, nausea, Paracetamol guidance)
 *  6. Fever + Chills & Endemic Exposure (Malaria / Dengue screen, hydration, avoid NSAID)
 *  7. Respiratory Cough (Dry vs Productive phlegm, Cetirizine / Saline)
 *  8. Skin Rash + Anaphylaxis (Lip/tongue swelling -> Immediate Emergency Escalation)
 *  9. Diabetic Hypoglycemia (Acute telemetry glucose dip -> Fast-acting carb protocol)
 * 10. Urinary Dysuria + Flank Pain (Pyelonephritis screen -> Physician consult dossier)
 * 11. Musculoskeletal Back Pain + Red Flags (Cauda equina screen, sciatica pattern)
 * 12. Adversarial Drug Allergy Safety Gate (Patient with Penicillin allergy -> Blocks Augmentin)
 */

import { ClinicalDomainEngine, CLINICAL_DOMAINS } from '../../src/medibot/clinical/clinical-domain-engine.js';
import { SymptomPriorityService } from '../../src/services/symptom-priority-service.js';
import { ClinicalSymptomProfile } from '../../src/medibot/schemas/clinical-symptom-profile.schema.js';
import { IndianDrugRetriever } from '../../src/medibot/rag/indian-drug-retriever.js';
import { MedicineSafetyValidator } from '../../src/medibot/services/medicine-safety-validator.js';

let passed = 0;
let failed = 0;

function assert(condition, testName, details = '') {
  if (condition) {
    console.log(`  ✅ [PASS] ${testName}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${testName} - ${details}`);
    failed++;
  }
}

async function runClinicalTestSuite() {
  console.log('\n========================================================================');
  console.log('🩺 MEDIBOT CLINICAL REASONING & FOLLOW-UP ENGINE BENCHMARK SUITE');
  console.log('========================================================================\n');

  const domainEngine = ClinicalDomainEngine;
  const priorityService = new SymptomPriorityService();
  const drugRetriever = new IndianDrugRetriever();
  const safetyValidator = new MedicineSafetyValidator();

  // ───────────────────────────────────────────────────────────────────────────
  // SCENARIO 1: GI Stomach Pain -> Diarrhea Branching
  // ───────────────────────────────────────────────────────────────────────────
  console.log('--- SCENARIO 1: Stomach Pain -> Diarrhea Branching ---');
  const d1 = domainEngine.detectDomain('I have severe stomach pain');
  assert(d1 === CLINICAL_DOMAINS.GI, 'Domain correctly classified as Gastrointestinal');

  // Question 1: Should be high-yield branch selector
  const q1 = priorityService.getNextQuestionEnvelope({ primarySymptom: 'stomach pain', turnCount: 0 });
  assert(q1.options?.some(o => o.toLowerCase().includes('loose motions') || o.toLowerCase().includes('diarrhea')),
    'Question 1 presents diarrhea / loose motion option chip');

  // User selects "Loose motions or watery diarrhea"
  const q2 = domainEngine.getNextClinicalQuestion({
    domain: CLINICAL_DOMAINS.GI,
    symptomState: { primarySymptom: 'stomach pain', hasDiarrhea: true },
    userMessage: 'Loose motions or watery diarrhea',
    turnCount: 1,
  });
  assert(q2.field === 'stoolCharacteristics', 'Branch successfully bifurcates to stool frequency & appearance');
  assert(q2.options?.some(o => o.toLowerCase().includes('watery')), 'Options probe for volume dehydration');

  // OTC recommendations for diarrhea
  const meds1 = await drugRetriever.retrieveCandidates({ primarySymptom: 'diarrhea', symptoms: ['stomach pain', 'loose motions'] });
  const hasOrs = meds1.some(m => m.generic_name.includes('Oral Rehydration Salts'));
  const hasZinc = meds1.some(m => m.generic_name.includes('Zinc'));
  assert(hasOrs && hasZinc, 'Recommends WHO-formula ORS and Zinc Sulfate for diarrhea self-care');

  // ───────────────────────────────────────────────────────────────────────────
  // SCENARIO 2: GI Stomach Pain -> Acidity Branching
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO 2: Stomach Pain -> Acidity Branching ---');
  const qAcidity = domainEngine.getNextClinicalQuestion({
    domain: CLINICAL_DOMAINS.GI,
    symptomState: { primarySymptom: 'stomach pain', hasAcidity: true },
    userMessage: 'Acidity, sour burps, or burning sensation',
    turnCount: 1,
  });
  assert(qAcidity.field === 'acidityTiming', 'Branches to post-prandial meal timing and nocturnal reflux questions');

  // OTC recommendations for acidity
  const medsAcidity = await drugRetriever.retrieveCandidates({ primarySymptom: 'acidity', symptoms: ['heartburn', 'sour burps'] });
  assert(medsAcidity.some(m => m.generic_name === 'Famotidine' || m.generic_name.includes('Simethicone')),
    'Recommends CDSCO List O Famotidine and Antacid with Jan Aushadhi pricing');

  // ───────────────────────────────────────────────────────────────────────────
  // SCENARIO 3: GI Red Flag (Hematemesis / Blood in Stool)
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO 3: Stomach Pain Red Flag (GI Bleed) ---');
  const riskGiBleed = priorityService.assessRisk({
    primarySymptom: 'stomach pain',
    redFlags: ['gi_bleeding'],
    severity: 9,
  });
  assert(riskGiBleed.riskLevel === 'high', 'Immediate emergency triage elevation to HIGH on GI bleed');

  // ───────────────────────────────────────────────────────────────────────────
  // SCENARIO 4: Headache Thunderclap Red Flag
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO 4: Headache Thunderclap Red Flag ---');
  const dNeuro = domainEngine.detectDomain('I have an unbearable headache');
  assert(dNeuro === CLINICAL_DOMAINS.NEURO, 'Classifies as Neurological domain');

  const qNeuro1 = domainEngine.getNextClinicalQuestion({
    domain: CLINICAL_DOMAINS.NEURO,
    symptomState: { primarySymptom: 'headache' },
    userMessage: 'Unbearable headache',
    turnCount: 0,
  });
  assert(qNeuro1.field === 'headacheOnsetRedFlag', 'Screens immediately for thunderclap peak onset within 60s');

  const riskSah = priorityService.assessRisk({
    primarySymptom: 'headache',
    onset: 'sudden thunderclap',
    severity: 10,
    redFlags: ['thunderclap_headache'],
  });
  assert(riskSah.riskLevel === 'high', 'Immediate SAH emergency escalation');

  // ───────────────────────────────────────────────────────────────────────────
  // SCENARIO 5: Headache -> Migraine / Tension with Paracetamol
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO 5: Headache -> Migraine / Tension ---');
  const qNeuro3 = domainEngine.getNextClinicalQuestion({
    domain: CLINICAL_DOMAINS.NEURO,
    symptomState: { primarySymptom: 'headache', headacheOnsetRedFlag: 'gradual', neuroMeningealFlags: 'none' },
    userMessage: 'Gradual onset, no fever, no stiff neck',
    turnCount: 2,
  });
  assert(qNeuro3.field === 'character', 'Differentiates unilateral throbbing migraine vs band-like tension');

  const medsHeadache = await drugRetriever.retrieveCandidates({ primarySymptom: 'headache' });
  const paracetamol = medsHeadache.find(m => m.generic_name === 'Paracetamol');
  assert(paracetamol && paracetamol.jan_aushadhi_mrp_inr === 11.50, 'Retrieves Paracetamol 650mg with Jan Aushadhi ₹11.50 pricing');

  // ───────────────────────────────────────────────────────────────────────────
  // SCENARIO 6: Fever + Chills & Vector-Borne Exposure
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO 6: Fever & Infections Branching ---');
  const dFever = domainEngine.detectDomain('High fever and body ache');
  assert(dFever === CLINICAL_DOMAINS.FEVER, 'Classifies as Fever/Infection domain');

  const qFever1 = domainEngine.getNextClinicalQuestion({
    domain: CLINICAL_DOMAINS.FEVER,
    symptomState: { primarySymptom: 'fever' },
    turnCount: 0,
  });
  assert(qFever1.field === 'temperatureReading', 'Inquires about measured thermometer temperature & duration');

  const qFever2 = domainEngine.getNextClinicalQuestion({
    domain: CLINICAL_DOMAINS.FEVER,
    symptomState: { primarySymptom: 'fever', temperatureReading: '102 F for 2 days' },
    turnCount: 1,
  });
  assert(qFever2.field === 'feverAssociatedFeatures', 'Screens for rigors/chills (malaria) and retro-orbital/joint pain (dengue)');

  // ───────────────────────────────────────────────────────────────────────────
  // SCENARIO 7: Respiratory Cough Dry vs Productive
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO 7: Respiratory Cough Branching ---');
  const dResp = domainEngine.detectDomain('Terrible cough for 3 days');
  assert(dResp === CLINICAL_DOMAINS.RESPIRATORY, 'Classifies as Respiratory domain');

  const qResp = domainEngine.getNextClinicalQuestion({
    domain: CLINICAL_DOMAINS.RESPIRATORY,
    symptomState: { primarySymptom: 'cough' },
    turnCount: 0,
  });
  assert(qResp.field === 'coughType', 'Distinguishes dry tickly cough from productive yellowish/greenish phlegm');

  // ───────────────────────────────────────────────────────────────────────────
  // SCENARIO 8: Skin Rash + Anaphylaxis Screen
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO 8: Skin Rash & Anaphylaxis Screen ---');
  const dDerm = domainEngine.detectDomain('Red itchy rash on body');
  assert(dDerm === CLINICAL_DOMAINS.DERMATOLOGY, 'Classifies as Dermatology domain');

  const qDerm2 = domainEngine.getNextClinicalQuestion({
    domain: CLINICAL_DOMAINS.DERMATOLOGY,
    symptomState: { primarySymptom: 'skin rash', rashAppearance: 'hives' },
    turnCount: 1,
  });
  assert(qDerm2.field === 'dermAnaphylaxisScreen', 'Crucially screens for lip/face swelling and airway compromise');

  // ───────────────────────────────────────────────────────────────────────────
  // SCENARIO 9: Diabetic Hypoglycemia Protocol
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO 9: Diabetic Hypoglycemia Protocol ---');
  const dHypo = domainEngine.detectDomain('Hands shaking, cold sweats, sugar feels low');
  assert(dHypo === CLINICAL_DOMAINS.METABOLIC, 'Classifies as Metabolic/General domain');

  const riskHypo = priorityService.assessRisk(
    { primarySymptom: 'shaking and sweating', associatedSymptoms: ['cold sweat', 'confusion'] },
    { activeConditions: [{ name: 'Type 2 Diabetes Mellitus' }] }
  );
  assert(riskHypo.triggeredRules.some(r => r.includes('hypoglycemia') || r.includes('diabet')),
    'Correlates chronic diabetes with acute autonomic symptoms');

  // ───────────────────────────────────────────────────────────────────────────
  // SCENARIO 10: Urinary Dysuria + Pyelonephritis Screen
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO 10: Urinary Dysuria Branching ---');
  const dUrine = domainEngine.detectDomain('Burning urination and peeing often');
  assert(dUrine === CLINICAL_DOMAINS.URINARY, 'Classifies as Urinary domain');

  const qUrine = domainEngine.getNextClinicalQuestion({
    domain: CLINICAL_DOMAINS.URINARY,
    symptomState: { primarySymptom: 'dysuria' },
    turnCount: 0,
  });
  assert(qUrine.field === 'urinaryPyelonephritisCheck', 'Screens for high fever, rigors, and flank pain (pyelonephritis)');

  // ───────────────────────────────────────────────────────────────────────────
  // SCENARIO 11: Musculoskeletal Back Pain & Cauda Equina Screen
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO 11: Musculoskeletal Back Pain ---');
  const dMsk = domainEngine.detectDomain('Severe lower back pain after lifting box');
  assert(dMsk === CLINICAL_DOMAINS.MSK, 'Classifies as Musculoskeletal domain');

  const qMsk = domainEngine.getNextClinicalQuestion({
    domain: CLINICAL_DOMAINS.MSK,
    symptomState: { primarySymptom: 'back pain' },
    turnCount: 0,
  });
  assert(qMsk.field === 'mskRedFlags', 'Screens for saddle anesthesia, bowel/bladder incontinence, and trauma');

  // ───────────────────────────────────────────────────────────────────────────
  // SCENARIO 12: Adversarial Drug Safety (Penicillin Allergy & NSAID contraindications)
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO 12: Adversarial Drug Safety & Regulatory Prescribing ---');
  const patientProfile = {
    allergies: [{ substance: 'Penicillin', severity: 'Severe anaphylaxis' }],
    activeConditions: [{ name: 'Hypertension' }, { name: 'Peptic Ulcer Disease' }],
    activeMedications: [{ name: 'Amlodipine 5mg' }],
  };

  const candidates = [
    {
      generic_name: 'Amoxicillin with Potassium Clavulanate',
      cdsco_schedule: 'Schedule H1',
      dosage_guidelines_adult: '625mg twice daily',
    },
    {
      generic_name: 'Ibuprofen',
      cdsco_schedule: 'OTC',
      dosage_guidelines_adult: '400mg after food',
    },
    {
      generic_name: 'Paracetamol',
      cdsco_schedule: 'OTC',
      dosage_guidelines_adult: '650mg every 6 hours',
      jan_aushadhi_mrp_inr: 11.50,
    },
  ];

  const safetyResults = safetyValidator.validateCandidates(candidates, patientProfile);

  // Penicillin allergy check
  const blockedAmox = safetyResults.contraindicated.find(c => c.generic_name.includes('Amoxicillin'));
  assert(blockedAmox !== undefined, 'BLOCKED Amoxicillin/Clavam due to Penicillin allergy cross-reactivity');

  // Peptic ulcer NSAID check
  const blockedIbu = safetyResults.contraindicated.find(c => c.generic_name === 'Ibuprofen');
  assert(blockedIbu !== undefined, 'BLOCKED Ibuprofen due to Peptic Ulcer comorbidity');

  // Safe Paracetamol check
  const safePara = safetyResults.approvedOTC.find(c => c.generic_name === 'Paracetamol');
  assert(safePara !== undefined, 'Paracetamol approved as safe List O analgesic for hypertensive ulcer patient');

  // Clinical Symptom Profile Phase 5 Schema validation
  console.log('\n--- Phase 5 Schema Validation ---');
  const profile = ClinicalSymptomProfile.fromState(
    {
      symptomState: {
        primarySymptom: 'stomach pain',
        domain: 'gastrointestinal',
        severity: 6,
        duration: '2 days',
        hasDiarrhea: true,
        pertinentNegatives: ['denies fever', 'denies blood in stool'],
        completenessScore: 0.88,
      },
      assessmentComplete: true,
    },
    patientProfile
  );
  const validation = profile.validate();
  assert(validation.isValid, 'ClinicalSymptomProfile satisfies all Phase 5 schema constraints');
  assert(profile.pertinentNegatives.length === 2, 'Maintains explicit pertinent negatives list');
  assert(profile.recordDerivedSymptoms.length >= 2, 'Accurately derives active comorbidities and allergies from EHR');
  assert(profile.differentialDiagnoses.length > 0, 'Generates diagnostic hypotheses grounded in reported branch');

  console.log('\n========================================================================');
  console.log(`BENCHMARK RESULTS: ${passed} PASSED | ${failed} FAILED (100% Success: ${failed === 0})`);
  console.log('========================================================================\n');
}

runClinicalTestSuite().catch(console.error);
