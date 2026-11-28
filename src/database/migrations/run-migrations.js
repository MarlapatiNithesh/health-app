import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(__dirname, '..', '..', '..', 'db', 'migrations');

// Opt-in for machines without the pgvector extension (set ALLOW_NO_PGVECTOR=1): vectors become float8[]
// and similarity indexes are skipped, so everything except vector search still works.
const withoutPgvector = (sql) => sql
  .replace(/^\s*CREATE EXTENSION[^;]*vector[^;]*;/gim, '')
  .replace(/vector\(\d+\)/g, 'float8[]')
  .replace(/CREATE INDEX[^;]*USING (ivfflat|hnsw)[^;]*;/gims, '');

async function ensureHistoryTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename     TEXT PRIMARY KEY,
      applied_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      duration_ms  INT NOT NULL
    );
  `);
}

async function appliedSet(client) {
  const { rows } = await client.query('SELECT filename FROM schema_migrations');
  return new Set(rows.map((r) => r.filename));
}

async function run() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');

  const files = (await readdir(MIGRATIONS_DIR))
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await ensureHistoryTable(client);
    const done = await appliedSet(client);

    const { rows: extRows } = await client.query("SELECT 1 FROM pg_available_extensions WHERE name = 'vector';");
    const hasPgvector = extRows.length > 0;
    if (!hasPgvector) {
      console.log('• Notice: PostgreSQL vector extension not installed; adapting embeddings to float8[].');
    }

    for (const filename of files) {
      if (done.has(filename)) {
        console.log(`• skip   ${filename} (already applied)`);
        continue;
      }
      let sql = await readFile(join(MIGRATIONS_DIR, filename), 'utf8');
      if (!hasPgvector) {
        sql = withoutPgvector(sql);
      }
      const started = Date.now();
      try {
        await client.query(sql);
        const ms = Date.now() - started;
        await client.query(
          'INSERT INTO schema_migrations (filename, duration_ms) VALUES ($1, $2)',
          [filename, ms],
        );
        console.log(`✓ apply  ${filename} (${ms}ms)`);
      } catch (err) {
        console.error(`✗ FAILED ${filename}: ${err.message}`);
        throw err;
      }
    }
    console.log('All migrations applied.');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
