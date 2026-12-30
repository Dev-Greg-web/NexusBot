import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { parseComputerUseCommand } from '../../modules/computer-use/computerUseCommand.ts';
import { evaluateAccess } from '../../modules/computer-use/computerUsePermissions.ts';
import { executeGitSafeTool } from '../../modules/computer-use/gitSafeService.ts';
import { executeLocalFsTool } from '../../modules/computer-use/localFileService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { SqliteAgentMessageRepository } from '../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { buildExecutionTimeline } from '../../modules/tasks/executionTimeline.ts';
import {
  cancelGoal,
  createLongTermGoal,
  evaluateGoalProgress,
  getGoal,
  pauseGoal,
  resumeGoal,
} from '../../modules/proactive/goalEngine.ts';
import { ensureSystemOrchestrator } from '../../modules/orchestrator/systemOrchestrator.ts';

const tempDirs: string[] = [];
function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-p2-cu-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'nexus.db');
  const db = initDatabase(dbPath);
  killSwitch.release();
  return { db, dir, dbPath };
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('Phase 2 @computer-use, Autonomous Dev Tools, Goals & Timeline (M4/M5)', () => {
  it('parses explicit @computer-use commands accurately and ignores quotes and code blocks', () => {
    const ok = parseComputerUseCommand('@computer-use Open Notepad\nand write "Hello NEXUS".');
    expect(ok.invoked).toBe(true);
    expect(ok.error).toBeUndefined();
    expect(ok.task).toContain('Open Notepad');
    expect(ok.task).toContain('Hello NEXUS');

    const empty = parseComputerUseCommand('@computer-use   ');
    expect(empty.invoked).toBe(true);
    expect(empty.error).toBeDefined();

    expect(parseComputerUseCommand('He wrote "@computer-use Open Paint" in docs.').invoked).toBe(false);
    expect(parseComputerUseCommand('```\n@computer-use do something\n```').invoked).toBe(false);
    expect(parseComputerUseCommand('Use `@computer-use` to automate desktop tasks.').invoked).toBe(false);
  });

  it('enforces observe_only, ask_before_action, full_autonomous, computer_batch sub-steps, and Emergency Stop', () => {
    const { db } = setup();
    const orch = ensureSystemOrchestrator(db);
    const baseSettings = {
      mode: 'observe_only' as const,
      agentAuthScope: 'selected' as const,
      approvedDirs: [],
      allowAllUserDirs: false,
      terminalEnabled: false,
      desktopControlMode: 'cooperative' as const,
      desktopIdleThresholdMs: 2000,
      sensitiveApprovalRequired: true,
      emergencyHotkey: 'CommandOrControl+Shift+F12',
      emergencyStopped: false,
      updatedAt: new Date().toISOString(),
    };

    const batchTool = {
      name: 'computer_batch',
      source: 'desk_mcp' as const,
      title: 'Batch',
      description: 'Batch',
      inputSchema: {},
      requiredPermission: 'computer.windows' as const,
      mutating: true,
      sensitive: false,
    };
    const batchArgs = { steps: [{ tool: 'computer_type', args: { text: 'hello' } }] };

    // observe_only denies mutating batch
    expect(evaluateAccess({ agent: orch, tool: batchTool, args: batchArgs, settings: baseSettings, emergencyStopped: false, paused: false }).decision).toBe('deny');

    // ask_before_action requires approval
    expect(
      evaluateAccess({ agent: orch, tool: batchTool, args: batchArgs, settings: { ...baseSettings, mode: 'ask_before_action' }, emergencyStopped: false, paused: false }).decision,
    ).toBe('require_approval');

    // full_autonomous allows ordinary batch when agent has sub-step permission
    expect(
      evaluateAccess({ agent: orch, tool: batchTool, args: batchArgs, settings: { ...baseSettings, mode: 'full_autonomous' }, emergencyStopped: false, paused: false }).decision,
    ).toBe('allow');

    // Sub-step without keyboard permission is DENIED even when agent has computer.windows
    const noKeyboard = { ...orch, permissions: { ...orch.permissions, 'computer.keyboard': false } };
    expect(
      evaluateAccess({ agent: noKeyboard, tool: batchTool, args: batchArgs, settings: { ...baseSettings, mode: 'full_autonomous' }, emergencyStopped: false, paused: false }).decision,
    ).toBe('deny');

    // Emergency Stop overrides full_autonomous
    expect(
      evaluateAccess({ agent: orch, tool: batchTool, args: batchArgs, settings: { ...baseSettings, mode: 'full_autonomous' }, emergencyStopped: true, paused: false }).decision,
    ).toBe('deny');
  });

  it('provides safe fs_search, fs_patch_preview, and gitSafeService scoped to approved directories', async () => {
    const { dir } = setup();
    const file = path.join(dir, 'app.ts');
    writeFileSync(file, 'export const version = "1.0";\n', 'utf8');

    const searchRes = executeLocalFsTool('fs_search', { path: dir, query: 'version' }, [dir]);
    expect(searchRes.ok).toBe(true);
    expect(searchRes.text).toContain('app.ts:1:');

    const previewRes = executeLocalFsTool('fs_patch_preview', { path: file, search: '"1.0"', replacement: '"2.0"' }, [dir]);
    expect(previewRes.ok).toBe(true);
    expect(previewRes.text).toContain('- "1.0"');
    expect(previewRes.text).toContain('+ "2.0"');

    execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
    const statusRes = await executeGitSafeTool('git_status', { cwd: dir }, { approvedDirs: [dir] });
    expect(statusRes.ok).toBe(true);
    expect(statusRes.text).toContain('app.ts');

    const blockedGit = await executeGitSafeTool('git_status', { cwd: process.cwd() }, { approvedDirs: [dir] });
    expect(blockedGit.ok).toBe(false);
    expect(blockedGit.status).toBe('blocked');
  });

  it('persists long-term goals across DB restart, supports pause/resume/cancel, and requires verification', () => {
    const { db, dbPath } = setup();
    const agents = new SqliteAgentRepository(db);
    agents.create({ id: 'dev', name: 'Dev', category: 'Coding' });

    const goal = createLongTermGoal(db, {
      title: 'Personal Finance App',
      prompt: 'Build frontend, backend, tests, docs',
      milestones: [{ key: 'm1', prompt: 'Implement backend API', agentId: 'dev' }],
      acceptanceCriteria: ['All tests pass'],
    });
    expect(goal.status).toBe('running');

    // Pause and close/reopen DB to prove persistence
    expect(pauseGoal(db, goal.id)!.status).toBe('paused');
    closeDatabase();
    const reopened = initDatabase(dbPath);
    expect(getGoal(reopened, goal.id)!.status).toBe('paused');
    expect(resumeGoal(reopened, goal.id)!.status).toBe('running');

    // Completing task WITHOUT verification leaves goal 'blocked' (not falsely completed)
    const tasks = new SqliteTaskRepository(reopened);
    const l1 = tasks.leaseNext('w1', 30_000)!;
    tasks.completeRun(l1.task.id, l1.run.id, 'done');
    expect(evaluateGoalProgress(reopened, goal.id)!.status).toBe('blocked');

    // Marking verified completes the goal
    tasks.markVerified(l1.task.id);
    expect(evaluateGoalProgress(reopened, goal.id)!.status).toBe('completed');

    // Build unified execution timeline
    new SqliteAgentMessageRepository(reopened).sendMessage({
      fromAgentId: 'dev',
      toAgentId: 'nexus-orchestrator',
      content: 'Backend API ready for review.',
      taskId: l1.task.id,
      correlationId: goal.planId,
    });
    const timeline = buildExecutionTimeline(reopened, { planId: goal.planId });
    expect(timeline.some((t) => t.source === 'plan')).toBe(true);
    expect(timeline.some((t) => t.source === 'task')).toBe(true);
    expect(timeline.some((t) => t.source === 'run')).toBe(true);
    expect(timeline.some((t) => t.source === 'message')).toBe(true);

    expect(cancelGoal(reopened, goal.id)!.status).toBe('cancelled');
  });
});
