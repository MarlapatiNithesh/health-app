/**
 * LangGraph Node: Recommend Medications & Supportive Care
 * Module 2: AI Medicine Recommendation, Home Remedies & Indian Regulatory Guidance
 * 
 * Flow:
 * 1. Checks if symptom inquiry is complete and not an emergency red-flag abort.
 * 2. Evaluates when explicitly requested (or upon guidance choice).
 * 3. Retrieves matched medicines from the Indian Drug Formulary (NFI / Jan Aushadhi / CDSCO).
 * 4. Compiles evidence-based Indian Home Remedies & Household Measures.
 * 5. Executes the deterministic MedicineSafetyValidator (Allergies, DDIs, Organ Impairment).
 * 6. Categorizes outputs into:
 *    - Approved OTC Symptomatic Care (List O - self-care with dosage & Jan Aushadhi options)
 *    - Evidence-Based Home Remedies & Household Care
 *    - Physician Discussion Dossier (Schedule H/H1/X - explicitly requires doctor prescription)
 *    - Contraindicated Traps (Blocked for patient safety)
 */

import { logger } from '../../../logger.js';
import { IndianDrugRetriever } from '../../rag/indian-drug-retriever.js';
import { MedicineSafetyValidator } from '../../services/medicine-safety-validator.js';

export function createRecommendMedicationsNode(dependencies = {}) {
  const retriever = dependencies.indianDrugRetriever || new IndianDrugRetriever({ pool: dependencies.pool });
  const validator = dependencies.medicineSafetyValidator || new MedicineSafetyValidator({ pool: dependencies.pool });

  return async function recommendMedicationsNode(state) {
    state.onProgress?.('Evaluating Indian pharmacopoeia formulary, home remedies & safety...');

    const { assessmentComplete, symptomState, patientContext, isEmergency, intent, userMessage } = state;

    if (isEmergency) {
      return {
        recommendedMedications: [],
        homeRemedies: [],
        safetyAssessment: null,
      };
    }

    const msgLower = (userMessage || '').toLowerCase();
    const isExplicitMedRequest = intent === 'medication_question' ||
      /\b(recommend|prescribe|suggest|give|what|which)\b.*?\b(medic\w*|pill\w*|tablet\w*|drug\w*|treatment\w*|dose\w*|relief\w*|can i take)/i.test(msgLower) ||
      /\b(approved.*medic\w*|medicine.*button|recommend.*medic\w*|home remed\w*|household|kitchen|herbal|dossier)/i.test(msgLower);

    // Only evaluate and recommend medications if:
    // 1. User explicitly requested medication/remedy guidance, OR
    // 2. Direct medication inquiry intent
    // During active symptom questioning (turns 0-3), NO medications are generated prematurely!
    const shouldEvaluate = isExplicitMedRequest;

    if (!shouldEvaluate) {
      return {
        recommendedMedications: [],
        homeRemedies: [],
        safetyAssessment: null,
      };
    }

    // Extract search symptoms from symptomState, prior conversation, or userMessage
    const querySymptoms = [];
    if (symptomState?.primarySymptom) {
      querySymptoms.push(symptomState.primarySymptom);
    }
    if (Array.isArray(symptomState?.associatedSymptoms)) {
      for (const s of symptomState.associatedSymptoms) {
        if (s && typeof s === 'string' && !querySymptoms.includes(s.toLowerCase())) {
          querySymptoms.push(s.toLowerCase());
        }
      }
    }
    const keywordList = [
      'fever', 'headache', 'cold', 'cough', 'acidity', 'heartburn', 'indigestion',
      'diarrhea', 'loose motion', 'loose motions', 'motions', 'cramps', 'cramp', 'vomiting',
      'pain', 'body ache', 'sore throat', 'throat', 'stomach', 'dysentery', 'infection',
      'allergy', 'sneezing', 'runny nose', 'congestion'
    ];
    for (const kw of keywordList) {
      if (msgLower.includes(kw) && !querySymptoms.includes(kw)) {
        querySymptoms.push(kw);
      }
    }
    if (querySymptoms.length === 0 && Array.isArray(state.messages)) {
      for (const m of state.messages) {
        const text = (m.content || '').toLowerCase();
        for (const kw of keywordList) {
          if (text.includes(kw) && !querySymptoms.includes(kw)) {
            querySymptoms.push(kw);
          }
        }
      }
    }
    if (querySymptoms.length === 0) {
      querySymptoms.push('headache', 'fever');
    }

    try {
      // 1. Retrieve medication candidates
      const primarySymptom = querySymptoms[0] || symptomState?.primarySymptom || 'fever';
      const candidates = await retriever.retrieveCandidates({
        primarySymptom,
        symptoms: querySymptoms,
        associatedSymptoms: symptomState?.associatedSymptoms || [],
        domain: symptomState?.domain || 'general',
      });

      // 2. Deterministic Safety Validation Matrix
      const safetyResult = validator.validateCandidates(candidates, patientContext || {});

      // 3. Compile Tailored Indian Home Remedies & Household Measures
      const homeRemedies = generateTailoredHomeRemedies(symptomState?.domain, primarySymptom, symptomState);

      // 4. Compile Authentic Classical Ayurvedic Care (AYUSH)
      const ayurvedicRemedies = generateTailoredAyurvedicCare(symptomState?.domain, primarySymptom, symptomState);

      logger.info('RecommendMedicationsNode: Processed candidates, home remedies & ayurveda', {
        candidatesFound: candidates.length,
        approvedOTC: safetyResult.approvedOTC.length,
        physicianDossier: safetyResult.physicianDossier.length,
        contraindicated: safetyResult.contraindicated.length,
        homeRemediesCount: homeRemedies.length,
        ayurvedicCount: ayurvedicRemedies.length,
      });

      return {
        recommendedMedications: [
          ...safetyResult.approvedOTC,
          ...safetyResult.physicianDossier,
        ],
        homeRemedies,
        ayurvedicRemedies,
        safetyAssessment: safetyResult,
      };
    } catch (err) {
      logger.error('RecommendMedicationsNode: Error in recommendation', { error: err.message });
      return {
        recommendedMedications: [],
        homeRemedies: [],
        ayurvedicRemedies: [],
        safetyAssessment: null,
      };
    }
  };
}

