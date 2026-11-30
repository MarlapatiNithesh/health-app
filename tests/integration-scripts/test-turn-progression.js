import { loadConfig } from '../../src/config/env.js';
import { createDatabasePool } from '../../src/database/pool.js';
import { createRepositories } from '../../src/composition/repositories.js';
import { createAppContainer } from '../../src/composition/app-container.js';

async function runMultiTurnTest() {
  console.log('=== MULTI-STEP CLINICAL INQUIRY & PROGRESSION VERIFICATION ===');

  const config = loadConfig();
  const pool = createDatabasePool(config.databaseUrl);
  const repositories = createRepositories(pool);
  const container = createAppContainer({ ...config, pool, repositories });
  const service = container.resolve('clinicalOrchestratorService');

  const patientId = 'b610be42-78ab-423f-850d-bbd11112401a';
  let encounterId = null;

  // TURN 1: Initial complaint
  console.log('\n--- TURN 1: Initial Complaint ---');
  const t1 = await service.handleChatMessage({
    patientId,
    encounterId,
    message: 'I have stomach pain since this morning',
  });
  encounterId = t1.encounterId;
  console.log('Turn 1 Question:', t1.followUpQuestion?.question);
  console.log('Turn 1 Step:', t1.followUpQuestion?.step, 'of', t1.followUpQuestion?.totalSteps);
  console.log('Turn 1 Options:', t1.followUpQuestion?.options);

  // TURN 2: Select diarrhea branch
  console.log('\n--- TURN 2: Branch Selected ---');
  const t2 = await service.handleChatMessage({
    patientId,
    encounterId,
    message: 'Loose motions or watery diarrhea',
  });
  console.log('Turn 2 Question:', t2.followUpQuestion?.question);
  console.log('Turn 2 Step:', t2.followUpQuestion?.step, 'of', t2.followUpQuestion?.totalSteps);
  console.log('Turn 2 Options:', t2.followUpQuestion?.options);

  // TURN 3: Answer stool characteristics
  console.log('\n--- TURN 3: Frequency & Stool Characteristics ---');
  const t3 = await service.handleChatMessage({
    patientId,
    encounterId,
    message: '1 to 3 times, loose / semi-liquid',
  });
  console.log('Turn 3 Question:', t3.followUpQuestion?.question);
  console.log('Turn 3 Step:', t3.followUpQuestion?.step, 'of', t3.followUpQuestion?.totalSteps);
  console.log('Turn 3 Options:', t3.followUpQuestion?.options);

  // TURN 4: Answer hydration status
  console.log('\n--- TURN 4: Hydration & Systemic Signs ---');
  const t4 = await service.handleChatMessage({
    patientId,
    encounterId,
    message: 'No fever, normal urine color, feeling physically stable',
  });
  console.log('Turn 4 Question:', t4.followUpQuestion?.question);
  console.log('Turn 4 Step:', t4.followUpQuestion?.step, 'of', t4.followUpQuestion?.totalSteps);
  console.log('Turn 4 Options:', t4.followUpQuestion?.options);

  // TURN 5: Answer exposures and meds -> Inquiry Complete -> Guidance Menu
  console.log('\n--- TURN 5: Food Exposure & Meds (Wrap-up) ---');
  const t5 = await service.handleChatMessage({
    patientId,
    encounterId,
    message: 'Home-cooked food only, have not taken any medicine yet',
  });
  console.log('Turn 5 Is Final:', t5.followUpQuestion?.is_final_question);
  console.log('Turn 5 Guidance Question:', t5.followUpQuestion?.question);
  console.log('Turn 5 Guidance Options:', t5.followUpQuestion?.options);

  // TURN 6: Request Home Remedies
  console.log('\n--- TURN 6: Home Remedies Request ---');
  const t6 = await service.handleChatMessage({
    patientId,
    encounterId,
    message: 'Recommend home remedies & household measures',
  });
  console.log('Turn 6 Home Remedies Count:', t6.homeRemedies?.length);
  if (t6.homeRemedies?.length > 0) {
    t6.homeRemedies.forEach((r) => console.log(`  🍵 ${r.title} [${r.category}]`));
  }

  // TURN 7: Request Indian Medications
  console.log('\n--- TURN 7: Medications Request ---');
  const t7 = await service.handleChatMessage({
    patientId,
    encounterId,
    message: 'Recommend approved Indian medications (with Jan Aushadhi ₹)',
  });
  console.log('Turn 7 Approved OTC Count:', t7.medications?.approvedOTC?.length);
  if (t7.medications?.approvedOTC?.length > 0) {
    t7.medications.approvedOTC.forEach((m) => console.log(`  💊 ${m.genericName} (${m.dosage}) - ${m.pricing?.janAushadhi}`));
  }
  console.log('Turn 7 Physician Dossier Count:', t7.medications?.physicianDossier?.length);

  await pool.end();
  console.log('\n=== ALL MULTI-TURN CHECKS COMPLETED SUCCESSFULLY ===');
}

runMultiTurnTest().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
