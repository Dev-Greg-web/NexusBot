import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { withTransaction } from '../../shared/database/db/connection.ts';

describe('nested withTransaction SAVEPOINT support', () => {
  it('commits nested transactions and rolls back only the inner savepoint on error', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, val TEXT);');

    withTransaction(db, () => {
      db.prepare('INSERT INTO t (val) VALUES (?)').run('outer-1');
      withTransaction(db, () => {
        db.prepare('INSERT INTO t (val) VALUES (?)').run('inner-ok');
      });
      try {
        withTransaction(db, () => {
          db.prepare('INSERT INTO t (val) VALUES (?)').run('inner-rollback');
          throw new Error('boom');
        });
      } catch {
        // expected
      }
      db.prepare('INSERT INTO t (val) VALUES (?)').run('outer-2');
    });

    const rows = db.prepare('SELECT val FROM t ORDER BY id').all() as Array<{ val: string }>;
    expect(rows.map((r) => r.val)).toEqual(['outer-1', 'inner-ok', 'outer-2']);
    db.close();
  });
});
