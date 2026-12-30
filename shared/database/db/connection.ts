import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from './migrations.ts';
import { killSwitch } from '../../security/killSwitch.ts';
import { ensureSystemOrchestrator } from '../../../modules/orchestrator/systemOrchestrator.ts';

let activeDb: DatabaseSync | null = null;
let activePath: string | null = null;

export function resolveDatabasePath(customPath?: string): string {
  return customPath ?? process.env.NEXUS_DB_PATH ?? resolve(process.cwd(), 'data', 'nexus.db');
}

export function getJournalMode(db: DatabaseSync): string {
  const row = db.prepare('PRAGMA journal_mode;').get() as { journal_mode?: string } | undefined;
  return String(row?.journal_mode ?? 'unknown').toLowerCase();
}

function configurePragmas(db: DatabaseSync): void {
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
}

export function initDatabase(customPath?: string): DatabaseSync {
  const dbPath = resolveDatabasePath(customPath);
  if (activeDb && activePath === dbPath) {
    return activeDb;
  }
  if (activeDb) {
    closeDatabase();
  }
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  configurePragmas(db);
  runMigrations(db);
  ensureSystemOrchestrator(db);
  activeDb = db;
  activePath = dbPath;
  killSwitch.bindDatabase(() => getDatabase());
  killSwitch.syncFromDb();
  return db;
}

export function getDatabase(): DatabaseSync {
  if (!activeDb) {
    return initDatabase();
  }
  return activeDb;
}

export function closeDatabase(): void {
  if (!activeDb) return;
  try {
    activeDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // Ignore checkpoint error on read-only/in-memory or closing database
  }
  try {
    activeDb.close();
  } catch {
    // Already closed or closing during shutdown
  } finally {
    activeDb = null;
    activePath = null;
  }
}

const txDepthMap = new WeakMap<DatabaseSync, number>();

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const depth = txDepthMap.get(db) ?? 0;
  const spName = `nexus_sp_${depth}`;
  db.exec(depth === 0 ? 'BEGIN IMMEDIATE;' : `SAVEPOINT ${spName};`);
  txDepthMap.set(db, depth + 1);
  try {
    const result = fn();
    db.exec(depth === 0 ? 'COMMIT;' : `RELEASE SAVEPOINT ${spName};`);
    return result;
  } catch (err) {
    try {
      db.exec(depth === 0 ? 'ROLLBACK;' : `ROLLBACK TO SAVEPOINT ${spName}; RELEASE SAVEPOINT ${spName};`);
    } catch {
      // Ignore rollback error if transaction was already aborted
    }
    throw err;
  } finally {
    const rem = (txDepthMap.get(db) ?? 1) - 1;
    if (rem <= 0) txDepthMap.delete(db);
    else txDepthMap.set(db, rem);
  }
}
