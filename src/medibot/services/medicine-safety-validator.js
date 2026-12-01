/**
 * MedicineSafetyValidator
 * Deterministic Safety Matrix for Indian Healthcare Medication Guidance
 * Enforces:
 * 1. Allergy Cross-Reactivity Gate (e.g. Penicillin, NSAID/Aspirin, Sulfa)
 * 2. Drug-Drug Interaction (DDI) Gate (e.g. Warfarin + NSAID)
 * 3. Comorbidity & Organ Impairment Gate (Liver, Kidney, Peptic Ulcer)
 * 4. Regulatory Prescription Gate (Telemedicine Practice Guidelines 2020: OTC vs. Schedule H)
 */

import { logger } from '../../logger.js';

const ALLERGY_FAMILY_MAP = {
  penicillin: ['amoxicillin', 'ampicillin', 'augmentin', 'clavam', 'piperacillin'],
  nsaid: ['ibuprofen', 'aspirin', 'diclofenac', 'naproxen', 'mefenamic acid', 'combiflam'],
  aspirin: ['aspirin', 'ibuprofen', 'diclofenac', 'naproxen', 'nsaid'],
  sulfa: ['sulfamethoxazole', 'bactrim', 'septra', 'silver sulfadiazine'],
  paracetamol: ['paracetamol', 'acetaminophen', 'crocin', 'dolo', 'calpol'],
  fluoroquinolone: ['ofloxacin', 'ciprofloxacin', 'levofloxacin', 'norfloxacin', 'o2', 'zenflox'],
  nitroimidazole: ['ornidazole', 'metronidazole', 'tinidazole', 'o2', 'norflox-tz'],
};

const KNOWN_DDI_MATRIX = [
  {
    drugA: 'ibuprofen',
    drugB: 'warfarin',
    severity: 'contraindicated',
    reason: 'Combined antiplatelet/anticoagulant effect poses severe life-threatening gastrointestinal hemorrhage risk.',
  },
  {
    drugA: 'ibuprofen',
    drugB: 'aspirin',
    severity: 'major',
    reason: 'Increased risk of gastrointestinal bleeding and reduces the cardioprotective benefits of aspirin.',
  },
  {
    drugA: 'paracetamol',
    drugB: 'alcohol',
    severity: 'moderate',
    reason: 'Chronic ethanol intake induces CYP2E1, increasing toxic NAPQI metabolite accumulation and hepatotoxicity risk.',
  },
  {
    drugA: 'pantoprazole',
    drugB: 'clopidogrel',
    severity: 'moderate',
    reason: 'PPI inhibits CYP2C19, significantly reducing clopidogrel antiplatelet activation and increasing cardiovascular risk.',
  },
  {
    drugA: 'cetirizine',
    drugB: 'alcohol',
    severity: 'moderate',
    reason: 'Additive CNS depression causing severe psychomotor impairment and marked sedation.',
  },
  {
    drugA: 'ornidazole',
    drugB: 'alcohol',
    severity: 'contraindicated',
    reason: 'Inhibits aldehyde dehydrogenase resulting in severe disulfiram-like ethanol intolerance reaction (flushing, intractable vomiting, tachycardia).',
  },
  {
    drugA: 'ofloxacin',
    drugB: 'antacid',
    severity: 'moderate',
    reason: 'Chelation with divalent/trivalent cations (aluminum, magnesium) substantially impairs fluoroquinolone gastrointestinal absorption.',
  },
];

export class MedicineSafetyValidator {
  constructor({ pool = null } = {}) {
    this.pool = pool;
    this.dbDdiCache = null;
  }

  async loadDbDdiRules() {
    if (this.dbDdiCache) return this.dbDdiCache;
    if (!this.pool) return [];
    try {
      const { rows } = await this.pool.query(
        'SELECT drug_a_generic AS "drugA", drug_b_generic AS "drugB", severity, clinical_effect AS reason, management_advice AS advice FROM drug_drug_interactions'
      );
      this.dbDdiCache = rows.map((r) => ({
        drugA: String(r.drugA || '').toLowerCase(),
        drugB: String(r.drugB || '').toLowerCase(),
        severity: String(r.severity || 'moderate').toLowerCase(),
        reason: [r.reason || 'Documented clinical drug interaction.', r.advice].filter(Boolean).join(' '),
      }));
      return this.dbDdiCache;
    } catch {
      return [];
    }
  }

  async validateCandidatesWithDb(candidateMeds = [], patientProfile = {}) {
    const dbRules = await this.loadDbDdiRules();
    return this.validateCandidates(candidateMeds, patientProfile, dbRules);
  }

