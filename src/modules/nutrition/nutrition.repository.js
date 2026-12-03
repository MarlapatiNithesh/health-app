const MEAL_SELECT = `
  id, meal_type AS "mealType", title, logged_at AS "loggedAt", for_date::text AS "forDate", source,
  calories::float8 AS calories, protein_g::float8 AS "proteinG", carbs_g::float8 AS "carbsG",
  fat_g::float8 AS "fatG", fiber_g::float8 AS "fiberG", sugar_g::float8 AS "sugarG",
  sodium_mg::float8 AS "sodiumMg", glycemic_index AS "glycemicIndex", items, notes, photo_url AS "photoUrl"
`;

const PROFILE_SELECT = `
  bp_target AS "bpTarget", glucose_benchmark AS "glucoseBenchmark",
  dietary_frameworks AS "dietaryFrameworks", allergies, calorie_target AS "calorieTarget",
  water_target_glasses AS "waterTargetGlasses", macro_targets AS "macroTargets",
  active_diet_plan_key AS "activeDietPlanKey", target_mode AS "targetMode",
  dietary_preference AS "dietaryPreference",
  onboarding_step AS "onboardingStep", baseline_saved_at AS "baselineSavedAt", completed_at AS "completedAt"
`;

const MEAL_COLUMNS = {
  mealType: 'meal_type', title: 'title', calories: 'calories', proteinG: 'protein_g', carbsG: 'carbs_g', fatG: 'fat_g',
  fiberG: 'fiber_g', sugarG: 'sugar_g', sodiumMg: 'sodium_mg', glycemicIndex: 'glycemic_index', notes: 'notes', photoUrl: 'photo_url',
};

const PROFILE_COLUMNS = {
  bpTarget: 'bp_target', glucoseBenchmark: 'glucose_benchmark', dietaryFrameworks: 'dietary_frameworks',
  allergies: 'allergies', calorieTarget: 'calorie_target', waterTargetGlasses: 'water_target_glasses',
  activeDietPlanKey: 'active_diet_plan_key', targetMode: 'target_mode', dietaryPreference: 'dietary_preference',
  onboardingStep: 'onboarding_step', baselineSavedAt: 'baseline_saved_at', completedAt: 'completed_at',
};

