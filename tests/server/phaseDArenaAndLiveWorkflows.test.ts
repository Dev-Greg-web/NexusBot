import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { runModelArenaComparison, type ArenaRouteFn } from '../../modules/arena/modelArenaService.ts';
import {
  executeLiveWorkflowIntent,
  parseLiveWorkflowIntent,
} from '../../modules/nexus-live/liveWorkflowPilot.ts';
import { WorkflowGraphManager } from '../../modules/workflows/workflowGraphManager.ts';

const tempDirs: string[] = [];

function makeDb() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-phased-test-'));
  tempDirs.push(dir);
  return initDatabase(join(dir, 'nexus.db'));
}

afterEach(() => {
  killSwitch.release();
  closeDatabase();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase D — Model Arena & Live Workflow Pilot', () => {
  it('runs 2 models in parallel, calculates ttftMs and fastestTtftIndex, enforces max 3, and respects killSwitch', async () => {
    const mockRoute: ArenaRouteFn = async (req, onEvent) => {
      const delay = req.primary?.modelId === 'fast-model' ? 10 : 60;
      await new Promise((r) => setTimeout(r, delay));
      onEvent({ type: 'delta', text: `Reply from ${req.primary?.modelId}` });
      onEvent({ type: 'done', provider: req.primary!.provider, modelId: req.primary!.modelId });
    };

    const res = await runModelArenaComparison({
      prompt: 'Porównaj dwa modele',
      models: [
        { provider: 'gemini', modelId: 'slow-model', label: 'Slow' },
        { provider: 'openrouter', modelId: 'fast-model', label: 'Fast' },
      ],
      routeFn: mockRoute,
    });
    expect(res.ok).toBe(true);
    expect(res.results).toHaveLength(2);
    expect(res.results[0].ttftMs).not.toBeNull();
    expect(res.results[1].ttftMs).not.toBeNull();
    expect(res.fastestTtftIndex).toBe(1);

    const tooMany = await runModelArenaComparison({
      prompt: 'Za dużo modeli',
      models: [
        { provider: 'gemini', modelId: 'm1', label: 'M1' },
        { provider: 'gemini', modelId: 'm2', label: 'M2' },
        { provider: 'gemini', modelId: 'm3', label: 'M3' },
        { provider: 'gemini', modelId: 'm4', label: 'M4' },
      ],
      routeFn: mockRoute,
    });
    expect(tooMany.ok).toBe(false);
    expect(tooMany.error).toContain('3');

    killSwitch.activate('Emergency test');
    const blocked = await runModelArenaComparison({
      prompt: 'Blocked prompt',
      models: [{ provider: 'gemini', modelId: 'fast-model', label: 'Fast' }],
      routeFn: mockRoute,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.blockedByKillSwitch).toBe(true);
  });

  it('parses deterministic Polish voice workflow intents and ignores unrelated sentences', () => {
    expect(parseLiveWorkflowIntent('Jakie mam workflowy?')).toEqual({ kind: 'list' });
    expect(parseLiveWorkflowIntent('Odpal workflow Poranny Briefing.')).toEqual({
      kind: 'run',
      workflowQuery: 'Poranny Briefing',
    });
    expect(parseLiveWorkflowIntent('Uruchom przepływ Research na temat sztucznej inteligencji.')).toEqual({
      kind: 'run',
      workflowQuery: 'Research',
      topic: 'sztucznej inteligencji',
    });
    expect(parseLiveWorkflowIntent('Jaka jest pogoda?')).toBeNull();
  });

  it('executes saved workflow from SQLite (with or without Polish diacritics) and blocks when killSwitch is active', async () => {
    const db = makeDb();
    const mgr = new WorkflowGraphManager(db);
    const wf = mgr.createWorkflow('Poranny Przegląd Dnia');
    mgr.addNode(wf.id, 'trigger', {}, { x: 0, y: 0 }, { id: 't1', title: 'Start' });
    mgr.addNode(wf.id, 'output', { text: 'Gotowe {{topic}}' }, { x: 200, y: 0 }, { id: 'o1', title: 'Out' });
    mgr.connectNodes(wf.id, { id: 'e1', fromNodeId: 't1', fromPortId: 'out', toNodeId: 'o1', toPortId: 'in' });

    const listRes = await executeLiveWorkflowIntent(db, { kind: 'list' });
    expect(listRes.ok).toBe(true);
    expect(listRes.spokenReply).toContain('Poranny Przegląd Dnia');

    const runRes = await executeLiveWorkflowIntent(db, {
      kind: 'run',
      workflowQuery: 'poranny przeglad dnia',
      topic: 'AI 2026',
    });
    expect(runRes.action).toBe('run');
    expect(runRes.workflowId).toBe(wf.id);
    expect(runRes.spokenReply).toContain('Poranny Przegląd Dnia');
    expect(runRes.spokenReply).toContain('2 kroków');

    killSwitch.activate('Test stop');
    const blockedRes = await executeLiveWorkflowIntent(db, {
      kind: 'run',
      workflowQuery: 'poranny przeglad dnia',
    });
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.action).toBe('blocked');
    expect(blockedRes.spokenReply).toContain('Emergency Stop');
  });
});
