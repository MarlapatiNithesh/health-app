import { pipeline } from '@xenova/transformers';
import { createDatabasePool } from '../src/database/pool.js';
import { logger } from '../src/logger.js';

export async function computeAndSaveDrugEmbeddings(pool) {
  console.log('[DrugEmbeddings] Initializing Hugging Face pipeline (Xenova/all-MiniLM-L6-v2)...');
  const extractor = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');

  const medsRes = await pool.query('SELECT id, generic_name, brand_names, therapeutic_class, indications FROM indian_medicines;');
  console.log(`[DrugEmbeddings] Found ${medsRes.rows.length} medicines to vectorize.`);

  for (const med of medsRes.rows) {
    const textToEmbed = [
      med.generic_name,
      med.therapeutic_class,
      (med.brand_names || []).join(' '),
      (med.indications || []).join(' '),
    ].join('. ');

    const out = await extractor(textToEmbed, { pooling: 'mean', normalize: true });
    const vector = Array.from(out.data);

    await pool.query(
      'UPDATE indian_medicines SET clinical_embedding = $1 WHERE id = $2;',
      [vector, med.id]
    );
  }

  console.log('[DrugEmbeddings] Medicines vectorized successfully.');

  const protoRes = await pool.query('SELECT id, disease_name, domain, cardinal_symptoms, clinical_summary FROM clinical_disease_protocols;');
  console.log(`[DrugEmbeddings] Found ${protoRes.rows.length} disease protocols to vectorize.`);

  for (const proto of protoRes.rows) {
    const textToEmbed = [
      proto.disease_name,
      proto.domain,
      (proto.cardinal_symptoms || []).join(' '),
      proto.clinical_summary,
    ].join('. ');

    const out = await extractor(textToEmbed, { pooling: 'mean', normalize: true });
    const vector = Array.from(out.data);

    await pool.query(
      'UPDATE clinical_disease_protocols SET symptom_embedding = $1 WHERE id = $2;',
      [vector, proto.id]
    );
  }

  console.log('[DrugEmbeddings] Clinical disease protocols vectorized successfully.');
}

// Standalone execution
if (process.argv[1]?.endsWith('seed-drug-embeddings.js')) {
  const pool = createDatabasePool(process.env.DATABASE_URL);
  computeAndSaveDrugEmbeddings(pool)
    .then(() => {
      console.log('Done!');
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
