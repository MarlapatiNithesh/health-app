import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/harness.js';

describe('Elderly Healthcare App UI/UX Redesign - End-to-End Test Suite', () => {
  let env;
  let token1;
  let member1Id;
  let token2;
  let member2Id;

  before(async () => {
    env = await createTestEnv({ clock: '09:00' });
  });

  after(async () => {
    await env.close();
  });

  const api = (method, path, body, token) => env.api(method, path, token, body);
  const get = (path, token) => api('GET', path, undefined, token);
  const post = (path, body, token) => api('POST', path, body, token);
  const put = (path, body, token) => api('PUT', path, body, token);
  const del = (path, token) => api('DELETE', path, undefined, token);

  // Setup User 1 (Elderly Patient)
  it('Setup: Register elderly user with full profile', async () => {
    const signup = await env.api('POST', '/auth/signup', null, {
      email: `elderly_${Date.now()}@test.fitsure`,
      password: 'SecurePassword123!',
      fullName: 'Margaret Gable (Age 72)',
      acceptTerms: true,
    });
    assert.equal(signup.status, 201);
    token1 = signup.body.accessToken;
    member1Id = signup.body.member.id;
    assert.ok(token1 && member1Id);
  });

  // Test Case 1 & 2: User has multiple medicines scheduled at the same time (4 medicines at 09:00 AM)
  it('Test Cases 1 & 2: User has four medicines scheduled at 09:00 AM grouped by slot', async () => {
    // Calling /api/medications initializes default regimen with 4 morning meds
    const res = await get('/api/medications', token1);
    assert.equal(res.status, 200);
    const meds = res.body.medications;
    assert.ok(meds.length >= 4);

    // Fetch today schedule
    const schedRes = await get('/api/medications/today-schedule', token1);
    assert.equal(schedRes.status, 200);
    const { groupedTimeSlots, groupedByDaySegment } = schedRes.body;

    // Find the 09:00 AM slot
    const slot9am = groupedTimeSlots.find((s) => s.scheduledTime === '09:00');
    assert.ok(slot9am, '09:00 AM slot should exist');
    assert.ok(slot9am.medicines.length >= 4, 'Should have at least 4 medicines scheduled at 09:00 AM');

    // Verify morning day segment exists
    assert.ok(groupedByDaySegment.Morning.length >= 4, 'Morning segment should contain morning medicines');
  });

  // Test Case 3: User confirms one medicine individually
  it('Test Case 3: Confirm one medicine individually and check stock decrements', async () => {
    const schedRes = await get('/api/medications/today-schedule', token1);
    const slot9am = schedRes.body.groupedTimeSlots.find((s) => s.scheduledTime === '09:00');
    const firstMed = slot9am.medicines[0];

    const prevStock = firstMed.stockCount;

    // Log individual dose
    const logRes = await post(`/api/medications/${firstMed.medicationId}/log`, {
      scheduledTime: '09:00',
      status: 'TAKEN',
    }, token1);
    assert.equal(logRes.status, 200);
    assert.equal(logRes.body.log.status, 'TAKEN');

    // Verify stock decremented
    const refetchMeds = await get('/api/medications', token1);
    const updated = refetchMeds.body.medications.find((m) => m.id === firstMed.medicationId);
    assert.equal(updated.stock_count, Math.max(0, prevStock - 1));
  });

  // Test Case 4: User confirms all medicines in a group (Take All)
  it('Test Case 4: Group confirmation (Take All) marks all medicines in slot as TAKEN', async () => {
    const schedRes = await get('/api/medications/today-schedule', token1);
    const slot9am = schedRes.body.groupedTimeSlots.find((s) => s.scheduledTime === '09:00');

    // Batch log all remaining
    const batchRes = await post('/api/medications/batch-log', {
      scheduledTime: '09:00',
      status: 'TAKEN',
    }, token1);
    assert.equal(batchRes.status, 200);
    assert.ok(batchRes.body.loggedCount >= 3);

    // Verify all in slot are now TAKEN
    const refetchSched = await get('/api/medications/today-schedule', token1);
    const updatedSlot = refetchSched.body.groupedTimeSlots.find((s) => s.scheduledTime === '09:00');
    assert.equal(updatedSlot.allTaken, true);
    assert.equal(updatedSlot.pendingCount, 0);
  });

  // Test Case 5: User taps Take All twice (Idempotency and duplicate prevention)
  it('Test Case 5: Tapping Take All twice does NOT double-decrement stock', async () => {
    const medsBefore = (await get('/api/medications', token1)).body.medications;
    const stockSnapshot = new Map(medsBefore.map((m) => [m.id, m.stock_count]));

    // Repeating batch log should be safe and idempotent
    const repeatBatch = await post('/api/medications/batch-log', {
      scheduledTime: '09:00',
      status: 'TAKEN',
    }, token1);
    assert.equal(repeatBatch.status, 200);

    const medsAfter = (await get('/api/medications', token1)).body.medications;
    for (const m of medsAfter) {
      assert.equal(m.stock_count, stockSnapshot.get(m.id), `Stock of ${m.name} must not decrement twice`);
    }
  });

  // Test Case 6: Medicine stock reaches zero (Bounded at 0, no negative numbers)
  it('Test Case 6: Stock decrement never goes below 0', async () => {
    // Create medication with 1 dose remaining
    const createMed = await post('/api/medications', {
      name: 'Insulin Glargine',
      dosage: '10 units',
      scheduledTimes: ['22:00'],
      stockCount: 1,
      lowStockThreshold: 5,
    }, token1);
    assert.equal(createMed.status, 201);
    const medId = createMed.body.medication.id;

    // Log dose 1
    await post(`/api/medications/${medId}/log`, { scheduledTime: '22:00', scheduledDate: '2026-11-20', status: 'TAKEN' }, token1);
    
    // Log dose 2 on another date
    await post(`/api/medications/${medId}/log`, { scheduledTime: '22:00', scheduledDate: '2026-11-21', status: 'TAKEN' }, token1);

    const check = (await get('/api/medications', token1)).body.medications.find((m) => m.id === medId);
    assert.equal(check.stock_count, 0, 'Stock count must stop at 0, never negative');
  });

  // Test Case 7: Multiple medicines running low
  it('Test Case 7: GET /api/medications/low-stock returns ALL low stock medicines and summary', async () => {
    const lowStock = await get('/api/medications/low-stock', token1);
    assert.equal(lowStock.status, 200);
    assert.ok(lowStock.body.totalCount >= 2, 'Should detect multiple medicines running low');
    assert.ok(Array.isArray(lowStock.body.lowStockMeds));
    for (const med of lowStock.body.lowStockMeds) {
      assert.ok(med.stock_count <= med.low_stock_threshold);
      assert.ok(med.days_remaining !== undefined);
      assert.ok(med.name && med.dosage);
    }
  });

  // Test Case 8: User snoozes a medicine
  it('Test Case 8: Snooze records SNOOZED status and notes', async () => {
    const meds = (await get('/api/medications', token1)).body.medications;
    const med = meds.find((m) => m.scheduled_times.includes('13:00')) || meds[0];

    const snoozeRes = await post(`/api/medications/${med.id}/log`, {
      scheduledTime: '13:00',
      status: 'SNOOZED',
      notes: 'Snoozed 15m by user',
    }, token1);
    assert.equal(snoozeRes.status, 200);
    assert.equal(snoozeRes.body.log.status, 'SNOOZED');
  });

  // Test Case 9: User misses a medicine (Dose on past date marked MISSED)
  it('Test Case 9: Scheduled dose on past date is tracked as MISSED when unlogged', async () => {
    const pastSched = await get('/api/medications/today-schedule?date=2026-11-01', token1);
    assert.equal(pastSched.status, 200);
    assert.ok(pastSched.body.schedule.length > 0);
    const unloggedDose = pastSched.body.schedule[0];
    assert.equal(unloggedDose.status, 'MISSED', 'Past unlogged doses must have status MISSED');
  });

  // Test Case 10 & 11: Food photo AI Identification (Live photo & upload)
  it('Test Cases 10 & 11: AI Food identification parses photo and returns dish, items, macros', async () => {
    const identifyRes = await post('/api/meals/identify-food', {
      photoBase64: 'data:image/jpeg;base64,dGVzdGZvb2RpbWFnZQ==',
      foodNameHint: 'Steamed Salmon with Asparagus and Brown Rice',
    }, token1);
    assert.equal(identifyRes.status, 200);
    assert.equal(identifyRes.body.identified, true);
    assert.ok(identifyRes.body.dishName);
    assert.ok(Array.isArray(identifyRes.body.items));
    assert.ok(identifyRes.body.nutrition.calories > 0);
  });

  // Test Case 12 & 13: User edits food items, serving size, and saves multiple meals
  it('Test Cases 12 & 13: Save multiple meals on same day and edit meal items/serving size', async () => {
    const todayStr = new Date().toISOString().split('T')[0];

    // Meal 1: Breakfast
    const meal1 = await post('/api/meals', {
      mealType: 'BREAKFAST',
      title: 'Steel Cut Oatmeal with Blueberries',
      items: ['Oatmeal 1 cup', 'Fresh Blueberries 50g', 'Walnuts 20g'],
      calories: 360,
      carbsGrams: 52,
      proteinGrams: 12,
      fatGrams: 9,
      date: todayStr,
    }, token1);
    assert.equal(meal1.status, 201);
    const mealId = meal1.body.meal.id;

    // Meal 2: Lunch
    const meal2 = await post('/api/meals', {
      mealType: 'LUNCH',
      title: 'Mediterranean Lentil Soup',
      items: ['Lentil soup 1.5 cups', 'Whole wheat pita', 'Side salad'],
      calories: 480,
      carbsGrams: 64,
      proteinGrams: 22,
      fatGrams: 11,
      date: todayStr,
    }, token1);
    assert.equal(meal2.status, 201);

    // Edit meal 1 serving size & calories
    const editRes = await put(`/api/meals/${mealId}`, {
      title: 'Steel Cut Oatmeal with Blueberries & Honey',
      calories: 410,
      carbsGrams: 62,
    }, token1);
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.meal.title, 'Steel Cut Oatmeal with Blueberries & Honey');
    assert.equal(editRes.body.meal.calories, 410);

    // Fetch day meals to verify both meals exist
    const dayMeals = await get(`/api/meals?date=${todayStr}`, token1);
    assert.equal(dayMeals.status, 200);
    assert.ok(dayMeals.body.meals.length >= 2);
    assert.ok(dayMeals.body.summary.totalCalories >= 890);
  });

  // Test Case 14 & 15: Monthly meal calendar navigation
  it('Test Cases 14 & 15: Monthly meal calendar retrieves dates with meals and navigates months', async () => {
    const now = new Date();
    const currYear = now.getFullYear();
    const currMonth = now.getMonth() + 1;

    const calRes = await get(`/api/meals/calendar?year=${currYear}&month=${currMonth}`, token1);
    assert.equal(calRes.status, 200);
    assert.ok(Array.isArray(calRes.body.datesWithMeals));
    assert.ok(calRes.body.dailySummaries);

    // Navigate to previous month
    const prevMonth = currMonth === 1 ? 12 : currMonth - 1;
    const prevYear = currMonth === 1 ? currYear - 1 : currYear;
    const prevCalRes = await get(`/api/meals/calendar?year=${prevYear}&month=${prevMonth}`, token1);
    assert.equal(prevCalRes.status, 200);
    assert.equal(prevCalRes.body.month, prevMonth);
  });

  // Test Case 16: User has no meals recorded on a date
  it('Test Case 16: Empty date query returns empty meals array without fake seeding', async () => {
    // Query a date in 2025 where user recorded nothing
    const emptyDateRes = await get('/api/meals?date=2025-01-15', token1);
    assert.equal(emptyDateRes.status, 200);
    assert.equal(emptyDateRes.body.meals.length, 0);
    assert.equal(emptyDateRes.body.summary.totalCalories, 0);
  });

  // Test Case 17 & 18: API Error handling & invalid inputs
  it('Test Cases 17 & 18: Validation errors return 400 with helpful error messages', async () => {
    // Missing required meal title
    const badMeal = await post('/api/meals', { calories: 300 }, token1);
    assert.equal(badMeal.status, 400);

    // Missing required medication name
    const badMed = await post('/api/medications', { instructions: 'take daily' }, token1);
    assert.equal(badMed.status, 400);
  });

  // Test Case 19: User logs out and another user logs in (Complete Data Isolation)
  it('Test Case 19: Complete data isolation between different authenticated users', async () => {
    // Register User 2
    const signup2 = await env.api('POST', '/auth/signup', null, {
      email: `elderly_user2_${Date.now()}@test.fitsure`,
      password: 'SecurePassword123!',
      fullName: 'Arthur Pendelton (Age 68)',
      acceptTerms: true,
    });
    assert.equal(signup2.status, 201);
    token2 = signup2.body.accessToken;
    member2Id = signup2.body.member.id;

    // User 2 fetches meals on today: user 1's meals must NOT leak
    const user2Meals = await get(`/api/meals?date=${new Date().toISOString().split('T')[0]}`, token2);
    assert.equal(user2Meals.status, 200);
    // User 2 cannot see Margaret's custom Oatmeal
    const leaked = user2Meals.body.meals.some((m) => m.title.includes('Oatmeal with Blueberries & Honey'));
    assert.equal(leaked, false, 'User 2 must never see User 1 data');

    // User 2 cannot access or delete User 1's medications
    const user1Meds = (await get('/api/medications', token1)).body.medications;
    const user1MedId = user1Meds[0].id;

    const unauthorizedDel = await del(`/api/medications/${user1MedId}`, token2);
    // Either 200 with deleted=true scoped to 0 rows, or not found, but User 1 med remains intact
    const checkUser1Med = (await get('/api/medications', token1)).body.medications.find((m) => m.id === user1MedId);
    assert.ok(checkUser1Med, 'User 1 medication must still exist and never be deleted by User 2');
  });
});
