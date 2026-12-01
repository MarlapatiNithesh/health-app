/**
 * IndianDrugRetriever
 * Retrieves relevant medications from the Indian Drug Formulary (Postgres / In-Memory Seed)
 * based on extracted symptoms and chief complaint.
 * Grounded in:
 * - Central Drugs Standard Control Organisation (CDSCO) List O (Over-the-Counter)
 * - Pradhan Mantri Bhartiya Janaushadhi Pariyojana (PMBJP) generic pricing
 * - National Formulary of India (NFI 2021)
 * - Telemedicine Practice Guidelines of India (2020)
 */

import { logger } from '../../logger.js';

// In-memory formulary with authentic Jan Aushadhi (PMBJP) codes and ₹ MRP
const IN_MEMORY_FORMULARY = [
  // ── 1. GASTROINTESTINAL (GI) ────────────────────────────────────────────────
  {
    generic_name: 'Oral Rehydration Salts (ORS)',
    brand_names: ['Electral', 'Walyte', 'Prolyte', 'ORS WHO Formula'],
    jan_aushadhi_code: 'PMBJP00318',
    jan_aushadhi_name: 'Oral Rehydration Salts IP Powder',
    jan_aushadhi_mrp_inr: 6.20,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'Electrolyte Replenisher & Rehydration Agent',
    indications: ['diarrhea', 'loose motion', 'vomiting', 'dehydration', 'stomach pain'],
    dosage_guidelines_adult: 'Dissolve entire sachet in 1 Litre of clean drinking water. Sip 200-400ml after every loose stool or vomiting episode. Consume within 24 hours.',
    contraindications: ['severe renal impairment / anuria', 'intractable persistent vomiting requiring IV rehydration'],
    common_adverse_effects: ['mild nausea if consumed too rapidly'],
    pregnancy_category: 'A',
    red_flag_warnings: 'Do not boil prepared ORS solution. If unable to retain liquids, seek urgent clinical medical care.',
  },
  {
    generic_name: 'Zinc Sulfate Dispersible',
    brand_names: ['Zinconia', 'Zincon', 'Biozinc'],
    jan_aushadhi_code: 'PMBJP00412',
    jan_aushadhi_name: 'Zinc Sulfate Dispersible Tablets IP 20mg',
    jan_aushadhi_mrp_inr: 3.50,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'Mineral Supplement / Mucosal Restorative',
    indications: ['diarrhea', 'loose motion', 'enteritis'],
    dosage_guidelines_adult: '20mg dispersible tablet dissolved in a tablespoon of drinking water once daily for 14 days.',
    contraindications: ['hypersensitivity to zinc'],
    common_adverse_effects: ['metallic taste', 'mild gastric irritation'],
    pregnancy_category: 'C',
    red_flag_warnings: 'Complete full 14-day course to repair gut mucosa even if loose motions resolve earlier.',
  },
  {
    generic_name: 'Famotidine',
    brand_names: ['Facid', 'Famocid', 'Topcid'],
    jan_aushadhi_code: 'PMBJP00089',
    jan_aushadhi_name: 'Famotidine Tablets IP 20mg',
    jan_aushadhi_mrp_inr: 4.00,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'H2-Receptor Antagonist (Acid Reducer)',
    indications: ['acidity', 'heartburn', 'acid reflux', 'sour burps', 'epigastric burning'],
    dosage_guidelines_adult: '20mg orally once or twice daily, taken 15-60 minutes before meals or before bedtime as needed.',
    contraindications: ['hypersensitivity to famotidine or other H2 blockers'],
    common_adverse_effects: ['mild headache', 'dizziness', 'constipation'],
    pregnancy_category: 'B',
    red_flag_warnings: 'Do not use for self-treatment longer than 14 days without physician consultation. Does not substitute for emergency evaluation in crushing chest discomfort.',
  },
  {
    generic_name: 'Simethicone with Aluminum / Magnesium Hydroxide',
    brand_names: ['Digene', 'Gelusil', 'Mucaine Gel', 'Polycrol'],
    jan_aushadhi_code: 'PMBJP00105',
    jan_aushadhi_name: 'Antacid & Antiflatulent Suspension 200ml',
    jan_aushadhi_mrp_inr: 22.00,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'Antacid & Antiflatulent',
    indications: ['acidity', 'gas', 'bloating', 'indigestion', 'heartburn'],
    dosage_guidelines_adult: '10ml (2 teaspoonfuls) orally after meals and at bedtime as needed. Shake bottle well before use.',
    contraindications: ['severe renal impairment (risk of aluminum/magnesium toxicity)'],
    common_adverse_effects: ['mild bowel habit alteration (soft stools or constipation)'],
    pregnancy_category: 'B',
    red_flag_warnings: 'Space at least 2 hours apart from other medications as antacids can impair drug absorption.',
  },
  {
    generic_name: 'Psyllium Husk (Isabgol)',
    brand_names: ['Fybogel', 'Nature Care Isabgol', 'Softovac'],
    jan_aushadhi_code: 'PMBJP00882',
    jan_aushadhi_name: 'Isabgol Husk Powder 100g',
    jan_aushadhi_mrp_inr: 45.00,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'Bulk-Forming Laxative / Dietary Fiber',
    indications: ['constipation', 'hard stool', 'irregular bowel'],
    dosage_guidelines_adult: '1 to 2 tablespoons (5-10g) stirred vigorously into a full glass (250ml) of water or warm milk at bedtime.',
    contraindications: ['suspected acute bowel obstruction', 'difficulty swallowing'],
    common_adverse_effects: ['mild abdominal bloating initially'],
    pregnancy_category: 'A',
    red_flag_warnings: 'Must be consumed immediately after stirring with ample water to prevent esophageal or intestinal impaction.',
  },

  // ── 2. NEUROLOGICAL & ANALGESIC ─────────────────────────────────────────────
  {
    generic_name: 'Paracetamol',
    brand_names: ['Crocin', 'Dolo 650', 'Calpol', 'Pacimol'],
    jan_aushadhi_code: 'PMBJP00042',
    jan_aushadhi_name: 'Paracetamol Tablets IP 650mg',
    jan_aushadhi_mrp_inr: 11.50,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'Analgesic & Antipyretic',
    indications: ['headache', 'fever', 'body ache', 'mild pain', 'joint pain'],
    dosage_guidelines_adult: '500mg to 650mg orally every 4 to 6 hours as needed. Maximum 4000mg in 24 hours.',
    contraindications: ['severe hepatic impairment', 'active liver cirrhosis', 'hypersensitivity to paracetamol'],
    common_adverse_effects: ['mild nausea (uncommon)'],
    pregnancy_category: 'B',
    red_flag_warnings: 'Do not combine with other paracetamol-containing cough/cold remedies. Avoid alcohol consumption.',
  },
  {
    generic_name: 'Ibuprofen',
    brand_names: ['Brufen', 'Ibugesic', 'Combiflam (with Paracetamol)'],
    jan_aushadhi_code: 'PMBJP00038',
    jan_aushadhi_name: 'Ibuprofen Tablets IP 400mg',
    jan_aushadhi_mrp_inr: 7.80,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'NSAID (Non-Steroidal Anti-Inflammatory Drug)',
    indications: ['tension headache', 'dental pain', 'musculoskeletal pain', 'dysmenorrhea'],
    dosage_guidelines_adult: '400mg orally with a full glass of water or immediately after food every 6 to 8 hours as needed. Maximum 1200mg/day OTC.',
    contraindications: ['active peptic ulcer / GI bleed', 'severe hypertension', 'chronic kidney disease', 'third trimester of pregnancy', 'NSAID-induced asthma'],
    common_adverse_effects: ['gastric irritation', 'heartburn', 'fluid retention'],
    pregnancy_category: 'D (3rd trimester)',
    red_flag_warnings: 'Always take after food. Do NOT take if you have gastritis, kidney disease, or are taking blood thinners.',
  },

  // ── 3. RESPIRATORY & ALLERGY ────────────────────────────────────────────────
  {
    generic_name: 'Cetirizine',
    brand_names: ['Cetzine', 'Alerid', 'Okacet', 'Zyrtec'],
    jan_aushadhi_code: 'PMBJP00015',
    jan_aushadhi_name: 'Cetirizine Hydrochloride Tablets IP 10mg',
    jan_aushadhi_mrp_inr: 4.20,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'Second-Generation Antihistamine',
    indications: ['allergic rhinitis', 'runny nose', 'sneezing', 'urticaria', 'itching', 'allergy'],
    dosage_guidelines_adult: '10mg orally once daily in the evening, with or without food.',
    contraindications: ['severe renal impairment (CrCl < 10 ml/min)', 'hypersensitivity to cetirizine or hydroxyzine'],
    common_adverse_effects: ['mild drowsiness', 'dry mouth', 'fatigue'],
    pregnancy_category: 'B',
    red_flag_warnings: 'May cause mild sedation; avoid driving or operating heavy machinery until response is known.',
  },
  {
    generic_name: 'Saline Nasal Spray',
    brand_names: ['Nasoclear', 'Otrivin S', 'Solspre'],
    jan_aushadhi_code: 'PMBJP00714',
    jan_aushadhi_name: 'Sodium Chloride 0.65% w/v Nasal Spray 20ml',
    jan_aushadhi_mrp_inr: 25.00,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'Nasal Moisturizer & Decongestant',
    indications: ['nasal congestion', 'blocked nose', 'dry nasal passage', 'sinus'],
    dosage_guidelines_adult: '1 to 2 sprays in each nostril 3 to 4 times daily as needed.',
    contraindications: ['none (pure isotonic/hypotonic saline)'],
    common_adverse_effects: ['temporary mild tingling'],
    pregnancy_category: 'A',
    red_flag_warnings: 'Safe for long-term daily use. Does not cause rebound rhinitis (unlike xylometazoline sprays).',
  },
  {
    generic_name: 'Dextromethorphan with Chlorpheniramine Syrup',
    brand_names: ['Benadryl DR', 'Ascoril D Junior/Plus', 'Chericof', 'TusQ-DX'],
    jan_aushadhi_code: 'PMBJP00325',
    jan_aushadhi_name: 'Dextromethorphan HBr 10mg & Chlorpheniramine Maleate 2mg Syrup 100ml',
    jan_aushadhi_mrp_inr: 26.00,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'Antitussive & First-Generation Antihistamine',
    indications: ['dry cough', 'coughing', 'tickly cough', 'throat irritation', 'cold'],
    dosage_guidelines_adult: '10ml (2 teaspoonfuls) orally every 6 to 8 hours as needed. Maximum 40ml in 24 hours.',
    contraindications: ['concomitant MAO inhibitor use', 'severe asthma / respiratory depression', 'productive cough with heavy phlegm'],
    common_adverse_effects: ['mild drowsiness', 'dizziness', 'dry mouth'],
    pregnancy_category: 'C',
    red_flag_warnings: 'Intended strictly for dry irritating cough. Do not take if coughing up thick green/yellow phlegm (use expectorant instead). May cause drowsiness; avoid driving.',
  },
  {
    generic_name: 'Povidone Iodine 2% Gargle',
    brand_names: ['Betadine 2% Gargle', 'Wokadine Gargle', 'Povikind Gargle'],
    jan_aushadhi_code: 'PMBJP00845',
    jan_aushadhi_name: 'Povidone Iodine Germicide Gargle 2% w/v 100ml',
    jan_aushadhi_mrp_inr: 32.00,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'Topical Broad-Spectrum Antiseptic Pharyngeal Gargle',
    indications: ['sore throat', 'pharyngitis', 'tonsillitis', 'throat pain', 'mouth infection'],
    dosage_guidelines_adult: 'Dilute with an equal volume of warm water. Gargle and rinse mouth for 30 seconds, then spit out completely. Repeat 3 to 4 times daily. Do NOT swallow.',
    contraindications: ['known hypersensitivity to iodine', 'thyroid disorders (hyperthyroidism, toxic goiter)', 'pregnancy and lactation'],
    common_adverse_effects: ['transient taste impairment', 'mild throat irritation'],
    pregnancy_category: 'D',
    red_flag_warnings: 'For oral gargle and mouthwash use ONLY. Strictly spit out after 30 seconds; do NOT swallow solution. Not recommended for children under 6 years.',
  },

  // ── 4. DERMATOLOGY ──────────────────────────────────────────────────────────
  {
    generic_name: 'Calamine with Zinc Oxide Lotion',
    brand_names: ['Caladryl', 'Lacto Calamine', 'Calosoft'],
    jan_aushadhi_code: 'PMBJP00832',
    jan_aushadhi_name: 'Calamine Lotion IP 100ml',
    jan_aushadhi_mrp_inr: 28.00,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'Topical Antipruritic & Soothing Agent',
    indications: ['skin rash', 'itching', 'insect bite', 'sunburn', 'prickly heat'],
    dosage_guidelines_adult: 'Apply gently to affected skin areas with cotton pad 2 to 3 times daily. Shake bottle well.',
    contraindications: ['open weeping wounds', 'hypersensitivity'],
    common_adverse_effects: ['mild skin dryness if overapplied'],
    pregnancy_category: 'A',
    red_flag_warnings: 'For external topical use only. Avoid contact with eyes and mucous membranes.',
  },
  {
    generic_name: 'Clotrimazole 1% Topical Cream',
    brand_names: ['Candid', 'Canesten', 'Surfaz'],
    jan_aushadhi_code: 'PMBJP00219',
    jan_aushadhi_name: 'Clotrimazole Cream IP 1% 15g',
    jan_aushadhi_mrp_inr: 14.00,
    cdsco_schedule: 'OTC',
    therapeutic_class: 'Topical Antifungal',
    indications: ['fungal infection', 'ringworm', 'jock itch', 'athletes foot'],
    dosage_guidelines_adult: 'Clean and dry affected area, then apply a thin layer 2 times daily for 2 to 4 weeks.',
    contraindications: ['hypersensitivity to azole antifungals'],
    common_adverse_effects: ['mild local stinging or redness'],
    pregnancy_category: 'B',
    red_flag_warnings: 'Continue for 1 week after visual symptoms disappear to prevent relapse.',
  },

  // ── 5. SCHEDULE H PRESCRIPTION MEDICINES (DOCTOR ASSESSMENT ONLY) ───────────
  {
    generic_name: 'Pantoprazole',
    brand_names: ['Pan 40', 'Pantocid', 'Pantodac'],
    jan_aushadhi_code: 'PMBJP00055',
    jan_aushadhi_name: 'Pantoprazole Sodium Tablets IP 40mg',
    jan_aushadhi_mrp_inr: 8.50,
    cdsco_schedule: 'Schedule H',
    therapeutic_class: 'Proton Pump Inhibitor (PPI)',
    indications: ['peptic ulcer', 'severe erosive esophagitis', 'recalcitrant gerd'],
    dosage_guidelines_adult: '40mg orally once daily 30 minutes before breakfast. Must be prescribed by Registered Medical Practitioner.',
    contraindications: ['hypersensitivity to substituted benzimidazoles'],
    common_adverse_effects: ['headache', 'diarrhea', 'nausea'],
    pregnancy_category: 'B',
    red_flag_warnings: 'Schedule H Prescription Drug. Under CDSCO regulations, this medication requires physician consultation and in-person assessment.',
  },
  {
    generic_name: 'Amoxicillin with Potassium Clavulanate',
    brand_names: ['Augmentin', 'Clavam', 'Moxikind-CV'],
    jan_aushadhi_code: 'PMBJP00124',
    jan_aushadhi_name: 'Amoxicillin 500mg and Clavulanic Acid 125mg Tablets IP',
    jan_aushadhi_mrp_inr: 45.00,
    cdsco_schedule: 'Schedule H1',
    therapeutic_class: 'Broad-Spectrum Penicillin Antibiotic',
    indications: ['bacterial sinusitis', 'otitis media', 'community acquired pneumonia', 'strep pharyngitis'],
    dosage_guidelines_adult: '625mg orally every 8 to 12 hours with meals as prescribed by a licensed physician.',
    contraindications: ['penicillin allergy', 'history of amoxicillin-clavulanate jaundice'],
    common_adverse_effects: ['diarrhea', 'vomiting', 'candidiasis'],
    pregnancy_category: 'B',
    red_flag_warnings: 'STRICT SCHEDULE H1 ANTIBIOTIC. Absolutely forbidden for autonomous OTC dispensing. Requires confirmed bacterial diagnosis by a doctor.',
  },
  {
    generic_name: 'Ondansetron',
    brand_names: ['Emeset', 'Zofran', 'Vomikind'],
    jan_aushadhi_code: 'PMBJP00078',
    jan_aushadhi_name: 'Ondansetron Tablets IP 4mg',
    jan_aushadhi_mrp_inr: 5.20,
    cdsco_schedule: 'Schedule H',
    therapeutic_class: '5-HT3 Receptor Antagonist (Antiemetic)',
    indications: ['severe vomiting', 'chemotherapy induced nausea', 'postoperative emesis'],
    dosage_guidelines_adult: '4mg to 8mg orally as prescribed by a licensed doctor.',
    contraindications: ['concomitant apomorphine use', 'congenital long QT syndrome'],
    common_adverse_effects: ['constipation', 'headache'],
    pregnancy_category: 'B',
    red_flag_warnings: 'Schedule H Prescription Drug. Requires medical assessment for intractable vomiting.',
  },
  {
    generic_name: 'Ofloxacin with Ornidazole',
    brand_names: ['O2', 'Zenflox-OZ', 'Norflox-TZ', 'Ornof', 'Oflamac-OZ'],
    jan_aushadhi_code: 'PMBJP00215',
    jan_aushadhi_name: 'Ofloxacin 200mg and Ornidazole 500mg Tablets IP',
    jan_aushadhi_mrp_inr: 22.00,
    cdsco_schedule: 'Schedule H1',
    therapeutic_class: 'Fluoroquinolone Antibacterial & Nitroimidazole Antiprotozoal FDC',
    indications: [
      'diarrhea',
      'loose motion',
      'loose motions',
      'infectious diarrhea',
      'gastroenteritis',
      'amoebiasis',
      'dysentery',
      'stomach infection',
      'cramping diarrhea',
      'bacterial enteritis',
    ],
    dosage_guidelines_adult: '1 tablet (Ofloxacin 200mg + Ornidazole 500mg) orally twice daily after meals for 3 to 5 days strictly as prescribed by a Registered Medical Practitioner.',
    contraindications: [
      'hypersensitivity to fluoroquinolones or nitroimidazoles',
      'pregnancy and lactation (Category C/D)',
      'history of tendonitis or tendon rupture',
      'epilepsy / seizure disorders',
      'severe hepatic impairment',
      'congenital or acquired QT interval prolongation',
    ],
    common_adverse_effects: ['metallic taste', 'mild nausea', 'abdominal discomfort', 'headache', 'dizziness'],
    pregnancy_category: 'C',
    red_flag_warnings: 'STRICT SCHEDULE H1 PRESCRIPTION MEDICINE. Under CDSCO regulations and Telemedicine Practice Guidelines (2020), this fixed-dose antibacterial/antiprotozoal combination CANNOT be dispensed over-the-counter or self-administered. It requires in-person medical evaluation by a licensed doctor. STRICT WARNING: Do not consume alcohol during or within 48 hours of treatment (severe disulfiram-like intolerance reaction). Complete the full prescribed course to prevent microbial resistance.',
  },
  {
    generic_name: 'Racecadotril',
    brand_names: ['Redotil', 'Enuff', 'Cadotril', 'Zedott'],
    jan_aushadhi_code: 'PMBJP00542',
    jan_aushadhi_name: 'Racecadotril Capsules IP 100mg',
    jan_aushadhi_mrp_inr: 34.00,
    cdsco_schedule: 'Schedule H',
    therapeutic_class: 'Peripheral Enkephalinase Inhibitor (Intestinal Antisecretory)',
    indications: ['acute watery diarrhea', 'loose motion', 'secretory diarrhea'],
    dosage_guidelines_adult: '100mg orally three times daily before meals until normal stools are formed (maximum 7 days) as prescribed by a physician.',
    contraindications: ['bloody or purulent stools with high fever (invasive dysentery)', 'antibiotic-associated diarrhea', 'chronic diarrhea'],
    common_adverse_effects: ['headache', 'mild constipation', 'tonsillitis (rare)'],
    pregnancy_category: 'B',
    red_flag_warnings: 'Schedule H Prescription Drug. Does not slow gut motility or cause bowel distension, but always use alongside oral rehydration therapy (ORS).',
  },
  {
    generic_name: 'Dicyclomine with Paracetamol',
    brand_names: ['Cyclopam', 'Spasmonil', 'Baralgan-D', 'Meftal-Spas'],
    jan_aushadhi_code: 'PMBJP00188',
    jan_aushadhi_name: 'Dicyclomine 20mg and Paracetamol 500mg Tablets IP',
    jan_aushadhi_mrp_inr: 9.50,
    cdsco_schedule: 'Schedule H',
    therapeutic_class: 'Antispasmodic & Analgesic Combination',
    indications: ['stomach cramps', 'abdominal colic', 'spasmodic pain', 'intestinal colic'],
    dosage_guidelines_adult: '1 tablet orally as needed every 8 hours after meals. Do not exceed 3 tablets in 24 hours. Prescribed by RMP.',
    contraindications: ['obstructive uropathy / prostate enlargement', 'glaucoma', 'myasthenia gravis', 'severe ulcerative colitis / toxic megacolon'],
    common_adverse_effects: ['dry mouth', 'blurred vision', 'drowsiness', 'urinary hesitancy'],
    pregnancy_category: 'B',
    red_flag_warnings: 'Schedule H Prescription Drug. Avoid driving or operating machinery due to antimuscarinic blurred vision and drowsiness.',
  },
  {
    generic_name: 'Rifaximin',
    brand_names: ['Rifagut', 'Rcifax', 'Sibofix', 'Torfix'],
    jan_aushadhi_code: 'PMBJP00621',
    jan_aushadhi_name: 'Rifaximin Tablets IP 400mg',
    jan_aushadhi_mrp_inr: 58.00,
    cdsco_schedule: 'Schedule H',
    therapeutic_class: 'Non-Systemic / Gut-Targeted Rifamycin Antibiotic',
    indications: ['travelers diarrhea', 'irritable bowel syndrome with diarrhea (ibs-d)', 'hepatic encephalopathy'],
    dosage_guidelines_adult: '400mg orally twice daily or 550mg twice daily with or without food for 3 to 14 days as prescribed by a gastroenterologist or physician.',
    contraindications: ['diarrhea complicated by high fever or bloody stools', 'hypersensitivity to rifamycin derivatives'],
    common_adverse_effects: ['nausea', 'flatulence', 'abdominal pain'],
    pregnancy_category: 'C',
    red_flag_warnings: 'Schedule H Prescription Drug. Minimally absorbed (<0.4%) systemic antibiotic; acts selectively within the gastrointestinal tract.',
  },
  {
    generic_name: 'Azithromycin',
    brand_names: ['Azithral', 'Azee', 'Zady', 'Azibact'],
    jan_aushadhi_code: 'PMBJP00062',
    jan_aushadhi_name: 'Azithromycin Tablets IP 500mg',
    jan_aushadhi_mrp_inr: 32.00,
    cdsco_schedule: 'Schedule H1',
    therapeutic_class: 'Macrolide Antibiotic',
    indications: ['bacterial pharyngitis', 'tonsillitis', 'bacterial bronchitis', 'sinusitis', 'severe bacterial enteritis'],
    dosage_guidelines_adult: '500mg orally once daily 1 hour before or 2 hours after meals for 3 to 5 days as prescribed by a physician.',
    contraindications: ['hypersensitivity to azithromycin or other macrolides', 'history of cholestatic jaundice with macrolides', 'QT prolongation'],
    common_adverse_effects: ['diarrhea', 'nausea', 'abdominal cramping'],
    pregnancy_category: 'B',
    red_flag_warnings: 'STRICT SCHEDULE H1 ANTIBIOTIC. Do not take with aluminum or magnesium antacids simultaneously. Prescribed only for verified bacterial etiologies.',
  },
  {
    generic_name: 'Ambroxol with Guaiphenesin and Terbutaline',
    brand_names: ['Ascoril Expectorant', 'Bro-Zedex', 'Macbery-XT', 'Kofarest'],
    jan_aushadhi_code: 'PMBJP00511',
    jan_aushadhi_name: 'Ambroxol 30mg, Guaiphenesin 50mg & Terbutaline 1.25mg Syrup 100ml',
    jan_aushadhi_mrp_inr: 28.00,
    cdsco_schedule: 'Schedule H',
    therapeutic_class: 'Mucolytic, Expectorant & Bronchodilator Combination',
    indications: ['productive cough', 'cough with phlegm', 'bronchitis', 'chest congestion', 'asthmatic bronchitis'],
    dosage_guidelines_adult: '10ml orally three times daily after food as prescribed by a licensed physician.',
    contraindications: ['severe cardiac arrhythmia / tachycardia', 'hyperthyroidism', 'uncontrolled hypertension'],
    common_adverse_effects: ['mild tremors (from terbutaline)', 'palpitations', 'nausea', 'gastric discomfort'],
    pregnancy_category: 'C',
    red_flag_warnings: 'Schedule H Prescription Drug. Terbutaline is a beta-2 agonist that may cause fine muscle tremors or accelerated heart rate. Must be prescribed by a physician.',
  },
  {
    generic_name: 'Levocetirizine with Montelukast',
    brand_names: ['Monticope', 'Telekast-L', 'Montek-LC', 'Romilast-L'],
    jan_aushadhi_code: 'PMBJP00288',
    jan_aushadhi_name: 'Levocetirizine 5mg and Montelukast 10mg Tablets IP',
    jan_aushadhi_mrp_inr: 21.00,
    cdsco_schedule: 'Schedule H',
    therapeutic_class: 'Antihistamine & Leukotriene Receptor Antagonist (LTRA)',
    indications: ['allergic rhinitis', 'seasonal allergy', 'persistent runny nose', 'allergic asthma', 'nasal itching'],
    dosage_guidelines_adult: '1 tablet orally once daily at bedtime with or without food as prescribed by a doctor.',
    contraindications: ['severe end-stage renal disease (CrCl < 10 ml/min)', 'hypersensitivity to levocetirizine or montelukast'],
    common_adverse_effects: ['mild fatigue', 'dry mouth', 'headache'],
    pregnancy_category: 'B',
    red_flag_warnings: 'Schedule H Prescription Drug. Montelukast carries neuropsychiatric precautions (monitor for mood changes or sleep disturbances). Take at bedtime to minimize sedation.',
  },
];