export class NutritionRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async createMeal(memberId, meal, client = this.pool) {
    const { rows } = await client.query(
      `INSERT INTO meal_logs (member_id, meal_type, title, logged_at, for_date, source, calories, protein_g, carbs_g,
                              fat_g, fiber_g, sugar_g, sodium_mg, glycemic_index, items, notes, photo_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17)
       RETURNING ${MEAL_SELECT}`,
      [memberId, meal.mealType, meal.title, meal.loggedAt, meal.forDate, meal.source ?? 'manual', meal.calories, meal.proteinG ?? 0,
        meal.carbsG ?? 0, meal.fatG ?? 0, meal.fiberG ?? 0, meal.sugarG ?? 0, meal.sodiumMg ?? 0, meal.glycemicIndex ?? null,
        JSON.stringify(meal.items ?? []), meal.notes ?? null, meal.photoUrl ?? null],
    );
    return rows[0];
  }

  async listMealsForDate(memberId, date, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${MEAL_SELECT} FROM meal_logs WHERE member_id = $1 AND for_date = $2 ORDER BY logged_at, id`,
      [memberId, date],
    );
    return rows;
  }

  async getMeal(memberId, id, client = this.pool) {
    const { rows } = await client.query(`SELECT ${MEAL_SELECT} FROM meal_logs WHERE member_id = $1 AND id = $2`, [memberId, id]);
    return rows[0] ?? null;
  }

  async updateMeal(memberId, id, patch, client = this.pool) {
    const sets = []; const values = [memberId, id];
    for (const [key, column] of Object.entries(MEAL_COLUMNS)) {
      if (patch[key] === undefined) continue;
      values.push(patch[key]); sets.push(`${column} = $${values.length}`);
    }
    if (patch.items !== undefined) { values.push(JSON.stringify(patch.items)); sets.push(`items = $${values.length}::jsonb`); }
    if (sets.length === 0) return this.getMeal(memberId, id, client);
    const { rows } = await client.query(
      `UPDATE meal_logs SET ${sets.join(', ')} WHERE member_id = $1 AND id = $2 RETURNING ${MEAL_SELECT}`, values,
    );
    return rows[0] ?? null;
  }

  async removeMeal(memberId, id, client = this.pool) {
    const { rowCount } = await client.query('DELETE FROM meal_logs WHERE member_id = $1 AND id = $2', [memberId, id]);
    return rowCount > 0;
  }

  /** One row per day that has meals, for the weekly chart. */
  async getDailyCalories(memberId, fromDate, toDate, client = this.pool) {
    const { rows } = await client.query(
      `SELECT for_date::text AS date, sum(calories)::float8 AS calories
         FROM meal_logs WHERE member_id = $1 AND for_date BETWEEN $2 AND $3 GROUP BY for_date`,
      [memberId, fromDate, toDate],
    );
    return new Map(rows.map((row) => [row.date, row.calories]));
  }

  async getProfile(memberId, client = this.pool) {
    const { rows } = await client.query(`SELECT ${PROFILE_SELECT} FROM nutrition_profiles WHERE member_id = $1`, [memberId]);
    return rows[0] ?? null;
  }

  /** Creates the row on first save; afterwards only the fields present in `patch` change. */
  async upsertProfile(memberId, patch, client = this.pool) {
    const columns = ['member_id']; const values = [memberId]; const casts = ['$1']; const updates = [];
    for (const [key, column] of Object.entries(PROFILE_COLUMNS)) {
      if (patch[key] === undefined) continue;
      values.push(patch[key]); columns.push(column); casts.push(`$${values.length}`);
      updates.push(`${column} = EXCLUDED.${column}`);
    }
    if (patch.macroTargets !== undefined) {
      values.push(patch.macroTargets == null ? null : JSON.stringify(patch.macroTargets));
      columns.push('macro_targets'); casts.push(`$${values.length}::jsonb`);
      updates.push('macro_targets = EXCLUDED.macro_targets');
    }
    const { rows } = await client.query(
      `INSERT INTO nutrition_profiles (${columns.join(', ')}) VALUES (${casts.join(', ')})
       ON CONFLICT (member_id) DO UPDATE SET ${updates.length ? `${updates.join(', ')}, ` : ''}updated_at = now()
       RETURNING ${PROFILE_SELECT}`,
      values,
    );
    return rows[0] ?? null;
  }

  async getWaterTargetGlasses(memberId) {
    const { rows } = await this.pool.query('SELECT water_target_glasses AS g FROM nutrition_profiles WHERE member_id = $1', [memberId]);
    return rows[0]?.g ?? null;
  }

  async listMealsInRange(memberId, fromDate, toDate, client = this.pool) {
    const { rows } = await client.query(
      `SELECT ${MEAL_SELECT} FROM meal_logs
        WHERE member_id = $1 AND for_date >= $2::date AND for_date <= $3::date
        ORDER BY for_date DESC, logged_at DESC, id`,
      [memberId, fromDate, toDate],
    );
    return rows;
  }

  async getMemberDietInputs(memberId, client = this.pool) {
    const [{ rows: memberRows }, { rows: recordRows }] = await Promise.all([
      client.query(
        `SELECT m.dob::text AS dob, m.gender, m.height_cm::float8 AS "heightCm", m.weight_kg::float8 AS "weightKg",
                m.identity->>'goal' AS goal, m.identity->>'activityLevel' AS "activityLevel",
                m.health_baseline AS "healthBaseline", m.timezone,
                a.meal_windows AS "mealWindows"
           FROM members m
           LEFT JOIN alarm_settings a ON a.member_id = m.id
          WHERE m.id = $1`,
        [memberId],
      ),
      client.query(
        `SELECT record_type AS "recordType", name, dose, details->>'purpose' AS purpose
           FROM clinical_records
          WHERE patient_id = $1 AND status = 'active' AND deleted_at IS NULL
            AND record_type IN ('condition', 'medication', 'allergy')`,
        [memberId],
      ),
    ]);
    return {
      member: memberRows[0] ?? {},
      conditions: recordRows.filter((r) => r.recordType === 'condition'),
      medications: recordRows.filter((r) => r.recordType === 'medication'),
      allergies: recordRows.filter((r) => r.recordType === 'allergy'),
    };
  }
}