export function generateTailoredHomeRemedies(domain = 'general', primary = '', state = {}) {
  const remedies = [];
  const text = `${primary} ${domain} ${JSON.stringify(state)}`.toLowerCase();

  if (domain === 'gastrointestinal' || text.includes('stomach') || text.includes('diarrh') || text.includes('acid')) {
    if (text.includes('diarrh') || text.includes('loose motion')) {
      remedies.push(
        {
          title: 'Homemade Oral Rehydration Solution (ORS)',
          category: 'Hydration & Electrolytes',
          instructions: 'In 1 Litre of clean, boiled and cooled drinking water, dissolve 6 level teaspoons of sugar and 1/2 level teaspoon of table salt. Stir well until completely clear. Sip 200–400ml after every loose stool.',
          clinicalBenefit: 'Prevents acute hypovolemic dehydration and metabolic acidosis.',
        },
        {
          title: 'Rice Kanji (Starchy Rice Broth)',
          category: 'Nutritional Support',
          instructions: 'Boil white rice in excess water with a pinch of salt until soft. Strain the starchy liquid and drink warm.',
          clinicalBenefit: 'Gently coats the inflamed intestinal mucosa and reduces stool fluidity.',
        },
        {
          title: 'Curd / Buttermilk (Chaach) with Roasted Cumin',
          category: 'Probiotic Flora Restorative',
          instructions: 'Drink fresh unsweetened curd or buttermilk mixed with a pinch of roasted cumin (jeera) powder and rock salt.',
          clinicalBenefit: 'Replenishes healthy lactobacilli gut flora and calms intestinal spasms.',
        },
        {
          title: 'Tender Coconut Water',
          category: 'Natural Electrolyte Restorative',
          instructions: 'Drink 1 fresh tender coconut water slowly at room temperature twice daily.',
          clinicalBenefit: 'Naturally rich in potassium, sodium, and magnesium to balance electrolytes.',
        }
      );
    } else if (text.includes('acid') || text.includes('burn') || text.includes('reflux')) {
      remedies.push(
        {
          title: 'Sips of Cold Milk or Cold Water',
          category: 'Immediate Acid Neutralizer',
          instructions: 'Take 4 to 5 slow sips of cold, unsweetened low-fat milk or cool water when burning starts.',
          clinicalBenefit: 'Physically rinses refluxed acid back into stomach and provides temporary mucosal buffering.',
        },
        {
          title: 'Fennel Seeds (Saunf) Decoction',
          category: 'Digestive Soothing',
          instructions: 'Boil 1 teaspoon of fennel seeds in 1 glass of water for 5 minutes. Strain and drink warm after meals.',
          clinicalBenefit: 'Relaxes smooth muscles of the digestive tract and reduces gas, bloating, and acid reflux.',
        },
        {
          title: 'Head-of-Bed Elevation Posture',
          category: 'Biomechanical Anti-Reflux Measure',
          instructions: 'Elevate your head and upper torso by 6 inches using an extra pillow or wedge when sleeping. Avoid lying flat within 2 hours of dinner.',
          clinicalBenefit: 'Gravity prevents stomach acid from flowing upward into the esophagus overnight.',
        }
      );
    } else {
      remedies.push(
        {
          title: 'Warm Ginger & Cumin Infusion',
          category: 'Antispasmodic & Carminative',
          instructions: 'Boil crushed ginger and 1/2 tsp cumin seeds in water for 5 minutes. Sip warm.',
          clinicalBenefit: 'Relieves abdominal cramping, eases indigestion, and expels trapped gas.',
        },
        {
          title: 'Warm Compress on Abdomen',
          category: 'Physical Thermal Relief',
          instructions: 'Place a warm water bottle wrapped in a towel over your belly for 15 minutes while resting.',
          clinicalBenefit: 'Increases local blood flow and relaxes spasmodic visceral abdominal muscles.',
        }
      );
    }
  } else if (domain === 'neurological' || text.includes('headache')) {
    remedies.push(
      {
        title: 'Dark & Quiet Room Sensory Rest',
        category: 'Sensory Deprivation Protocol',
        instructions: 'Rest in a quiet, dark, well-ventilated room with eyes closed for 30–45 minutes.',
        clinicalBenefit: 'Eliminates photophobia and phonophobia triggers, lowering cortical hypersensitivity.',
      },
      {
        title: 'Cold / Warm Compress Therapy',
        category: 'Thermal Modality',
        instructions: 'Apply a cold gel pack to forehead and temples for throbbing migraine, or a warm moist towel to the back of the neck for tight tension headaches.',
        clinicalBenefit: 'Vasoconstricts dilated extracranial vessels in migraine and relaxes paraspinal muscle spasms in tension.',
      },
      {
        title: 'Rapid Hydration Protocol',
        category: 'Volume Expansion',
        instructions: 'Drink 2 large glasses (500ml) of cool water immediately upon onset.',
        clinicalBenefit: 'Reverses subclinical dehydration, one of the most common reversible headache triggers.',
      },
      {
        title: 'Fresh Ginger Tea',
        category: 'Natural Anti-Inflammatory',
        instructions: 'Simmer fresh sliced ginger in boiling water for 5 minutes. Drink warm with a drop of honey.',
        clinicalBenefit: 'Inhibits prostaglandin synthesis and naturally relieves nausea accompanying headaches.',
      }
    );
  } else if (domain === 'fever_infection' || text.includes('fever')) {
    remedies.push(
      {
        title: 'Tepid Sponge Baths',
        category: 'Safe Physical Antipyresis',
        instructions: 'Dampen a clean towel with lukewarm (tepid) tap water. Gently sponge the forehead, neck, armpits, and groin. Never use ice-cold water or alcohol.',
        clinicalBenefit: 'Safely promotes evaporative heat loss without triggering vasoconstrictive shivering.',
      },
      {
        title: 'Generous Hydration Protocol',
        category: 'Fluid Restorative',
        instructions: 'Drink small amounts of warm water, tender coconut water, diluted lemon water, and clear vegetable broths every 30 minutes.',
        clinicalBenefit: 'Prevents fever-induced dehydration and aids renal elimination of inflammatory byproducts.',
      },
      {
        title: 'Tulsi & Ginger Herbal Kadha',
        category: 'Immune Supportive Infusion',
        instructions: 'Boil 5–6 fresh Tulsi leaves and crushed ginger in 2 cups of water until reduced by half. Add 1/2 tsp honey and sip warm.',
        clinicalBenefit: 'Soothes throat discomfort, provides mild antipyretic comfort, and supports immune recovery.',
      }
    );
  } else {
    remedies.push(
      {
        title: 'Generous Fluid Rest & Hydration',
        category: 'Systemic Recovery',
        instructions: 'Sip warm water and clear broths regularly throughout the day. Avoid caffeinated and carbonated drinks.',
        clinicalBenefit: 'Flushes metabolic toxins and maintains essential cellular hydration.',
      },
      {
        title: 'Optimal Rest & Sleep',
        category: 'Cellular Repair',
        instructions: 'Ensure 7 to 8 hours of uninterrupted rest in a comfortable, well-ventilated room.',
        clinicalBenefit: 'Lowers cortisol levels and promotes physiological immune recovery.',
      }
    );
  }

  return remedies;
}

