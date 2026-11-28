import { DocumentRepository } from '../../src/modules/document/document.repository.js';

const OCT = '2026-10-28T02:30:00Z';
const JUL = '2026-07-14T02:30:00Z';

/**
 * Builds "Anna" exactly as the product designs show her: three medications with
 * schedules and supply, two conditions, a five-result lab report with a previous
 * report, history documents, logged and watch vitals, a care team and appointments.
 */
export async function seedAnna(env, { appointments = true, vitals = true } = {}) {
  const { api, pool, clinical } = env;
  const user = await env.createUser({ name: 'Anna Mercer' });
  const { token, id } = user;
  await pool.query("UPDATE members SET dob = '1964-01-01', blood_group = 'O+' WHERE id = $1", [id]);
  const post = (path, body) => api('POST', path, token, body);

  const weber = (await post('/v1/me/care/contacts', { name: 'Dr. K. Weber', role: 'doctor', specialty: 'Endocrinology', email: 'weber@clinic.test' })).body.contact;
  const daniel = (await post('/v1/me/care/contacts', { name: 'Daniel', role: 'caregiver', email: 'daniel@family.test' })).body.contact;
  const noEmail = (await post('/v1/me/care/contacts', { name: 'Nurse Joy', role: 'other' })).body.contact;

  const med = async (body) => (await post('/v1/me/care/medications', body)).body.medication;
  const metformin = await med({
    name: 'Metformin', dose: '500 mg', frequency: 'twice daily', startedAt: '2019-06-01T00:00:00Z',
    schedule: [{ time: '08:00', note: 'With breakfast' }, { time: '20:00', note: 'With dinner' }], supply: { remaining: 60 },
  });
  const amlodipine = await med({
    name: 'Amlodipine', dose: '5 mg', startedAt: '2021-03-01T00:00:00Z',
    schedule: [{ time: '09:00', note: 'For blood pressure' }], supply: { remaining: 30 },
  });
  const atorvastatin = await med({
    name: 'Atorvastatin', dose: '20 mg', startedAt: '2022-01-10T00:00:00Z',
    schedule: [{ time: '22:00', note: 'Before bed' }], supply: { remaining: 6 },
  });
  // the medications were "added to the app" 12 days ago, so 12 tracked days of doses exist
  await pool.query("UPDATE clinical_records SET created_at = created_at - interval '12 days' WHERE patient_id = $1 AND record_type = 'medication'", [id]);

  await post('/v1/patients/me/conditions', { name: 'Type 2 diabetes', onsetDate: '2019-06-01', details: { treatment: 'tablets', course: 'long_term' } });
  await post('/v1/patients/me/conditions', { name: 'Hypertension', onsetDate: '2021-03-01', details: { treatment: 'tablets', course: 'long_term' } });

  const reportDoc = (await pool.query(
    `INSERT INTO health_documents (patient_id, doc_type, original_filename, storage_key, mime_type, size_bytes, sha256, title, document_date)
     VALUES ($1,'lab_report','panel.pdf','s3://t/panel.pdf','application/pdf',1000,$2,'Blood panel','2026-10-28') RETURNING id`,
    [id, `sha-report-${id}`])).rows[0];
  const lab = (name, value, unit, low, high, details, startAt, documentId = null) => clinical.createClinicalRecord(id, {
    recordType: 'lab_result', name, valueNum: value, valueText: String(value), unit, refLow: low, refHigh: high,
    startAt: new Date(startAt), documentId, details,
  });
  const meta = (position, shortName, extra = {}) => ({ position, shortName, panel: 'Fasting panel', orderedBy: 'Dr. K. Weber', ...extra });
  await lab('HbA1c', 7.4, '%', null, 7, meta(1, 'HbA1c'), OCT, reportDoc.id);
  await lab('Fasting glucose', 126, 'mg/dL', 80, 130, meta(2, 'Fasting glucose'), OCT, reportDoc.id);
  await lab('LDL cholesterol', 118, 'mg/dL', null, 100, meta(3, 'LDL'), OCT, reportDoc.id);
  await lab('Kidney function (eGFR)', 82, null, 60, null, meta(4, 'eGFR', { keyMarker: true }), OCT, reportDoc.id);
  await lab('Creatinine', 0.9, 'mg/dL', 0.6, 1.1, meta(5, 'Creatinine'), OCT, reportDoc.id);
  await lab('HbA1c', 7.9, '%', null, 7, {}, JUL);
  await lab('Fasting glucose', 138, 'mg/dL', 80, 130, {}, JUL);
  await lab('LDL cholesterol', 124, 'mg/dL', null, 100, {}, JUL);
  await lab('Kidney function (eGFR)', 84, null, 60, null, {}, JUL);
  await lab('Creatinine', 0.9, 'mg/dL', 0.6, 1.1, {}, JUL);

  const doc = (type, title, date, docMeta, n) => pool.query(
    `INSERT INTO health_documents (patient_id, doc_type, original_filename, storage_key, mime_type, size_bytes, sha256, title, document_date, meta)
     VALUES ($1,$2,'f.pdf','s3://t/f.pdf','application/pdf',10,$3,$4,$5,$6::jsonb)`,
    [id, type, `sha-doc-${n}-${id}`, title, date, JSON.stringify(docMeta)]);
  await doc('doctor_note', 'Cardiology check-up', '2026-09-14', {}, 1);
  await doc('imaging', 'Eye screening', '2026-06-02', {}, 2);
  await doc('discharge_summary', 'Hospital discharge summary', '2026-03-11', { stayDays: 3 }, 3);

  if (vitals) await seedVitals(env, id);

  let appt = null;
  let unbooked = null;
  if (appointments) {
    appt = (await post('/v1/me/care/appointments', { contactId: weber.id, startsAt: (await env.instant(2, '10:30')).toISOString() })).body.appointment;
    const year = new Date(env.now).getUTCFullYear();
    unbooked = (await post('/v1/me/care/appointments', { title: 'Yearly eye screening', dueBy: `${year}-12-31` })).body.appointment;
  }

  return { ...user, weber, daniel, noEmail, metformin, amlodipine, atorvastatin, reportDoc, appt, unbooked, post, get: (p) => api('GET', p, token) };
}

