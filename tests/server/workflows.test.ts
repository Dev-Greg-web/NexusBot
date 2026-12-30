import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { renderWorkflowVariables, WorkflowRepository } from '../../modules/workflows/workflowRepo.ts';
import { runWorkflowTemplate } from '../../modules/workflows/workflowRunner.ts';
import { compileWorkflowGraph } from '../../modules/workflows/workflowGraphCompiler.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';

describe('Workflows (Sprint 5)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-wf-test-'));
    initDatabase(path.join(tmpDir, 'test.sqlite'));
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('renders {{variables}} safely without eval', () => {
    const out = renderWorkflowVariables('Analyze {{topic}} in {{repo}} ({{missing}})', {
      topic: 'AI Agents',
      repo: 'NexusBot',
    });
    expect(out).toBe('Analyze AI Agents in NexusBot ({{missing}})');
  });

  it('supports workflow template CRUD and runs DAG into orchestration_plans + tasks', () => {
    const db = getDatabase();
    new SqliteAgentRepository(db).create({ id: 'bot-nexus-core', name: 'Nexus Core' });
    const repo = new WorkflowRepository(db);

    const wf = repo.create({
      name: 'Research {{topic}}',
      variables: ['topic'],
      steps: [
        { key: 'research', prompt: 'Gather facts about {{topic}}' },
        { key: 'report', prompt: 'Summarize {{topic}}', dependsOnKeys: ['research'] },
      ],
    });
    expect(repo.list().length).toBe(1);

    const run = runWorkflowTemplate(db, wf.id, { topic: 'MCP' });
    expect(run.childTaskIds.length).toBe(2);

    const updated = repo.getById(wf.id);
    expect(updated?.lastRunPlanId).toBe(run.planId);

    const tasks = db.prepare('SELECT id, prompt, depends_on_json, available_at FROM tasks WHERE plan_id = ?').all(run.planId) as unknown as Array<{
      id: string; prompt: string; depends_on_json: string; available_at: number;
    }>;
    expect(tasks.length).toBe(3); // root + 2 child tasks
    const reportTask = tasks.find((t) => t.prompt === 'Summarize MCP');
    expect(reportTask).toBeTruthy();
    expect(typeof reportTask!.available_at).toBe('number');
    expect(JSON.parse(reportTask!.depends_on_json).length).toBe(1);

    const taskRepo = new SqliteTaskRepository(db);
    const leased = taskRepo.leaseNext('test-worker', 30_000);
    expect(leased).toBeTruthy();
    expect(typeof leased!.task.availableAt).toBe('number');
  });

  it('compiles DAG graph topologically and rejects cycles', () => {
    const okRes = compileWorkflowGraph(
      [
        { id: 'b', kind: 'output', label: 'Out', x: 300, y: 0 },
        { id: 'a', kind: 'trigger', label: 'Start', x: 0, y: 0, prompt: 'Go' },
      ],
      [{ id: 'e1', from: 'a', to: 'b' }],
    );
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.steps.map((s) => s.key)).toEqual(['a', 'b']);
      expect(okRes.steps[1].dependsOnKeys).toEqual(['a']);
    }

    const cycleRes = compileWorkflowGraph(
      [
        { id: 'x', kind: 'agent', label: 'X', x: 0, y: 0 },
        { id: 'y', kind: 'agent', label: 'Y', x: 100, y: 0 },
      ],
      [
        { id: 'e1', from: 'x', to: 'y' },
        { id: 'e2', from: 'y', to: 'x' },
      ],
    );
    expect(cycleRes.ok).toBe(false);

    const branchRes = compileWorkflowGraph(
      [
        { id: 'c', kind: 'condition', label: 'Check', x: 0, y: 0 },
        { id: 'conn', kind: 'connector', label: 'MCP Action', x: 200, y: 0, toolName: 'mcp_demo_run', toolArgs: { q: 'hi' } },
      ],
      [{ id: 'eb', from: 'c', to: 'conn', sourceHandle: 'yes' }],
    );
    expect(branchRes.ok).toBe(true);
    if (branchRes.ok) {
      expect(branchRes.steps.map((s) => s.key)).toEqual(['c', 'conn']);
      expect(branchRes.steps[1].dependsOnKeys).toEqual(['c']);
    }
  });
});
