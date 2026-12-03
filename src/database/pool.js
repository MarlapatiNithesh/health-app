import pg from 'pg';

const { Pool } = pg;

export function createDatabasePool(databaseUrl) {
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required for PostgreSQL connection pool');
  }

  const isTest = process.env.NODE_ENV === 'test';
  const pool = new Pool({
    connectionString: databaseUrl,
    min: isTest ? 0 : Number(process.env.PG_POOL_MIN || 8),
    max: Number(process.env.PG_POOL_MAX || 40),
    idleTimeoutMillis: isTest ? Number(process.env.PG_IDLE_TIMEOUT_MS || 30_000) : Number(process.env.PG_IDLE_TIMEOUT_MS || 300_000),
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 15_000),
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });

  pool.on('error', (error) => {
    console.error('[postgres-pool] Idle client error:', error.message);
  });

  return pool;
}

export async function withTransaction(poolOrClient, work) {
  if (typeof poolOrClient.query === 'function' && !poolOrClient.connect) {
    return work(poolOrClient);
  }

  const client = await poolOrClient.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function pingDatabase(pool) {
  await pool.query('SELECT 1');
}

export async function warmDatabasePool(pool, connections = 6) {
  if (!pool) return;
  const count = Math.max(1, Math.min(Number(connections) || 6, 16));
  await Promise.allSettled(Array.from({ length: count }, () => pool.query('SELECT 1')));
}
