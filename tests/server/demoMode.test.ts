import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase } from '../../shared/database/db/connection.ts';
import { seedDemo } from '../../scripts/seed-demo.ts';

const tempDirs: string[] = [];

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Isolated Demo Mode & Seed', () => {
  it('hard-guard refuses to seed into production data/nexus.db', async () => {
    const prodDb = path.resolve(process.cwd(), 'data', 'nexus.db');
    await expect(seedDemo({ dbPath: prodDb, skipArtifacts: true })).rejects.toThrow(/HARD GUARD/i);
  });

  it('seeds all expected entities into an isolated temp demo dir with zero secrets', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-demo-test-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'nexus-demo.db');

    const res = await seedDemo({ dataDir: dir, dbPath, skipArtifacts: true });
    expect(res.counts.bots).toBe(5);
    expect(res.counts.messages).toBe(4);
    expect(res.counts.workflows).toBe(2);
    expect(res.counts.missions).toBe(1);
    expect(res.counts.schedules).toBe(2);
    expect(res.counts.studyGuides).toBe(1);

    const db = getDatabase();
    const bots = db.prepare(`SELECT COUNT(*) AS n FROM agents WHERE id LIKE 'demo-bot-%'`).get() as { n: number };
    const msgs = db.prepare(`SELECT COUNT(*) AS n FROM chat_messages WHERE id LIKE 'demo-msg-%'`).get() as { n: number };
    const wfs = db.prepare(`SELECT COUNT(*) AS n FROM workflows WHERE id LIKE 'demo-wf-%'`).get() as { n: number };
    const msn = db.prepare(`SELECT final_report, status FROM persistent_missions WHERE id = 'demo-msn-q4-audit'`).get() as { final_report: string; status: string };
    const sch = db.prepare(`SELECT COUNT(*) AS n FROM schedules WHERE id LIKE 'demo-sch-%'`).get() as { n: number };
    const sg = db.prepare(`SELECT COUNT(*) AS n FROM learning_study_guides WHERE id = 'demo-sg-ai-workflows'`).get() as { n: number };

    expect(bots.n).toBe(5);
    expect(msgs.n).toBe(4);
    expect(wfs.n).toBe(2);
    expect(msn.status).toBe('completed');
    expect(msn.final_report).toContain('Streszczenie wykonawcze');
    expect(sch.n).toBe(2);
    expect(sg.n).toBe(1);

    const src = readFileSync(path.resolve(process.cwd(), 'scripts', 'demoData.ts'), 'utf8');
    expect(src).not.toMatch(/(sk-[a-zA-Z0-9_-]{20,}|AIza[0-9A-Za-z_-]{20,}|ghp_[a-zA-Z0-9]{20,}|Bearer\s+[a-zA-Z0-9._-]{20,})/);
  });
});
