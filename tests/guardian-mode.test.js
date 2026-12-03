import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';

describe('Guardian Mode User Role, 30m/2h Meds & 3-Cap Meals Escalation, Today Summary & Pharmacy Fulfillment', () => {
  let env;
  let patient;
  let guardianPhoneOnly;
  let stranger;

  before(async () => {
    env = await createTestEnv({ timeZone: 'Asia/Kolkata', clock: '07:45' });
    env.setNow(await env.instant(0, '07:45'));

    // 1. Patient account with a scheduled dose & low stock + Paracetamol (in formulary)
    const pSignup = await env.api('POST', '/auth/signup', null, {
      email: 'mom-patient@example.com',
      password: 'Password123!',
      fullName: 'Sunita Sharma',
      phone: '+919876543210',
      acceptTerms: true,
    });
    assert.equal(pSignup.status, 201);
    patient = { token: pSignup.body.accessToken, memberId: pSignup.body.member.id };

    // 2. Guardian-only user signing up with phone + primaryRole = 'guardian'
    const gSignup = await env.api('POST', '/auth/signup', null, {
      email: 'rahul-guardian@example.com',
      password: 'Password123!',
      fullName: 'Rahul Sharma',
      phone: '9811223344',
      primaryRole: 'guardian',
      acceptTerms: true,
    });
    assert.equal(gSignup.status, 201);
    assert.equal(gSignup.body.member.primaryRole, 'guardian');
    assert.equal(gSignup.body.member.phoneE164, '+919811223344');
    guardianPhoneOnly = { token: gSignup.body.accessToken, memberId: gSignup.body.member.id };

    // 3. Unrelated user (must receive 403)
    const sUser = await env.createUser({ name: 'Stranger' });
    stranger = { token: sUser.token, memberId: sUser.id };

    // Patient enrolls Guardian by phone ONLY (no email in care_contact!) -> should still link via phone_e164!
    const enrol = await env.api('POST', '/me/guardians', patient.token, {
      name: 'Rahul Sharma',
      phone: '+91 98112 23344',
      relationship: 'Son',
    });
    assert.equal(enrol.status, 201);
    assert.equal(enrol.body.guardian.accessLevel, 'clinical', 'default guardian access tier must be clinical');
    assert.equal(enrol.body.invite.hasAccount, true, 'phone-matched guardian must link automatically');

    // Patient creates medication with low stock (3 tablets remaining, 1/day -> 3 days left)
    const medRes = await env.api('POST', '/me/care/medications', patient.token, {
      name: 'Paracetamol',
      dose: '650 mg',
      frequency: 'once daily',
      startedAt: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
      schedule: [{ time: '08:00', note: 'After food' }],
      supply: { remaining: 3, perDose: 1, unit: 'tablet' },
    });
    assert.equal(medRes.status, 201);
    await env.pool.query('UPDATE clinical_records SET start_at = $1, created_at = $1 WHERE id = $2', [await env.instant(-1, '00:00'), medRes.body.medication.id]);

    // Ensure breakfast meal window exists at 08:00
    await env.api('PUT', '/me/alarms', patient.token, {
      mealWindows: {
        breakfast: { start: '08:00', end: '09:30', reminderMinutesBefore: 15 },
      },
    });
  });

  after(async () => {
    await env.close();
  });

  it('1) reminds patient every 30m for 2h (max 4) for meds, max 3 times for meals, and sends guardian-friendly SOS copy at 120m / 60m', async () => {
    await env.app.locals.dailyChrono.sweep();

    // Medicine reminders at 08:02, 08:32, 09:02, 09:32 -> 4 prompts across 2 hours, plus meal reminders at 08:02, 08:22, 08:42 (max 3)
    for (const hhmm of ['08:02', '08:22', '08:32', '08:42', '09:02', '09:32']) {
      env.setNow(await env.instant(0, hhmm));
      await env.app.locals.dailyChrono.sweep();
      await env.app.locals.doseEscalation.sweep();
    }

    const patientNotifs = (await env.api('GET', '/notifications', patient.token)).body.notifications;
    const missedMealPrompts = patientNotifs.filter((n) => n.sourceType === 'missed_meal_reminder');
    assert.ok(missedMealPrompts.length <= 3, `meal follow-up prompts capped at <= 3, got ${missedMealPrompts.length}`);

    // At 09:32 (92m overdue): Breakfast (60m) MUST have escalated to Guardian, Medicine (120m) MUST NOT have escalated yet
    let gNotifs = (await env.api('GET', '/notifications', guardianPhoneOnly.token)).body.notifications;
    const mealPush = gNotifs.find((n) => n.sourceType === 'guardian_missed_meal');
    assert.ok(mealPush, 'guardian receives in-app missed meal push after 60m');
    assert.match(mealPush.title, /Sunita Sharma has not taken Breakfast/i);
    assert.ok(!gNotifs.some((n) => n.sourceType === 'guardian_sos_missed_dose'), 'no medicine escalation before 120m (2h)');

    // At 10:05 (125m overdue): Medicine SOS fires at 2h with guardian-centric copy, and patient medicine reminders stop at 120m
    env.setNow(await env.instant(0, '10:05'));
    const esc = await env.app.locals.doseEscalation.sweep();
    assert.ok(esc.caregiverAlerts >= 1, '120m threshold triggers Guardian SOS for missed dose');

    gNotifs = (await env.api('GET', '/notifications', guardianPhoneOnly.token)).body.notifications;
    const dosePush = gNotifs.find((n) => n.sourceType === 'guardian_sos_missed_dose');
    assert.ok(dosePush, 'guardian receives in-app SOS dose push at 125m');
    assert.match(dosePush.title, /Sunita Sharma has not taken Paracetamol 650 mg/i);
    assert.equal(gNotifs.filter((n) => n.sourceType === 'guardian_sos_missed_dose').length, 1, 'strictly 1 notification per missed dose');
    assert.equal(gNotifs.filter((n) => n.sourceType === 'guardian_missed_meal').length, 1, 'strictly 1 notification per missed meal');
    assert.ok(gNotifs.some((n) => n.sourceType === 'guardian_alert' && n.metadata?.type === 'guardian_refill'), 'guardian automatically receives low-stock shortage push alert on medication save');
    assert.equal(gNotifs.filter((n) => n.sourceType === 'guardian_alert' && n.metadata?.triggerKey === 'low_medicine').length, 1, 'strictly 1 notification per low-stock medicine');
  });

  it('2) serves 100% patient-only Guardian Mode overview (no self-data) & supports acknowledgement + assisted take', async () => {
    // Watching list exposes missedMeals, overdueDoses & lowMedicines
    const watch = await env.api('GET', '/me/guardians/watching', guardianPhoneOnly.token);
    assert.equal(watch.status, 200);
    assert.equal(watch.body.patients.length, 1);
    const pCard = watch.body.patients[0];
    assert.equal(pCard.patientName, 'Sunita Sharma');
    assert.ok(pCard.overdueDoses.length >= 1, 'overdue dose shown');
    assert.ok(pCard.missedMeals.length >= 1, 'missed meal shown');
    assert.ok(pCard.lowMedicines.length >= 1, 'low medicine shown');

    // Patient logs Lunch and 3 glasses of water — Guardian Today Summary must match Patient /me/today 1:1
    const mealRes = await env.api('POST', '/me/nutrition/meals', patient.token, {
      mealType: 'lunch',
      title: 'Dal Khichdi & Curd',
      calories: 420,
      proteinG: 16,
      carbsG: 62,
      fatG: 9,
    });
    assert.equal(mealRes.status, 201);
    const waterRes = await env.api('POST', '/me/nutrition/water', patient.token, { glasses: 3 });
    assert.equal(waterRes.status, 201);

    const pToday = await env.api('GET', '/me/today', patient.token);
    assert.equal(pToday.status, 200);

    // Dedicated Patient-Only Overview + Today Summary scorecard
    const ov = await env.api('GET', `/me/guardians/watching/${patient.memberId}/overview`, guardianPhoneOnly.token);
    assert.equal(ov.status, 200);
    assert.equal(ov.body.patient.name, 'Sunita Sharma');
    assert.equal(ov.body.patient.id, patient.memberId);
    assert.ok(ov.body.medications.doses.length >= 1);
    assert.ok(ov.body.clinicalSummary, 'clinical access includes physician summary');
    assert.ok(ov.body.todaySummary, 'todaySummary scorecard included in patient overview');
    assert.equal(ov.body.todaySummary.date, pToday.body.date, 'guardian summary date must match patient /me/today date');
    assert.ok(['attention', 'watch', 'all_clear'].includes(ov.body.todaySummary.status));
    assert.ok(ov.body.todaySummary.meds.total >= 1);
    assert.ok(ov.body.todaySummary.meds.missed >= 1);
    assert.equal(ov.body.todaySummary.meals.breakfast.status, 'missed');
    assert.equal(ov.body.todaySummary.meals.lunch.status, 'logged');
    assert.match(ov.body.todaySummary.meals.lunch.title, /Dal Khichdi/i);
    assert.equal(ov.body.todaySummary.meals.lunch.calories, 420);
    assert.equal(ov.body.todaySummary.hydration.glasses, pToday.body.nutrition.water.glasses);
    assert.equal(ov.body.todaySummary.hydration.targetGlasses, pToday.body.nutrition.water.targetGlasses);
    assert.equal(ov.body.todaySummary.nutrition.consumedKcal, Math.round(pToday.body.nutrition.energy.consumedKcal));

    // Unauthorized stranger gets 403
    const denied = await env.api('GET', `/me/guardians/watching/${patient.memberId}/overview`, stranger.token);
    assert.equal(denied.status, 403);

    // Acknowledge alert + Assisted mark-taken
    const ack = await env.api('POST', `/me/guardians/watching/${patient.memberId}/acknowledge`, guardianPhoneOnly.token, {
      alertKey: 'missed_medication',
      note: 'Calling Mom right now',
    });
    assert.equal(ack.status, 200);
    assert.equal(ack.body.acknowledgement.note, 'Calling Mom right now');

    const doseId = ov.body.medications.doses[0].id;
    const assisted = await env.api('POST', `/me/guardians/watching/${patient.memberId}/doses/${doseId}/take`, guardianPhoneOnly.token, {});
    assert.equal(assisted.status, 200);
    assert.equal(assisted.body.dose.status, 'done');
  });

  it('3) handles patient delivery address, saved nearby chemist, real PMBJP formulary pricing, and auto-restock on delivery', async () => {
    // Guardian adds patient delivery address
    const addrRes = await env.api('POST', `/me/guardians/watching/${patient.memberId}/addresses`, guardianPhoneOnly.token, {
      label: 'Mom Home',
      recipientName: 'Sunita Sharma',
      recipientPhone: '+919876543210',
      line1: 'Flat 402, Green Park Residency',
      city: 'New Delhi',
      state: 'Delhi',
      pincode: '110016',
      lat: 28.5597,
      lng: 77.2070,
      isDefault: true,
    });
    assert.equal(addrRes.status, 201);

    // Guardian saves neighborhood chemist
    const storeRes = await env.api('POST', `/me/guardians/watching/${patient.memberId}/pharmacies`, guardianPhoneOnly.token, {
      storeName: 'Sharma Medicos 24x7',
      storeType: 'local_chemist',
      phone: '+919810001122',
      whatsappNumber: '+919810001122',
      address: 'Green Park Market, New Delhi',
      pincode: '110016',
      lat: 28.5591,
      lng: 77.2065,
      isFavorite: true,
    });
    assert.equal(storeRes.status, 201);

    // Nearby discovery returns saved Favorite Chemist with distanceKm
    const nearby = await env.api('GET', `/me/guardians/watching/${patient.memberId}/pharmacies/nearby`, guardianPhoneOnly.token);
    assert.equal(nearby.status, 200);
    assert.ok(nearby.body.stores.some((s) => s.storeName === 'Sharma Medicos 24x7' && s.distanceKm != null));

    // Guardian starts refill cart -> resolves real PMBJP MRP from indian_medicines (11.50 for Paracetamol 650mg) + delivery address + WhatsApp basket link
    const portal = await env.api('POST', `/me/guardians/watching/${patient.memberId}/refill`, guardianPhoneOnly.token, {
      urgency: 'critical',
    });
    assert.equal(portal.status, 201);
    const paracetamol = portal.body.medicines.find((m) => m.name === 'Paracetamol');
    assert.ok(paracetamol, 'Paracetamol present in cart');
    assert.equal(paracetamol.janAushadhiCode, 'PMBJP00042');
    assert.equal(paracetamol.estimatedJanAushadhiPriceInr, 11.5);
    assert.equal(portal.body.deliveryAddress.pincode, '110016');
    assert.ok(portal.body.basketLinks.whatsappBasket.includes('919810001122'));
    assert.ok(portal.body.basketLinks.whatsappBasket.includes('110016'));

    // Confirm ordered via Apollo Pharmacy
    const confirm = await env.api('POST', `/shared/guardian/refill/${portal.body.token}/confirm`, null, {
      orderedByName: 'Rahul Sharma',
      orderedChannel: 'apollo',
      deliveryEta: 'Today Evening',
    });
    assert.equal(confirm.status, 200);
    assert.equal(confirm.body.orderedChannel, 'apollo');

    // Before delivery, supply is 2 remaining (was 3, minus 1 from assisted take)
    const beforeDeliver = await env.api('GET', `/me/guardians/watching/${patient.memberId}/overview`, guardianPhoneOnly.token);
    assert.equal(beforeDeliver.body.medications.items[0].supply.remaining, 2);

    // Mark delivered -> auto-increments stock by +10 tablets (1 pack x 10 units) -> 12 tablets remaining!
    const deliver = await env.api('POST', `/shared/guardian/refill/${portal.body.token}/deliver`, null, {});
    assert.equal(deliver.status, 200);
    assert.equal(deliver.body.delivered.status, 'delivered');
    assert.equal(deliver.body.delivered.restocked[0].addedUnits, 10);
    assert.equal(deliver.body.delivered.restocked[0].newRemaining, 12);
  });
});
