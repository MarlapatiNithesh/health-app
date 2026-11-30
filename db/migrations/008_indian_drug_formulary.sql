-- 008_indian_drug_formulary.sql
-- CDSCO & Jan Aushadhi (PMBJP) Indian Medicine Formulary & Deterministic Safety Matrix
-- Hybrid Clinical RAG with 384-dim Dense Vectors + Sparse Keyword Search

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS vector;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
END $$;

-- Pure SQL Cosine Similarity fallback for array embeddings
CREATE OR REPLACE FUNCTION cosine_similarity(a double precision[], b double precision[])
RETURNS double precision AS $$
DECLARE
    dot_product double precision := 0;
    norm_a double precision := 0;
    norm_b double precision := 0;
    i int;
    len int;
BEGIN
    IF a IS NULL OR b IS NULL THEN
        RETURN 0;
    END IF;
    len := array_length(a, 1);
    IF len IS NULL OR len != array_length(b, 1) THEN
        RETURN 0;
    END IF;
    FOR i IN 1 .. len LOOP
        dot_product := dot_product + (a[i] * b[i]);
        norm_a := norm_a + (a[i] * a[i]);
        norm_b := norm_b + (b[i] * b[i]);
    END LOOP;
    IF norm_a = 0 OR norm_b = 0 THEN
        RETURN 0;
    END IF;
    RETURN dot_product / (sqrt(norm_a) * sqrt(norm_b));
