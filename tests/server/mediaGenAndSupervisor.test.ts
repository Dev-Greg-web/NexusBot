import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { suggestBrollCues } from '../../modules/media/generation/brollSuggestions.ts';
import { buildSafeBranchName, runDevSupervisorJob } from '../../modules/dev-supervisor/devSupervisorService.ts';
import { createAppServer } from '../../apps/backend/index.ts';

describe('Media Gen & Dev Supervisor (Sprint 7)', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-s7-test-'));
    dbPath = path.join(tmpDir, 'test.sqlite');
    initDatabase(dbPath);
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns 409 on POST /api/media/generate/video without confirmedCost: true', async () => {
    const server = createAppServer(dbPath);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const authRes = await fetch(`${baseUrl}/api/auth/session`, { method: 'POST' });
      const authData = (await authRes.json()) as { csrfToken?: string };
      const cookie = authRes.headers.get('set-cookie')?.split(';')[0] ?? '';

      const res = await fetch(`${baseUrl}/api/media/generate/video`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie,
          ...(authData.csrfToken ? { 'X-Nexus-Csrf': authData.csrfToken } : {}),
        },
        body: JSON.stringify({ prompt: 'Drone shot over Warsaw' }),
      });
      expect(res.status).toBe(409);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('suggests B-roll cues without modifying rolka_plan.json', () => {
    const planPath = path.join(tmpDir, 'rolka_plan.json');
    const original = JSON.stringify({ title: 'Test Reel', clips: [] });
    fs.writeFileSync(planPath, original, 'utf8');

    const cues = suggestBrollCues([
      { startSec: 0, endSec: 4, text: 'AI agents automate daily work.' },
      { startSec: 4, endSec: 5, text: 'Short.' },
    ]);
    expect(cues.length).toBe(1);
    expect(cues[0].status).toBe('suggested');
    expect(fs.readFileSync(planPath, 'utf8')).toBe(original);
  });

  it('blocks main/master branches and unapproved repo paths in devSupervisorService', async () => {
    expect(() => buildSafeBranchName('main')).toThrow();
    expect(() => buildSafeBranchName('master')).toThrow();
    expect(buildSafeBranchName('Add Metrics')).toBe('nexus/feat-add-metrics');

    await expect(
      runDevSupervisorJob(
        { repoDir: os.tmpdir(), taskPrompt: 'test', branchSlug: 'ok-branch' },
        { approvedDirs: [path.join(tmpDir, 'only-this-dir')] },
      ),
    ).rejects.toThrow();
  });
});
