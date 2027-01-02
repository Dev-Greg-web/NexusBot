import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, getJournalMode, initDatabase, withTransaction } from '../../shared/database/db/connection.ts';
import { getSchemaVersion, listAppliedMigrations, runMigrations } from '../../shared/database/db/migrations.ts';
import { ComputerUseRepository } from '../../modules/computer-use/computerUseRepo.ts';

const tempDirs: string[] = [];

function makeTempDb(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-db-test-'));
  tempDirs.push(dir);
  return join(dir, 'nexus.db');
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('SQLite Database Foundation', () => {
  it('initializes in WAL mode and applies migrations up to v27', () => {
    const db = initDatabase(makeTempDb());
    expect(getJournalMode(db)).toBe('wal');
    expect(getSchemaVersion(db)).toBe(27);
    const applied = listAppliedMigrations(db);
    expect(applied.length).toBe(27);
    expect(applied[0].name).toBe('0001_durable_core');
    expect(applied[3].name).toBe('0004_proactive_engine');
    expect(applied[7].name).toBe('0008_orchestration_system');
  });

  it('is idempotent when re-running migrations or re-initializing', () => {
    const dbPath = makeTempDb();
    const db1 = initDatabase(dbPath);
    expect(runMigrations(db1)).toBe(27);
    expect(listAppliedMigrations(db1).length).toBe(27);
    closeDatabase();
    const db2 = initDatabase(dbPath);
    expect(getSchemaVersion(db2)).toBe(27);
    expect(listAppliedMigrations(db2).length).toBe(27);
  });

  it('persists Cooperative desktop mode and the configurable idle threshold', () => {
    const repo = new ComputerUseRepository(initDatabase(makeTempDb()));
    expect(repo.getSettings()).toMatchObject({ desktopControlMode: 'cooperative', desktopIdleThresholdMs: 2000 });
    expect(repo.updateSettings({ desktopControlMode: 'user_control', desktopIdleThresholdMs: 3500 })).toMatchObject({
      desktopControlMode: 'user_control', desktopIdleThresholdMs: 3500,
    });
    expect(repo.getSettings().desktopControlMode).toBe('user_control');
  });

  it('commits successful transactions and rolls back failed ones', () => {
    const db = initDatabase(makeTempDb());
    withTransaction(db, () => {
      db.prepare(`INSERT INTO agents (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(
        'a1', 'Agent One', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z',
      );
    });
    expect(() =>
      withTransaction(db, () => {
        db.prepare(`INSERT INTO agents (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(
          'a2', 'Agent Two', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z',
        );
        throw new Error('force rollback');
      }),
    ).toThrow('force rollback');

    const rows = db.prepare('SELECT id FROM agents WHERE is_system = 0').all() as { id: string }[];
    expect(rows.map((r) => r.id)).toEqual(['a1']);
  });

  it('preserves data across close and reopen', () => {
    const dbPath = makeTempDb();
    const db1 = initDatabase(dbPath);
    db1.prepare(`INSERT INTO agents (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(
      'persist-1', 'Persistent Bot', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z',
    );
    closeDatabase();

    const db2 = initDatabase(dbPath);
    const row = db2.prepare('SELECT name FROM agents WHERE id = ?').get('persist-1') as { name: string } | undefined;
    expect(row?.name).toBe('Persistent Bot');
  });
});
