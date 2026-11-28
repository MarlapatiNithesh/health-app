import pg from 'pg';

const { Pool } = pg;

export function createDatabasePool(databaseUrl) {
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required for PostgreSQL connection pool');
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    max: Number(process.env.PG_POOL_MAX || 40),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30_000),
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 5_000),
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
