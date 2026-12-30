import pg, { type Pool, type PoolConfig, type QueryResult, type QueryResultRow } from 'pg';

const TRANSIENT_PG_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EPIPE',
  '57P01',
  '57P02',
  '57P03',
  '08000',
  '08001',
  '08003',
  '08006',
]);

export interface PgPoolLike {
  query<R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<QueryResult<R>>;
  end(): Promise<void>;
}

let activePool: PgPoolLike | null = null;
let activeUrl: string | null = null;

function isTransientError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code ?? '');
  if (TRANSIENT_PG_CODES.has(code)) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('connection terminated') ||
    msg.includes('socket hang up') ||
    msg.includes('timeout') ||
    msg.includes('cold start') ||
    msg.includes('starting up')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildPgPoolConfig(env: NodeJS.ProcessEnv = process.env): PoolConfig {
  const connectionString = env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to initialize Neon PostgreSQL pool.');
  }
  const disableSsl = /[?&]sslmode=disable\b/i.test(connectionString);
  const rejectUnauthorized = env.NEXUS_PG_SSL_REJECT_UNAUTHORIZED !== '0';
  const rawMax = Number(env.NEXUS_PG_POOL_MAX ?? 5);
  const max = Number.isFinite(rawMax) && rawMax >= 1 ? Math.min(20, Math.floor(rawMax)) : 5;

  return {
    connectionString,
    ssl: disableSsl ? false : { rejectUnauthorized },
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  };
}

export function getPostgresPool(): PgPoolLike {
  if (activePool) return activePool;
  const config = buildPgPoolConfig();
  const pool: Pool = new pg.Pool(config);
  pool.on('error', (err) => {
    console.error('[nexus-pg] Idle client error:', err.message);
  });
  activePool = pool;
  activeUrl = config.connectionString ?? null;
  return activePool;
}

export async function queryWithRetry<R extends QueryResultRow = QueryResultRow>(
  text: string,
  values?: unknown[],
  maxRetries = 3,
): Promise<QueryResult<R>> {
  const pool = getPostgresPool();
  const delays = [300, 800, 1500];
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await pool.query<R>(text, values);
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !isTransientError(err)) {
        throw err;
      }
      await sleep(delays[attempt] ?? 1500);
    }
  }
  throw lastError;
}

export async function pingPostgres(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const started = Date.now();
  try {
    await queryWithRetry('SELECT 1 AS ok', [], 1);
    return { ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function closePostgresPool(): Promise<void> {
  if (!activePool) return;
  const pool = activePool;
  activePool = null;
  activeUrl = null;
  try {
    await pool.end();
  } catch {
    // Ignore close errors during graceful shutdown
  }
}

export function getActivePostgresUrl(): string | null {
  return activeUrl;
}

export function _setPoolForTest(pool: PgPoolLike | null): void {
  activePool = pool;
  activeUrl = pool ? 'mock://postgres' : null;
}