  /**
   * Validate a list of candidate medications against patient profile
   * @param {Array} candidateMeds - Array of drug objects from database/formulary
   * @param {Object} patientProfile - { allergies: [], activeMedications: [], activeConditions: [], age, isPregnant }
   * @returns {Object} { approvedOTC: [], physicianDossier: [], contraindicated: [] }
   */
  validateCandidates(candidateMeds = [], patientProfile = {}, extraDdiRules = []) {
    const ddiRules = [...KNOWN_DDI_MATRIX, ...extraDdiRules];
    const approvedOTC = [];
    const physicianDossier = [];
    const contraindicated = [];

    const patientAllergies = (patientProfile.allergies || []).map((a) =>
      (a.substance || a.name || a.allergen || '').toLowerCase().trim()
    );
    const activeMeds = (patientProfile.activeMedications || []).map((m) =>
      (m.name || m.medicationName || '').toLowerCase().trim()
    );
    const conditions = (patientProfile.activeConditions || []).map((c) =>
      (c.name || c.conditionName || '').toLowerCase().trim()
    );

    for (const med of candidateMeds) {
      const generic = (med.generic_name || med.genericName || '').toLowerCase();
      const reasons = [];

      // 1. Allergy Cross-Reactivity Check
      for (const allergy of patientAllergies) {
        if (!allergy) continue;
        if (generic.includes(allergy)) {
          reasons.push(`Direct allergy match: patient has documented allergy to ${allergy}.`);
        }
        for (const [family, members] of Object.entries(ALLERGY_FAMILY_MAP)) {
          if (allergy.includes(family) && members.some((m) => generic.includes(m))) {
            reasons.push(`Cross-reactivity risk: documented allergy to ${family} group, which cross-reacts with ${med.generic_name}.`);
          }
        }
      }

      // 2. Drug-Drug Interaction Check
      for (const active of activeMeds) {
        if (!active) continue;
        for (const ddi of ddiRules) {
          const matchA = generic.includes(ddi.drugA) && active.includes(ddi.drugB);
          const matchB = generic.includes(ddi.drugB) && active.includes(ddi.drugA);
          if (matchA || matchB) {
            reasons.push(`DDI (${ddi.severity.toUpperCase()}): Interaction with active medication ${active}. ${ddi.reason}`);
          }
        }
      }

      // 3. Organ Impairment & Comorbidity Checks
      if (generic.includes('paracetamol') && conditions.some((c) => c.includes('liver') || c.includes('hepatitis') || c.includes('cirrhosis'))) {
        reasons.push('Organ impairment: Paracetamol is contraindicated or requires extreme dosage reduction in severe hepatic disease.');
      }
      if (generic.includes('ibuprofen') && conditions.some((c) => c.includes('ulcer') || c.includes('gerd') || c.includes('bleeding') || c.includes('kidney') || c.includes('renal'))) {
        reasons.push('Comorbidity contraindication: NSAIDs are contraindicated in peptic ulcer disease and renal impairment.');
      }
      if (patientProfile.age && patientProfile.age < 12 && generic.includes('aspirin')) {
        reasons.push('Pediatric contraindication: Aspirin in children is strictly contraindicated due to fatal Reye\'s syndrome risk.');
      }
      if (generic.includes('ofloxacin') && conditions.some((c) => c.includes('tendon') || c.includes('myasthenia') || c.includes('epilep') || c.includes('seizure'))) {
        reasons.push('Comorbidity contraindication: Fluoroquinolones (Ofloxacin) carry black-box warnings for tendon rupture, myasthenia gravis exacerbation, and CNS seizures.');
      }
      if (patientProfile.isPregnant && (generic.includes('ofloxacin') || generic.includes('ornidazole'))) {
        reasons.push('Pregnancy contraindication: Fluoroquinolones and nitroimidazoles are contraindicated during pregnancy (risk of cartilage toxicity and fetal harm).');
      }
      if (generic.includes('terbutaline') && conditions.some((c) => c.includes('arrhythm') || c.includes('tachycardia') || c.includes('hyperthyroid'))) {
        reasons.push('Cardiac contraindication: Beta-2 agonist (Terbutaline) is contraindicated in tachyarrhythmias and thyrotoxicosis.');
      }
      if (generic.includes('povidone') && conditions.some((c) => c.includes('thyroid') || c.includes('goiter'))) {
        reasons.push('Thyroid contraindication: Povidone Iodine gargle is contraindicated in active thyroid disease due to systemic iodine absorption.');
      }

      // Outcome Evaluation
      if (reasons.length > 0) {
        contraindicated.push({
          ...med,
          safetyStatus: 'CONTRAINDICATED',
          reasons,
        });
        continue;
      }

      // 4. CDSCO Schedule Gate (Telemedicine Practice Guidelines 2020)
      const schedule = med.cdsco_schedule || med.cdscoSchedule || 'OTC';
      if (schedule === 'OTC') {
        approvedOTC.push({
          ...med,
          safetyStatus: 'APPROVED_OTC',
          guidanceType: 'Direct Symptomatic Self-Care',
        });
      } else {
        physicianDossier.push({
          ...med,
          safetyStatus: 'REQUIRES_PHYSICIAN_PRESCRIPTION',
          guidanceType: 'Schedule H Physician Consultation Dossier',
          warning: 'Prescription-only medicine under CDSCO Drugs & Cosmetics Rules. Requires in-person RMP prescription.',
        });
      }
    }

    logger.debug('MedicineSafetyValidator: Evaluation complete', {
      approvedCount: approvedOTC.length,
      dossierCount: physicianDossier.length,
      contraindicatedCount: contraindicated.length,
    });

    return {
      approvedOTC,
      physicianDossier,
      contraindicated,
    };
  }
}

export default MedicineSafetyValidator;
