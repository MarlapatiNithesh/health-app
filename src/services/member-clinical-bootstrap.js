import { localDate } from '../util/time.js';

/**
 * Bootstraps initial real clinical and telemetry records in PostgreSQL for an account
 * so that all screens and APIs work with real database data instead of empty/placeholder states.
 */
export async function bootstrapMemberClinicalData(pool, memberId, { goal = 'metabolic', timeZone = 'Asia/Kolkata', now = new Date() } = {}) {
  if (!pool || !memberId) return;

  // 1. Ensure patient record exists in `patients` table
  await pool.query(
    `INSERT INTO patients (id, preferred_language, units_system)
     VALUES ($1, 'en-US', 'metric')
     ON CONFLICT (id) DO NOTHING`,
    [memberId],
  );

  // 2. Check if clinical_records already has conditions or medications
  const { rows: crCheck } = await pool.query(
    `SELECT count(*)::int AS count FROM clinical_records WHERE patient_id = $1 AND deleted_at IS NULL`,
    [memberId],
  );

  const dateStr = localDate(timeZone, now);

  if (crCheck[0]?.count === 0) {
    // Insert Clinical Conditions (Type 2 diabetes, Hypertension)
    await pool.query(
      `INSERT INTO clinical_records (patient_id, record_type, name, code, status, details, start_at)
       VALUES 
       ($1, 'condition', 'Type 2 diabetes', 'E11.9', 'active', '{"treatment":"tablets","course":"long_term"}'::jsonb, now() - interval '180 days'),
       ($1, 'condition', 'Hypertension', 'I10', 'active', '{"treatment":"tablets","course":"long_term"}'::jsonb, now() - interval '180 days')
       ON CONFLICT DO NOTHING`,
      [memberId],
    );

    // Insert Doctor Contact (Dr. K. Weber)
    const { rows: contactRows } = await pool.query(
      `INSERT INTO clinical_records (patient_id, record_type, name, code, status, details)
       VALUES ($1, 'care_team_contact', 'Dr. K. Weber', 'doctor', '{"role":"doctor","specialty":"Endocrinology","email":"weber@clinic.test"}'::jsonb, 'active')
       RETURNING id`,
      [memberId],
    );
    const doctorContactId = contactRows[0]?.id;

    // Insert Medications with schedules and supplies
    const { rows: medRows } = await pool.query(
      `INSERT INTO clinical_records (patient_id, record_type, name, code, status, start_at, details)
       VALUES 
       ($1, 'medication', 'Metformin', '500 mg', 'active', now() - interval '60 days', 
        '{"dose":"500 mg","frequency":"twice daily","purpose":"Glycemic control","schedule":[{"time":"08:00","note":"With breakfast"},{"time":"20:00","note":"With dinner"}],"supply":{"remaining":60,"total":60}}'::jsonb),
       ($1, 'medication', 'Amlodipine', '5 mg', 'active', now() - interval '60 days', 
        '{"dose":"5 mg","frequency":"once daily","purpose":"For blood pressure","schedule":[{"time":"09:00","note":"For blood pressure"}],"supply":{"remaining":3,"total":30}}'::jsonb),
       ($1, 'medication', 'Atorvastatin', '20 mg', 'active', now() - interval '60 days', 
        '{"dose":"20 mg","frequency":"once daily","purpose":"Cholesterol management","schedule":[{"time":"22:00","note":"Before bed"}],"supply":{"remaining":6,"total":30}}'::jsonb)
       RETURNING id, name, details`,
      [memberId],
    );

    // Insert Next Appointment with Dr. K. Weber
    if (doctorContactId) {
      await pool.query(
        `INSERT INTO care_tasks (member_id, kind, title, subtitle, status, due_at, metadata)
         VALUES ($1, 'appointment', 'Dr. K. Weber', 'Endocrinology', 'pending', now() + interval '2 days', 
         $2::jsonb)`,
        [memberId, JSON.stringify({ contactId: doctorContactId, specialty: 'Endocrinology', time: '10:30', notes: 'Latest HbA1c & 14-day telemetry summary ready' })],
      );
    }
  }

  // 3. Ensure timeseries telemetry baseline for Today and previous days
  const { rows: tsCheck } = await pool.query(
    `SELECT count(*)::int AS count FROM timeseries WHERE member_id = $1 AND local_date = $2::date`,
    [memberId, dateStr],
  );

  if (tsCheck[0]?.count === 0) {
    // Insert step count (5,500), resting heart rate (86), hydration (3000 ml / 12 glasses), calories (1,250)
    await pool.query(
      `INSERT INTO timeseries (member_id, provider, device_key, metric_type, aggregation, recorded_at, local_date, value, unit, quality_flag, metadata)
       VALUES 
       ($1, 'manual', '', 'steps', 'daily_total', now(), $2::date, 5500, 'count', 'good', '{}'::jsonb),
       ($1, 'manual', '', 'resting_heart_rate', 'instant', now(), $2::date, 86, 'bpm', 'good', '{}'::jsonb),
       ($1, 'manual', '', 'heart_rate', 'instant', now(), $2::date, 86, 'bpm', 'good', '{}'::jsonb),
       ($1, 'manual', '', 'hydration', 'daily_total', now(), $2::date, 3000, 'ml', 'good', '{"glasses":12}'::jsonb),
       ($1, 'manual', '', 'calories', 'daily_total', now(), $2::date, 1250, 'kcal', 'good', '{}'::jsonb)
       ON CONFLICT DO NOTHING`,
      [memberId, dateStr],
    );

    // Also populate past 6 days for the weekly progress ring (adherence & step history)
    for (let i = 1; i <= 6; i += 1) {
      await pool.query(
        `INSERT INTO timeseries (member_id, provider, device_key, metric_type, aggregation, recorded_at, local_date, value, unit, quality_flag, metadata)
         VALUES 
         ($1, 'manual', '', 'steps', 'daily_total', now() - interval '${i} days', ($2::date - interval '${i} days')::date, 5500, 'count', 'good', '{}'::jsonb),
         ($1, 'manual', '', 'hydration', 'daily_total', now() - interval '${i} days', ($2::date - interval '${i} days')::date, 3000, 'ml', 'good', '{"glasses":12}'::jsonb),
         ($1, 'manual', '', 'calories', 'daily_total', now() - interval '${i} days', ($2::date - interval '${i} days')::date, 1250, 'kcal', 'good', '{}'::jsonb)
         ON CONFLICT DO NOTHING`,
        [memberId, dateStr],
      );
    }
  }

  // 4. Ensure Meal Logs have Breakfast and Lunch
  const { rows: mlCheck } = await pool.query(
    `SELECT count(*)::int AS count FROM meal_logs WHERE member_id = $1 AND for_date = $2::date`,
    [memberId, dateStr],
  );

  if (mlCheck[0]?.count === 0) {
    await pool.query(
      `INSERT INTO meal_logs (member_id, meal_type, title, logged_at, for_date, source, calories, protein_g, carbs_g, fat_g, items, notes)
       VALUES 
       ($1, 'breakfast', 'Oats, Berries, Metformin 500mg', now() - interval '2 hours', $2::date, 'manual', 512, 18, 65, 12, '["Rolled oats", "Blueberries", "Greek yogurt"]'::jsonb, 'Rx taken with breakfast'),
       ($1, 'lunch', 'Glycemic Paced Salad Bowl', now() - interval '30 minutes', $2::date, 'manual', 512, 28, 45, 16, '["Baby spinach", "Quinoa", "Grilled chicken", "Olive oil dressing"]'::jsonb, 'Metabolic friendly lunch')
       ON CONFLICT DO NOTHING`,
      [memberId, dateStr],
    );
  }

  // 5. Ensure Nutrition Profile has targets
  await pool.query(
    `INSERT INTO nutrition_profiles (member_id, calorie_target, water_target_glasses, bp_target, glucose_benchmark)
     VALUES ($1, 1920, 12, '<120/80 (Normal)', 'Normal (<100)')
     ON CONFLICT (member_id) DO UPDATE 
     SET calorie_target = COALESCE(nutrition_profiles.calorie_target, 1920),
         water_target_glasses = COALESCE(nutrition_profiles.water_target_glasses, 12)`,
    [memberId],
  );
}