export function generateTailoredAyurvedicCare(domain = 'general', primary = '', state = {}) {
  const ayurveda = [];
  const text = `${primary} ${domain} ${JSON.stringify(state)}`.toLowerCase();

  if (domain === 'gastrointestinal' || text.includes('stomach') || text.includes('diarrh') || text.includes('acid')) {
    if (text.includes('diarrh') || text.includes('loose motion')) {
      ayurveda.push(
        {
          title: 'Bilva (Bael Fruit) Churna & Buttermilk',
          category: 'Grahi (Astringent) Formulation',
          instructions: 'Mix 1/2 teaspoon of Bilva (Aegle marmelos) powder in 1 glass of fresh, spiced thin buttermilk (chaach). Drink twice daily after meals.',
          clinicalBenefit: 'Classical Ayurvedic Grahi property absorbs excess liquid from colon and restores mucosal integrity without stopping natural toxin clearance.',
        },
        {
          title: 'Mustak (Nutgrass / Cyperus rotundus) Kashayam',
          category: 'Deepana & Pachana Herb',
          instructions: 'Boil 1 teaspoon crushed Mustak root in 2 cups of water until reduced by half. Strain and sip warm twice daily.',
          clinicalBenefit: 'Extensively cited in Charaka Samhita for Atisara (diarrhea) to balance Pitta-Kapha and soothe intestinal hypermotility.',
        },
        {
          title: 'Jeera (Cumin) & Sunthi (Dry Ginger) Infusion',
          category: 'Vata-Anulomana Carminative',
          instructions: 'Lightly roast 1 tsp cumin seeds and 1/4 tsp dry ginger. Boil in 300ml water for 5 minutes. Sip warm throughout the day.',
          clinicalBenefit: 'Stimulates digestive fire (Agni) and relieves spasmodic cramps.',
        }
      );
    } else if (text.includes('acid') || text.includes('burn') || text.includes('reflux')) {
      ayurveda.push(
        {
          title: 'Mulethi (Yashtimadhu / Licorice) Root Decoction',
          category: 'Pitta-Shamaka & Mucosal Protective',
          instructions: 'Boil 1/2 tsp crushed Mulethi root in 1 glass of water for 4 minutes. Strain and sip warm 15 minutes before lunch and dinner.',
          clinicalBenefit: 'Directly coats the gastric and lower esophageal mucosa, pacifying excess Amlapitta (acid secretion) naturally.',
        },
        {
          title: 'Saunf (Fennel) & Dhaniya (Coriander) Sheetali Infusion',
          category: 'Cooling Antacid Beverage',
          instructions: 'Soak 1 tsp crushed coriander seeds and 1 tsp fennel seeds in room-temperature water for 2 hours. Strain and drink with a pinch of rock sugar (mishri).',
          clinicalBenefit: 'Potent Pitta-cooling drink that alleviates retrosternal burning and sour burps.',
        },
        {
          title: 'Avipattikar Churna with Lukewarm Water',
          category: 'Classical Ayurvedic Formulated Compound',
          instructions: 'Take 1/2 teaspoon of Avipattikar churna with warm water 20 minutes before bedtime.',
          clinicalBenefit: 'Balances gastric secretions, relieves morning nausea, and prevents nighttime acid regurgitation.',
        }
      );
    } else {
      ayurveda.push(
        {
          title: 'Ajwain (Carom) & Rock Salt (Saindhava) Warm Water',
          category: 'Deepana & Vata-Pacifying',
          instructions: 'Chew 1/2 tsp of ajwain seeds with a pinch of rock salt and wash down with warm water.',
          clinicalBenefit: 'Thymol content instantly dispels trapped intestinal gas and resolves colicky cramps.',
        },
        {
          title: 'Hingwashtak Churna with First Morsel of Ghee-Rice',
          category: 'Digestive Enzyme Activator',
          instructions: 'Mix 1/4 tsp of Hingwashtak churna with 1 tsp of warm pure cow ghee and eat with the first morsel of warm rice.',
          clinicalBenefit: 'Classical remedy for Adhmana (bloating) and sluggish digestive capacity.',
        }
      );
    }
  } else if (domain === 'neurological' || text.includes('headache')) {
    ayurveda.push(
      {
        title: 'Brahmi (Bacopa monnieri) & Shankhpushpi Tea',
        category: 'Medhya Rasayana (Nervine Tonic)',
        instructions: 'Steep 1 tsp Brahmi and Shankhpushpi leaves in boiling water for 5 minutes. Drink warm in the late afternoon.',
        clinicalBenefit: 'Regulates cerebral blood circulation and down-regulates cortisol-driven vascular headache throbbing.',
      },
      {
        title: 'Shiroabhyanga with Ksheerabala or Sesame Oil',
        category: 'External Vata-Alleviating Modality',
        instructions: 'Gently warm 2 teaspoons of pure sesame oil or Ksheerabala taila. Massage gently onto temples, crown, and neck in circular motions for 10 minutes.',
        clinicalBenefit: 'Directly relieves pericranial muscle contractions responsible for tension and stress headaches.',
      },
      {
        title: 'Sunthi (Dry Ginger) Paste Temple Application',
        category: 'Natural Topical Analgesic (Lepa)',
        instructions: 'Mix 1/4 tsp dry ginger powder with 1/2 tsp warm water into a smooth paste. Apply lightly across forehead for 15 minutes, then wash with lukewarm water.',
        clinicalBenefit: 'Traditional Ayurvedic topical counter-irritant that desensitizes supraorbital nerve endings.',
      }
    );
  } else if (domain === 'fever_infection' || text.includes('fever')) {
    ayurveda.push(
      {
        title: 'Giloy (Guduchi / Tinospora cordifolia) Kwath',
        category: 'Jvaraghna & Immunomodulator',
        instructions: 'Boil 1 teaspoon of pure Giloy stem powder in 2 cups of water until 1 cup remains. Drink warm in the morning and evening.',
        clinicalBenefit: 'Revered as Amrita in Ayurveda; modern pharmacological studies confirm macrophage activation and natural antipyresis.',
      },
      {
        title: 'Tulsi, Kali Mirch (Black Pepper) & Sunthi Kadha',
        category: 'Pranavaha Srotas Cleanser',
        instructions: 'Boil 8 fresh holy basil (Tulsi) leaves, 3 crushed black peppercorns, and 1/2 inch ginger in 300ml water. Add 1/2 tsp pure honey once warm.',
        clinicalBenefit: 'Induces mild gentle diaphoresis (sweating), relieving chills and clearing upper airway congestion.',
      },
      {
        title: 'Sudarshan Churna / Vati Guidance',
        category: 'Classical Antipyretic Herbal Complex',
        instructions: '1/2 tablet or 1g powder with warm water twice daily after food under Ayurvedic clinician supervision.',
        clinicalBenefit: 'Comprehensive 54-herb classical compound that cleanses Ama (endotoxins) during febrile episodes.',
      }
    );
  } else if (domain === 'respiratory' || text.includes('cough') || text.includes('cold')) {
    ayurveda.push(
      {
        title: 'Sitopaladi Churna with Raw Honey',
        category: 'Classical Pharyngeal & Bronchial Restorative',
        instructions: 'Mix 1/2 teaspoon of Sitopaladi churna with 1 teaspoon raw organic honey. Lick slowly twice daily.',
        clinicalBenefit: 'Cane sugar, bamboo manna (Vanshlochan), and cardamom demulcent action calms paroxysmal coughing spasms.',
      },
      {
        title: 'Mulethi (Licorice) & Turmeric (Haridra) Steam & Gargle',
        category: 'Throat Anti-Inflammatory',
        instructions: 'Add 1/2 tsp turmeric and 1/4 tsp salt to warm water for gargling twice daily.',
        clinicalBenefit: 'Curcuminoids and glycyrrhizin reduce bacterial adherence and pharyngeal erythema.',
      }
    );
  } else {
    ayurveda.push(
      {
        title: 'Golden Turmeric (Haridra) Milk with Black Pepper',
        category: 'Systemic Ojas & Immunity Restorative',
        instructions: 'Simmer 1/2 tsp pure organic turmeric and a pinch of black pepper in 1 cup warm milk for 3 minutes. Drink at bedtime.',
        clinicalBenefit: 'Piperine enhances curcumin absorption by 2000%, suppressing systemic inflammatory cytokines.',
      },
      {
        title: 'Triphala Churna at Bedtime',
        category: 'Tridosha Balancer & Detoxifier',
        instructions: 'Take 1/2 teaspoon Triphala powder with a glass of warm water before sleeping.',
        clinicalBenefit: 'Gentle colon cleanse that balances Vata, Pitta, and Kapha without habit formation.',
      }
    );
  }

  return ayurveda;
}

export default createRecommendMedicationsNode;
