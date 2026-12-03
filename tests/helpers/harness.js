import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';
import { createApp } from '../../src/app.js';
import { EmailService } from '../../src/integrations/email/email.service.js';
import { ClinicalRecordRepository } from '../../src/modules/clinical/clinical.repository.js';
import { loadOAuth2Client } from '../../src/integrations/oauth2/oauth2.client.js';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'db', 'migrations');
const ADMIN_URL = process.env.TEST_ADMIN_URL ?? (process.env.DATABASE_URL || 'postgres://wellness_app:wellness_app@127.0.0.1:5433/wellness_db');
export const WEBHOOK_SECRET = 'whsec-test-secret-value';
const JWT = 'test-secret-key-at-least-32-characters-long';

// Some environments cannot load pgcrypto/pgvector. Retry a failing migration
// without them so the rest of the schema is still exercised.
const sanitize = (sql) => sql
  .replace(/^\s*CREATE EXTENSION[^;]*;/gim, '')
  .replace(/vector\(\d+\)/g, 'float8[]')
  .replace(/CREATE INDEX[^;]*USING (ivfflat|hnsw)[^;]*;/gims, '');

async function applyMigrations(pool) {
  const files = (await readdir(MIGRATIONS)).filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  for (const file of files) {
    const sql = await readFile(join(MIGRATIONS, file), 'utf8');
    try {
      await pool.query(sql);
    } catch {
      await pool.query(sanitize(sql));
    }
  }
}

/** Absolute instant for "<today + dayOffset> at HH:MM" in a time zone. */
export async function zonedInstant(pool, timeZone, dayOffset, hhmm) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  const { rows } = await pool.query(
    'SELECT ((($1::date + $2::int) + $3::time) AT TIME ZONE $4) AS t', [today, dayOffset, hhmm, timeZone]);
  return rows[0].t;
}

const APP_ROLE = 'fitsure_app_test';

async function connectAsAppRole(owner, dbName) {
  try {
    await owner.query(`CREATE ROLE ${APP_ROLE} LOGIN PASSWORD 'app' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
  } catch (err) {
    if (err.code !== '42710' && err.code !== '23505') throw err; // already created by a parallel suite
  }
  await owner.query(`GRANT CONNECT ON DATABASE ${dbName} TO ${APP_ROLE}`);
  await owner.query(`GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`);
  await owner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APP_ROLE}`);
  await owner.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE}`);
  const url = new URL(ADMIN_URL);
  url.username = APP_ROLE; url.password = 'app'; url.pathname = `/${dbName}`;
  return new pg.Pool({ connectionString: url.toString(), max: 12 });
}

export async function createTestEnv({
  timeZone = 'Asia/Kolkata', clock = '09:12', startWorkers = false, leastPrivilege = process.env.TEST_LEAST_PRIVILEGE === '1', appOptions = {},
} = {}) {
  const reuse = process.env.BENCH_DB; // benchmark only: reuse a database kept by BENCH_KEEP=1
  const dbName = reuse ?? `t_${process.pid}_${Date.now()}_${Math.floor(Math.random() * 1e4)}`;
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  if (!reuse) await admin.query(`CREATE DATABASE ${dbName}`);
  const adminUrlObj = new URL(ADMIN_URL);
  adminUrlObj.pathname = `/${dbName}`;
  const dbUrl = adminUrlObj.toString();
  const owner = new pg.Pool({ connectionString: dbUrl, max: leastPrivilege ? 2 : 12 });
  if (!reuse) await applyMigrations(owner);
  // TEST_LEAST_PRIVILEGE=1 runs the whole app as a plain role (no superuser, no BYPASSRLS),
  // the way production should, to prove nothing depends on elevated database rights.
  const pool = leastPrivilege ? await connectAsAppRole(owner, dbName) : owner;

  const state = { now: await zonedInstant(pool, timeZone, 0, clock) };
  const sent = [];
  const mail = { fail: false };
  const brevo = {
    sendEmail: async (to, template, params) => {
      if (mail.fail) throw new Error('mail provider down');
      sent.push({ to, template: template.name, params });
      return { delivered: true };
    },
  };
  const emailService = new EmailService({ brevo, appUrl: 'https://app.fitsure.test' });

  const { app } = createApp({
    jwtSecret: JWT,
    pool,
    emailService,
    appUrl: 'https://app.fitsure.test',
    startNotificationScheduler: false,
    startDoseEscalation: startWorkers,
    trustProxy: true,
    webhookSecret: WEBHOOK_SECRET,
    now: () => state.now,
    ...appOptions,
    googleClientId: 'google-client',
    oauth2Client: loadOAuth2Client({
      GOOGLE_CLIENT_ID: 'google-client', GOOGLE_CLIENT_SECRET: 'google-secret',
      GOOGLE_REDIRECT_URI: 'https://app.fitsure.test/app/auth-callback.html',
      FACEBOOK_APP_ID: 'fb-app', FACEBOOK_APP_SECRET: 'fb-secret',
      FACEBOOK_REDIRECT_URI: 'https://app.fitsure.test/app/auth-callback.html',
    }),
  });
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  let clientCounter = 0;
  const api = async (method, path, token, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': `10.${(clientCounter >> 16) & 255}.${(clientCounter >> 8) & 255}.${clientCounter++ & 255}`,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
    return { status: res.status, body: json, headers: res.headers };
  };

  const clinical = new ClinicalRecordRepository(pool);
  let counter = 0;
  const createUser = async ({ name = 'Anna Mercer', consent = true, tz = timeZone } = {}) => {
    const email = `u${Date.now()}${counter++}@fitsure.test`;
    const res = await api('POST', '/auth/signup', null, {
      email, password: 'supersecret1', fullName: name, acceptTerms: true,
    });
    const id = res.body.member?.id;
    await pool.query('UPDATE members SET timezone = $2 WHERE id = $1', [id, tz]);
    // signup already grants consent (terms accepted); a test can opt out of it
    if (!consent) await clinical.setConsent(id, 'global', false);
    return { id, email, token: res.body.accessToken, refreshToken: res.body.refreshToken, signup: res };
  };

  const instant = (dayOffset, hhmm) => zonedInstant(pool, timeZone, dayOffset, hhmm);

  const close = async () => {
    await new Promise((resolve) => server.close(resolve));
    await app.locals?.drainBackground?.();
    await pool.end();
    if (owner !== pool) await owner.end();
    if (reuse || process.env.BENCH_KEEP === '1') console.log(`KEPT_DB ${dbName}`);
    else await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  };

  return {
    app, api, pool, close, createUser, instant, sent, mail, timeZone, clinical,
    setNow: (date) => { state.now = date; },
    get now() { return state.now; },
    jwtSecret: JWT,
    base,
  };
}