export class IndianDrugRetriever {
  constructor({ pool = null, embeddings = null } = {}) {
    this.pool = pool;
    this.embeddings = embeddings;
    this.extractor = null;
  }

  async getExtractor() {
    if (!this.extractor) {
      try {
        const { pipeline } = await import('@xenova/transformers');
        this.extractor = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
      } catch (err) {
        logger.warn('IndianDrugRetriever: Failed to load local Hugging Face extractor', { error: err.message });
      }
    }
    return this.extractor;
  }

  /**
   * Retrieve candidate drugs based on extracted symptoms and chief complaint
   */
  async retrieveCandidates(params) { return this.retrieveMedications(params); }

  async retrieveMedications({ symptoms = [], primarySymptom = '', domain = 'general' }) {
    const queryTerms = [
      primarySymptom,
      domain,
      ...(Array.isArray(symptoms) ? symptoms : [symptoms]),
    ].filter(Boolean).map((s) => String(s).toLowerCase());

    const queryText = [primarySymptom, ...(Array.isArray(symptoms) ? symptoms : [symptoms])].filter(Boolean).join(' ');

    // ── 1. HYBRID DATABASE RETRIEVAL (PostgreSQL + In-Memory Formulary Merge) ─
    const dbMeds = [];
    if (this.pool && queryText) {
      try {
        let queryVector = null;
        const extractor = await this.getExtractor();
        if (extractor) {
          const out = await extractor(queryText, { pooling: 'mean', normalize: true });
          queryVector = Array.from(out.data);
        }

        if (queryVector) {
          try {
            const sql = `
              WITH ranked_meds AS (
                SELECT 
                  generic_name, brand_names, jan_aushadhi_code, jan_aushadhi_name, jan_aushadhi_mrp_inr,
                  cdsco_schedule, therapeutic_class, indications, dosage_guidelines_adult,
                  contraindications, common_adverse_effects, pregnancy_category, red_flag_warnings,
                  line_of_treatment, timing_sig,
                  cosine_similarity(clinical_embedding::double precision[], $1::double precision[]) AS similarity
                FROM indian_medicines
                WHERE clinical_embedding IS NOT NULL
              ),
              keyword_meds AS (
                SELECT 
                  generic_name, brand_names, jan_aushadhi_code, jan_aushadhi_name, jan_aushadhi_mrp_inr,
                  cdsco_schedule, therapeutic_class, indications, dosage_guidelines_adult,
                  contraindications, common_adverse_effects, pregnancy_category, red_flag_warnings,
                  line_of_treatment, timing_sig,
                  0.60 AS similarity
                FROM indian_medicines
                WHERE indications && $2::text[]
              )
              SELECT DISTINCT ON (generic_name) *
              FROM (
                SELECT * FROM ranked_meds WHERE similarity > 0.28
                UNION ALL
                SELECT * FROM keyword_meds
              ) combined
              ORDER BY generic_name, similarity DESC
              LIMIT 10;
            `;
            const res = await this.pool.query(sql, [queryVector, queryTerms]);
            dbMeds.push(...res.rows);
          } catch {
            // Fall through to keyword-only query if vector cast isn't applicable
          }
        }

        if (dbMeds.length === 0) {
          const sql = `
            SELECT 
              generic_name, brand_names, jan_aushadhi_code, jan_aushadhi_name, jan_aushadhi_mrp_inr,
              cdsco_schedule, therapeutic_class, atc_code, indications, dosage_guidelines_adult,
              dosage_guidelines_pediatric, standard_duration_days,
              contraindications, common_adverse_effects, pregnancy_category, red_flag_warnings,
              line_of_treatment, timing_sig
            FROM indian_medicines
            WHERE indications && $1::text[]
            LIMIT 10;
          `;
          const res = await this.pool.query(sql, [queryTerms]);
          dbMeds.push(...res.rows);
        }
      } catch (dbErr) {
        logger.warn('IndianDrugRetriever: Database query error, using in-memory formulary', { error: dbErr.message });
      }
    }

    // Merge PostgreSQL formulary hits with matching in-memory formulary entries (deduped by generic_name)
    const memoryMatches = IN_MEMORY_FORMULARY.filter((drug) => {
      const indications = drug.indications.map((i) => i.toLowerCase());
      return queryTerms.some((term) =>
        indications.some((ind) => ind.includes(term) || term.includes(ind))
      );
    });

    const merged = [];
    const seen = new Set();
    for (const row of [...dbMeds, ...memoryMatches]) {
      const key = String(row.generic_name || '').toLowerCase().trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push({
        generic_name: row.generic_name,
        brand_names: row.brand_names || [],
        jan_aushadhi_code: row.jan_aushadhi_code,
        jan_aushadhi_name: row.jan_aushadhi_name,
        jan_aushadhi_mrp_inr: parseFloat(row.jan_aushadhi_mrp_inr || 10),
        cdsco_schedule: row.cdsco_schedule,
        therapeutic_class: row.therapeutic_class,
        indications: row.indications || [],
        dosage_guidelines_adult: row.dosage_guidelines_adult,
        contraindications: row.contraindications || [],
        common_adverse_effects: row.common_adverse_effects || [],
        pregnancy_category: row.pregnancy_category,
        red_flag_warnings: row.red_flag_warnings,
        line_of_treatment: row.line_of_treatment,
        timing_sig: row.timing_sig,
      });
    }

    if (merged.length > 0) {
      logger.debug('IndianDrugRetriever: Retrieved candidates', { dbCount: dbMeds.length, totalMerged: merged.length });
      return merged;
    }

    // Default supportive baseline for unspecified complaints
    return IN_MEMORY_FORMULARY.filter((d) => d.generic_name === 'Paracetamol' || d.generic_name === 'Oral Rehydration Salts (ORS)');
  }

  /**
   * Look up matching clinical disease protocol from PostgreSQL when available.
   */
  async retrieveDiseaseProtocol({ domain = 'general', symptoms = [], primarySymptom = '' } = {}) {
    if (!this.pool) return null;
    const terms = [primarySymptom, domain, ...(Array.isArray(symptoms) ? symptoms : [])]
      .filter(Boolean)
      .map((s) => String(s).toLowerCase());
    if (!terms.length) return null;
    try {
      const { rows } = await this.pool.query(
        `SELECT disease_code AS "diseaseCode", disease_name AS "diseaseName", domain,
                cardinal_symptoms AS "cardinalSymptoms", first_line_drugs AS "firstLineDrugs",
                second_line_drugs AS "secondLineDrugs", physician_dossier_drugs AS "physicianDossierDrugs",
                home_care AS "homeCare", ayurvedic_care AS "ayurvedicCare", clinical_summary AS "clinicalSummary"
           FROM clinical_disease_protocols
          WHERE cardinal_symptoms && $1::text[]
             OR lower(domain) = lower($2)
          LIMIT 1`,
        [terms, String(domain)]
      );
      return rows[0] || null;
    } catch {
      return null;
    }
  }
}