END;
$$ LANGUAGE plpgsql IMMUTABLE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'vector') THEN
    CREATE TABLE IF NOT EXISTS indian_medicines (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      generic_name TEXT NOT NULL,
      brand_names TEXT[] NOT NULL DEFAULT '{}',
      jan_aushadhi_code TEXT,
      jan_aushadhi_name TEXT,
      jan_aushadhi_mrp_inr NUMERIC(8,2),
      cdsco_schedule TEXT NOT NULL CHECK (cdsco_schedule IN ('OTC', 'Schedule H', 'Schedule H1', 'Schedule X')),
      therapeutic_class TEXT NOT NULL,
      atc_code VARCHAR(10),
      line_of_treatment TEXT NOT NULL DEFAULT 'first_line',
      timing_sig TEXT NOT NULL DEFAULT 'PC',
      standard_duration_days INT DEFAULT 5,
      indications TEXT[] NOT NULL DEFAULT '{}',
      dosage_guidelines_adult TEXT NOT NULL,
      dosage_guidelines_pediatric TEXT,
      route TEXT NOT NULL DEFAULT 'oral',
      contraindications TEXT[] NOT NULL DEFAULT '{}',
      common_adverse_effects TEXT[] NOT NULL DEFAULT '{}',
      pregnancy_category TEXT NOT NULL DEFAULT 'B',
      red_flag_warnings TEXT,
      clinical_embedding vector(384),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS clinical_disease_protocols (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      disease_code VARCHAR(20) NOT NULL UNIQUE,
      disease_name TEXT NOT NULL,
      domain TEXT NOT NULL,
      cardinal_symptoms TEXT[] NOT NULL DEFAULT '{}',
      first_line_drugs TEXT[] NOT NULL DEFAULT '{}',
      second_line_drugs TEXT[] NOT NULL DEFAULT '{}',
      physician_dossier_drugs TEXT[] NOT NULL DEFAULT '{}',
      home_care TEXT[] NOT NULL DEFAULT '{}',
      ayurvedic_care TEXT[] NOT NULL DEFAULT '{}',
      clinical_summary TEXT NOT NULL,
      symptom_embedding vector(384),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  ELSE
    CREATE TABLE IF NOT EXISTS indian_medicines (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      generic_name TEXT NOT NULL,
      brand_names TEXT[] NOT NULL DEFAULT '{}',
      jan_aushadhi_code TEXT,
      jan_aushadhi_name TEXT,
      jan_aushadhi_mrp_inr NUMERIC(8,2),
      cdsco_schedule TEXT NOT NULL CHECK (cdsco_schedule IN ('OTC', 'Schedule H', 'Schedule H1', 'Schedule X')),
      therapeutic_class TEXT NOT NULL,
      atc_code VARCHAR(10),
      line_of_treatment TEXT NOT NULL DEFAULT 'first_line',
      timing_sig TEXT NOT NULL DEFAULT 'PC',
      standard_duration_days INT DEFAULT 5,
      indications TEXT[] NOT NULL DEFAULT '{}',
      dosage_guidelines_adult TEXT NOT NULL,
      dosage_guidelines_pediatric TEXT,
      route TEXT NOT NULL DEFAULT 'oral',
      contraindications TEXT[] NOT NULL DEFAULT '{}',
      common_adverse_effects TEXT[] NOT NULL DEFAULT '{}',
      pregnancy_category TEXT NOT NULL DEFAULT 'B',
      red_flag_warnings TEXT,
      clinical_embedding double precision[],
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS clinical_disease_protocols (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      disease_code VARCHAR(20) NOT NULL UNIQUE,
      disease_name TEXT NOT NULL,
      domain TEXT NOT NULL,
      cardinal_symptoms TEXT[] NOT NULL DEFAULT '{}',
      first_line_drugs TEXT[] NOT NULL DEFAULT '{}',
      second_line_drugs TEXT[] NOT NULL DEFAULT '{}',
      physician_dossier_drugs TEXT[] NOT NULL DEFAULT '{}',
      home_care TEXT[] NOT NULL DEFAULT '{}',
      ayurvedic_care TEXT[] NOT NULL DEFAULT '{}',
      clinical_summary TEXT NOT NULL,
      symptom_embedding double precision[],
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_indian_medicines_generic ON indian_medicines (generic_name);
CREATE INDEX IF NOT EXISTS idx_indian_medicines_generic ON indian_medicines (LOWER(generic_name));
CREATE INDEX IF NOT EXISTS idx_indian_medicines_schedule ON indian_medicines (cdsco_schedule);
CREATE INDEX IF NOT EXISTS idx_indian_medicines_indications ON indian_medicines USING GIN (indications);

CREATE INDEX IF NOT EXISTS idx_disease_protocols_domain ON clinical_disease_protocols (domain);
CREATE INDEX IF NOT EXISTS idx_disease_protocols_symptoms ON clinical_disease_protocols USING GIN (cardinal_symptoms);

-- Table for Drug-Drug Interactions
CREATE TABLE IF NOT EXISTS drug_drug_interactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  drug_a_generic TEXT NOT NULL,
  drug_b_generic TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('contraindicated', 'major', 'moderate', 'minor')),
  clinical_effect TEXT NOT NULL,
  management_advice TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ddi_drugs ON drug_drug_interactions (LOWER(drug_a_generic), LOWER(drug_b_generic));
CREATE UNIQUE INDEX IF NOT EXISTS uq_ddi_pair ON drug_drug_interactions (drug_a_generic, drug_b_generic);

-- ── SEED ESSENTIAL MEDICINES (NFI / PMBJP / CDSCO) ───────────────────────────

INSERT INTO indian_medicines (
  generic_name, brand_names, jan_aushadhi_code, jan_aushadhi_name, jan_aushadhi_mrp_inr,
  cdsco_schedule, therapeutic_class, atc_code, line_of_treatment, timing_sig, standard_duration_days,
  indications, dosage_guidelines_adult, contraindications, common_adverse_effects, pregnancy_category, red_flag_warnings
) VALUES
(
  'Paracetamol',
  ARRAY['Crocin', 'Dolo 650', 'Calpol', 'Pacimol'],
  'PMBJP00042', 'Paracetamol Tablets IP 650mg', 11.50,
  'OTC', 'Analgesic & Antipyretic', 'N02BE01', 'first_line', 'PC', 3,
  ARRAY['fever', 'headache', 'mild to moderate pain', 'body ache', 'sore throat', 'joint pain'],
  '500mg to 650mg orally every 4 to 6 hours as needed. Maximum 3000mg to 4000mg in 24 hours.',
  ARRAY['severe hepatic impairment', 'active liver cirrhosis', 'hypersensitivity to paracetamol', 'chronic alcohol abuse'],
  ARRAY['nausea (rare)', 'elevated transaminases with excessive dose'],
  'B',
  'Do not combine with other paracetamol-containing cough/cold products. Avoid alcohol.'
),
(
  'Oral Rehydration Salts (ORS)',
  ARRAY['Electral', 'Walyte', 'Prolyte', 'ORS WHO Formula'],
  'PMBJP00318', 'Oral Rehydration Salts IP Powder', 6.20,
  'OTC', 'Electrolyte Replenisher & Rehydration Agent', 'A07CA', 'first_line', 'PRN', 5,
  ARRAY['diarrhea', 'loose motion', 'loose motions', 'watery stool', 'vomiting', 'dehydration', 'gastroenteritis'],
  'Dissolve 1 whole sachet (21.8g) in exactly 1 Litre of clean drinking water. Sip 200-400ml after every loose stool.',
  ARRAY['bowel obstruction', 'severe persistent vomiting requiring IV rehydration', 'severe renal failure / anuria'],
  ARRAY['mild nausea if drunk too fast'],
  'A',
  'Do not boil prepared solution. Consume within 24 hours of preparation.'
),
(
  'Zinc Sulfate Dispersible',
  ARRAY['Zinconia', 'Zincon', 'Biozinc'],
  'PMBJP00412', 'Zinc Sulfate Dispersible Tablets IP 20mg', 3.50,
  'OTC', 'Mucosal Restorative & Micronutrient', 'A12CB01', 'first_line', 'PC', 14,
  ARRAY['diarrhea', 'loose motion', 'enteritis', 'gut mucosal repair'],
  '20mg dispersible tablet dissolved in a tablespoon of clean drinking water once daily for 14 full days.',
  ARRAY['hypersensitivity to zinc'],
  ARRAY['metallic taste', 'mild gastric upset'],
  'C',
  'Complete the full 14-day course even if loose motions resolve earlier to restore gut mucosa.'
),
(
  'Ofloxacin with Ornidazole',
  ARRAY['O2', 'Zenflox-OZ', 'Norflox-TZ', 'Ornof', 'Oflamac-OZ'],
  'PMBJP00215', 'Ofloxacin 200mg and Ornidazole 500mg Tablets IP', 22.00,
  'Schedule H1', 'Fluoroquinolone Antibacterial & Nitroimidazole Antiprotozoal FDC', 'J01MA01', 'physician_dossier', 'PC', 5,
  ARRAY['diarrhea', 'loose motion', 'loose motions', 'infectious diarrhea', 'gastroenteritis', 'amoebiasis', 'dysentery', 'stomach infection', 'cramping diarrhea'],
  '1 tablet (Ofloxacin 200mg + Ornidazole 500mg) orally twice daily after meals for 5 days as prescribed by an RMP.',
  ARRAY['hypersensitivity to fluoroquinolones or nitroimidazoles', 'pregnancy and lactation', 'history of tendonitis', 'epilepsy', 'severe hepatic impairment', 'long QT syndrome'],
  ARRAY['metallic taste', 'nausea', 'abdominal cramps', 'dizziness'],
  'C',
  'STRICT SCHEDULE H1 PRESCRIPTION MEDICINE. Requires doctor prescription. Strict warning: Avoid all alcohol during and 48 hours after treatment.'
),
(
  'Racecadotril',
  ARRAY['Redotil', 'Enuff', 'Cadotril', 'Zedott'],
  'PMBJP00542', 'Racecadotril Capsules IP 100mg', 34.00,
  'Schedule H', 'Peripheral Enkephalinase Inhibitor (Intestinal Antisecretory)', 'A07XA04', 'second_line', 'AC', 3,
  ARRAY['acute watery diarrhea', 'loose motion', 'secretory diarrhea'],
  '100mg capsule orally three times daily before meals until normal stool is formed (maximum 7 days).',
  ARRAY['bloody or purulent stools with high fever (invasive dysentery)', 'chronic diarrhea'],
  ARRAY['headache', 'mild constipation'],
  'B',
  'Does not cause gut motility paralysis or abdominal distension. Always co-prescribe with ORS.'
),
(
  'Dicyclomine with Paracetamol',
  ARRAY['Cyclopam', 'Spasmonil', 'Baralgan-D', 'Meftal-Spas'],
  'PMBJP00188', 'Dicyclomine 20mg and Paracetamol 500mg Tablets IP', 9.50,
  'Schedule H', 'Antispasmodic & Analgesic Combination', 'A03AA07', 'sos', 'PC', 3,
  ARRAY['stomach cramps', 'abdominal colic', 'spasmodic pain', 'intestinal colic'],
  '1 tablet orally as needed every 8 hours after food. Maximum 3 tablets in 24 hours.',
  ARRAY['glaucoma', 'myasthenia gravis', 'obstructive uropathy / prostate hypertrophy', 'toxic megacolon'],
  ARRAY['dry mouth', 'blurred vision', 'drowsiness'],
  'B',
  'May cause blurred vision and drowsiness; caution with driving.'
),
(
  'Pantoprazole',
  ARRAY['Pan 40', 'Pantocid', 'Pantodac'],
  'PMBJP00055', 'Pantoprazole Gastro-resistant Tablets IP 40mg', 8.50,
  'Schedule H', 'Proton Pump Inhibitor (PPI)', 'A02BC02', 'first_line', 'AC', 14,
  ARRAY['acidity', 'gerd', 'heartburn', 'acid reflux', 'peptic ulcer disease', 'gastric burning', 'sour burps'],
  '40mg orally once daily in the morning 30 to 45 minutes before breakfast.',
  ARRAY['hypersensitivity to substituted benzimidazoles'],
  ARRAY['headache', 'diarrhea', 'nausea'],
  'B',
  'Schedule H Prescription Drug. Best taken on an empty stomach in the morning.'
),
(
  'Antacid & Antiflatulent Suspension',
  ARRAY['Digene', 'Gelusil', 'Mucaine Gel', 'Polycrol'],
  'PMBJP00105', 'Antacid & Antiflatulent Suspension 200ml', 22.00,
  'OTC', 'Antacid & Antiflatulent', 'A02AD01', 'sos', 'PC', 7,
  ARRAY['acidity', 'gas', 'bloating', 'indigestion', 'heartburn', 'epigastric burning'],
  '10ml (2 teaspoonfuls) orally 1 hour after meals and at bedtime as needed.',
  ARRAY['severe renal failure', 'hypophosphatemia'],
  ARRAY['altered bowel habits'],
  'B',
  'Space at least 2 hours apart from other medicines to avoid absorption interference.'
),
(
  'Cetirizine Hydrochloride',
  ARRAY['Cetzine', 'Alerid', 'Okacet', 'Zyrtec'],
  'PMBJP00015', 'Cetirizine Hydrochloride Tablets IP 10mg', 4.20,
  'OTC', 'Second-Generation Antihistamine', 'R06AE07', 'first_line', 'HS', 5,
  ARRAY['allergic rhinitis', 'cold symptoms', 'runny nose', 'sneezing', 'urticaria', 'itching', 'allergy', 'insect bite'],
  '10mg orally once daily at bedtime (HS) with or without food.',
  ARRAY['severe renal failure (CrCl < 10 ml/min)', 'hypersensitivity to hydroxyzine'],
  ARRAY['mild drowsiness', 'dry mouth', 'fatigue'],
  'B',
  'Take at bedtime. Avoid alcohol and operating heavy machinery.'
),
(
  'Dextromethorphan with Chlorpheniramine Syrup',
  ARRAY['Benadryl DR', 'Ascoril D', 'Chericof', 'TusQ-DX'],
  'PMBJP00325', 'Dextromethorphan 10mg & Chlorpheniramine 2mg Syrup 100ml', 26.00,
  'OTC', 'Antitussive & First-Gen Antihistamine', 'R05DA20', 'first_line', 'PC', 5,
  ARRAY['dry cough', 'coughing', 'tickly cough', 'throat irritation', 'cold'],
  '10ml orally every 6 to 8 hours as needed. Maximum 40ml in 24 hours.',
  ARRAY['MAO inhibitor use', 'severe asthma / respiratory depression', 'productive cough with heavy phlegm'],
  ARRAY['mild drowsiness', 'dry mouth'],
  'C',
  'Intended strictly for dry irritating cough. Do not take for productive phlegm.'
),
(
  'Povidone Iodine 2% Gargle',
  ARRAY['Betadine 2% Gargle', 'Wokadine Gargle', 'Povikind Gargle'],
  'PMBJP00845', 'Povidone Iodine Germicide Gargle 2% w/v 100ml', 32.00,
  'OTC', 'Topical Broad-Spectrum Antiseptic Gargle', 'R02AA15', 'first_line', 'PRN', 5,
  ARRAY['sore throat', 'pharyngitis', 'tonsillitis', 'throat pain', 'mouth infection'],
  'Dilute 1:1 with warm water. Gargle for 30 seconds and spit out completely 3 to 4 times daily. Do NOT swallow.',
  ARRAY['iodine allergy', 'active thyroid disease', 'pregnancy and lactation'],
  ARRAY['transient taste alteration'],
  'D',
  'For gargle use only. Spit out completely; do not swallow.'
),
(
  'Saline Nasal Spray',
  ARRAY['Nasoclear', 'Otrivin S', 'Solspre'],
  'PMBJP00714', 'Sodium Chloride 0.65% w/v Nasal Spray 20ml', 25.00,
  'OTC', 'Isotonic Nasal Moisturizer & Decongestant', 'R01AX10', 'first_line', 'PRN', 7,
  ARRAY['nasal congestion', 'blocked nose', 'dry nasal passage', 'sinus', 'cold'],
  '1 to 2 sprays in each nostril 3 to 4 times daily as needed.',
  ARRAY['none documented'],
  ARRAY['mild transient tingling'],
  'A',
  'Safe for daily use. Does not cause rebound rhinitis.'
),
(
  'Ibuprofen',
  ARRAY['Brufen', 'Ibugesic', 'Combiflam (combination)'],
  'PMBJP00038', 'Ibuprofen Tablets IP 400mg', 7.80,
  'OTC', 'NSAID (Non-Steroidal Anti-Inflammatory Drug)', 'M01AE01', 'second_line', 'PC', 3,
  ARRAY['tension headache', 'dental pain', 'musculoskeletal pain', 'dysmenorrhea', 'joint pain'],
  '400mg orally with food or water every 6 to 8 hours as needed. Maximum 1200mg/day.',
  ARRAY['active peptic ulcer / GI bleed', 'severe hypertension', 'chronic kidney disease', 'third trimester pregnancy', 'NSAID asthma'],
  ARRAY['heartburn', 'gastric upset'],
  'D',
  'Always take after food. Do NOT take in suspected dengue or with blood thinners.'
)
ON CONFLICT (generic_name) DO NOTHING;

-- ── SEED CLINICAL DISEASE PROTOCOLS ──────────────────────────────────────────

INSERT INTO clinical_disease_protocols (
  disease_code, disease_name, domain, cardinal_symptoms, first_line_drugs, second_line_drugs,
  physician_dossier_drugs, home_care, ayurvedic_care, clinical_summary
) VALUES
(
  'GI-DIARRHEA-01',
  'Acute Gastroenteritis & Infectious Diarrhea',
  'gastrointestinal',
  ARRAY['diarrhea', 'loose motion', 'loose motions', 'watery stool', 'stomach cramps', 'gastroenteritis'],
  ARRAY['Oral Rehydration Salts (ORS)', 'Zinc Sulfate Dispersible'],
  ARRAY['Racecadotril', 'Dicyclomine with Paracetamol'],
  ARRAY['Ofloxacin with Ornidazole (O2 / Zenflox-OZ)'],
  ARRAY['Homemade sugar-salt ORS: 6 tsp sugar + 1/2 tsp salt in 1 Litre water', 'Rice kanji (starchy rice broth) to reduce stool liquidity', 'Takra (buttermilk) with roasted jeera (cumin) powder', 'Tender coconut water for natural potassium replenishment'],
  ARRAY['Bilva (Bael) Churna: 3g with warm water twice daily (Charaka Samhita astringent enteroprotective)', 'Saunf & Ajwain Kwath: 1/2 tsp boiled in water for antispasmodic cramping relief', 'Kutajarishta: classical botanical formulation for amoebic/bacterial gut dysbiosis'],
  'Acute inflammation of the gastrointestinal mucosa with rapid fluid and electrolyte loss. Primary clinical goal is aggressive oral rehydration and mucosal restoration, while screening for invasive dysenteric features.'
),
(
  'RESP-URTI-01',
  'Acute Upper Respiratory Infection & Pharyngitis',
  'respiratory',
  ARRAY['cough', 'cold', 'sore throat', 'runny nose', 'sneezing', 'nasal congestion', 'throat irritation'],
  ARRAY['Saline Nasal Spray', 'Povidone Iodine 2% Gargle', 'Cetirizine Hydrochloride'],
  ARRAY['Dextromethorphan with Chlorpheniramine Syrup'],
  ARRAY['Ambroxol with Guaiphenesin and Terbutaline', 'Azithromycin 500mg'],
  ARRAY['Warm saline gargles (1/2 tsp salt in warm water) 3 times daily', 'Steam inhalation with a drop of eucalyptus oil for 5 minutes', 'Ginger-tulsi-honey warm decoction for soothing pharyngeal mucosa', 'Elevate head of bed by 15-30 degrees at night to prevent post-nasal drip cough'],
  ARRAY['Sitopaladi Churna: 2g mixed with pure honey twice daily after meals (Sahasrayogam respiratory mucolytic)', 'Mulethi (Licorice) root tea for hoarseness and pharyngeal inflammation', 'Kanthasudharaka Vati: herbal lozenge for throat tickle'],
  'Self-limiting acute viral or superficial bacterial inflammation of the upper aerodigestive tract. Clinical priority is pharyngeal antisepsis, nasal humidification, and distinguishing dry vs. productive bronchial secretions.'
),
(
  'GI-GERD-01',
  'Acid Peptic Disease & Gastroesophageal Reflux',
  'gastrointestinal',
  ARRAY['acidity', 'heartburn', 'acid reflux', 'sour burps', 'epigastric burning', 'gerd', 'indigestion'],
  ARRAY['Antacid & Antiflatulent Suspension'],
  ARRAY['Famotidine 20mg'],
  ARRAY['Pantoprazole 40mg', 'Pantoprazole with Domperidone (Pan-D)'],
  ARRAY['Sip 4-5 tablespoons of cold, low-fat milk during acute burning flare', 'Elevate head of bed by 6 inches; avoid lying flat within 2 hours of eating', 'Eat smaller, frequent non-spicy meals; avoid deep-fried foods, raw onions, and citrus', 'Chew fennel seeds (saunf) after meals for mucosal soothing'],
  ARRAY['Avipattikar Churna: 3-5g with warm water before meals (Bhaishajya Ratnavali Pitta pacifier)', 'Amla (Indian Gooseberry) fresh juice: 10ml in water on empty stomach', 'Yashtimadhu (Licorice) powder: mucosal coating for acid erosion'],
  'Gastric acid hypersecretion and lower esophageal sphincter transient relaxations causing mucosal irritation. Managed with proton pump inhibition before food and antacid buffering after meals.'
),
(
  'NEURO-HEADACHE-01',
  'Acute Tension-Vascular Headache & Migraine',
  'neurological',
  ARRAY['headache', 'migraine', 'throbbing head', 'temple pain', 'forehead pressure', 'tension headache'],
  ARRAY['Paracetamol 650mg'],
  ARRAY['Ibuprofen 400mg'],
  ARRAY['Naproxen with Domperidone', 'Sumatriptan 50mg (Specialist Neurological Dossier)'],
  ARRAY['Rest in a dark, quiet, screen-free room away from visual and auditory triggers', 'Apply a cold compress to temples for throbbing migraine, or warm compress to neck for tension', 'Drink 500ml of water or electrolyte fluid immediately to reverse dehydration triggers', 'Gently massage suboccipital and temporalis muscles with lavender or peppermint oil'],
  ARRAY['Brahmi & Shankhpushpi Kwath: calming adaptogen reducing neuro-vascular vasospasm', 'Shiroabhyanga (warm sesame oil scalp massage) for tension release', 'Pathyadi Kwath: classical Ayurvedic decoction for recurring Cephalalgia / Shiroroga'],
  'Musculoskeletal tension or neurovascular trigeminovascular activation. Triage prioritizes excluding red flags (thunderclap onset, meningeal signs, focal deficits) and providing targeted analgesic rest.'
)
ON CONFLICT (disease_code) DO NOTHING;

-- ── SEED DRUG-DRUG INTERACTIONS ──────────────────────────────────────────────

INSERT INTO drug_drug_interactions (drug_a_generic, drug_b_generic, severity, clinical_effect, management_advice) VALUES
('Ibuprofen', 'Aspirin', 'major', 'Increased risk of gastrointestinal ulceration and bleeding; attenuation of cardioprotective aspirin effects.', 'Avoid combination or use gastroprotective agents under physician supervision.'),
('Ibuprofen', 'Warfarin', 'contraindicated', 'Severe risk of major internal gastrointestinal bleeding due to combined antiplatelet/anticoagulant and gastric mucosal damage.', 'Do not co-administer without urgent specialist coagulation monitoring.'),
('Paracetamol', 'Alcohol', 'moderate', 'Chronic ethanol consumption induces CYP2E1, elevating toxic NAPQI metabolite formation and accelerating acute hepatotoxicity.', 'Limit or avoid alcohol consumption while taking paracetamol. Keep paracetamol dose below 2g/day in regular drinkers.'),
('Pantoprazole', 'Clopidogrel', 'moderate', 'Proton pump inhibitors can diminish the antiplatelet efficacy of clopidogrel by inhibiting CYP2C19 bioactivation.', 'Consider staggered administration or alternative agents like H2 blockers if clinically indicated.'),
('Cetirizine Hydrochloride', 'Alcohol', 'moderate', 'Additive central nervous system depression leading to enhanced drowsiness, impaired psychomotor performance, and dizziness.', 'Avoid alcoholic beverages while taking cetirizine.'),
('Ofloxacin with Ornidazole', 'Alcohol', 'contraindicated', 'Ornidazole inhibits aldehyde dehydrogenase, precipitating acute disulfiram-like ethanol intolerance reaction (flushing, tachycardia, severe vomiting).', 'Strictly avoid all alcohol during treatment and for at least 48 hours post completion.')
ON CONFLICT (drug_a_generic, drug_b_generic) DO NOTHING;
