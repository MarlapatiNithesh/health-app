/** Idempotently creates the clinical `patients` row that shares its id with the member. */
export const ensurePatientRow = (db, memberId) => db.query(
  `INSERT INTO patients (id, preferred_language, units_system, privacy_level)
   VALUES ($1, 'en-IN', 'metric', 'standard')
   ON CONFLICT (id) DO NOTHING`,
  [memberId],
);