/** Logged-by-you readings, watch readings and a week of sleep, relative to "today". */
export async function seedVitals(env, memberId) {
  const { pool } = env;
  const day = (offset) => new Intl.DateTimeFormat('en-CA', { timeZone: env.timeZone }).format(new Date(env.now.getTime() + offset * 86_400_000));
  const insert = (provider, metric, value, unit, recordedAt, localDate, aggregation = 'instant', metadata = {}) => pool.query(
    `INSERT INTO timeseries (member_id, provider, metric_type, aggregation, recorded_at, local_date, value, unit, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) ON CONFLICT DO NOTHING`,
    [memberId, provider, metric, aggregation, recordedAt, localDate, value, unit, JSON.stringify(metadata)]);

  const yBP = await env.instant(-1, '19:40');
  await insert('manual', 'blood_pressure_systolic', 132, 'mmHg', yBP, day(-1));
  await insert('manual', 'blood_pressure_diastolic', 84, 'mmHg', yBP, day(-1));
  await insert('manual', 'blood_glucose', 118, 'mg/dL', await env.instant(-1, '07:55'), day(-1), 'instant', { context: 'fasting' });

  const morning = await env.instant(0, '06:30');
  await insert('garmin', 'resting_heart_rate', 68, 'bpm', morning, day(0));
  await insert('garmin', 'spo2', 97, '%', morning, day(0));
  await insert('garmin', 'steps', 3120, 'count', await env.instant(0, '09:00'), day(0), 'daily_total');

  const nights = [7.2, 7.0, 5.8, 7.7, 7.1, 5.6];
  for (let i = 0; i < nights.length; i += 1) {
    const offset = -(nights.length - i);
    await insert('garmin', 'sleep', Math.round(nights[i] * 60), 'min', await env.instant(offset, '06:30'), day(offset), 'interval');
  }
  await insert('garmin', 'sleep', 400, 'min', morning, day(0), 'interval');

  await pool.query(
    `INSERT INTO wearable_links (member_id, provider, status, last_sync_at) VALUES ($1,'garmin','connected',$2)
     ON CONFLICT (member_id, provider) DO UPDATE SET last_sync_at = EXCLUDED.last_sync_at`,
    [memberId, await env.instant(0, '09:32')]);
}

export async function uploadDocument(env, memberId, fields) {
  return new DocumentRepository(env.pool).createDocument(memberId, {
    docType: 'doctor_note', originalFilename: 'n.pdf', storageKey: 'k', mimeType: 'application/pdf',
    sizeBytes: 10, sha256: `sha-${Math.random()}`, ...fields,
  });
}
