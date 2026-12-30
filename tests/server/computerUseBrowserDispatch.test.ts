import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const browserExec = vi.hoisted(() => vi.fn());
vi.mock('../../modules/browser/browserService.ts', () => ({ executeBrowserTool: browserExec }));

import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';

const dirs: string[] = [];
afterEach(() => {
  closeDatabase();
  browserExec.mockReset();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('Computer Use browser tool dispatch', () => {
  it('dispatches registered browser_web_search through the local browser service', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-browser-dispatch-'));
    dirs.push(dir);
    const db = initDatabase(path.join(dir, 'test.sqlite'));
    const agent = new SqliteAgentRepository(db).create({ id: 'browser-agent', name: 'Browser Agent', permissions: { 'computer.observe': true } });
    computerUseService.updateSettings({ mode: 'full_autonomous', agentAuthScope: 'all_agents' });
    browserExec.mockResolvedValue({ ok: true, status: 'verified', toolName: 'browser_web_search', source: 'local_fs', text: 'source results', verified: true, durationMs: 1 });

    const result = await computerUseService.executeTool({ agent, toolName: 'browser_web_search', args: { query: 'ChatGPT Dots' }, taskId: 'test-task' });
    expect(result.ok).toBe(true);
    expect(result.text).toBe('source results');
    expect(browserExec).toHaveBeenCalledWith('browser_web_search', { query: 'ChatGPT Dots' });
  });
});
