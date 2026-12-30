import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { createOrchestrationPlan } from '../../modules/orchestrator/orchestrationEngine.ts';
import {
  executeWorkflowPlan,
  resolveWorkflowState,
  validateWorkflowPlan,
} from '../../modules/orchestrator/workflowOrchestrator.ts';

const tempDirs: string[] = [];
function makeDb() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-wf-'));
  tempDirs.push(dir);
  return initDatabase(join(dir, 'nexus.db'));
}

describe('Multi-Agent Orchestration & Workflow Reliability', () => {
  beforeEach(() => killSwitch.release());
  afterEach(() => {
    killSwitch.release();
    closeDatabase();
    while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
  });

  it('runs a simple workflow through PLANNING -> READY -> RUNNING -> VERIFYING -> COMPLETED', async () => {
    const db = makeDb();
    const report = await executeWorkflowPlan(
      db,
      {
        goal: 'Create summary note',
        userPrompt: 'Summarize',
        successCriteria: ['Non-empty verified summary'],
        steps: [{ key: 'sum', module: 'document', prompt: 'Write summary', expectedOutputs: ['docPath'] }],
      },
      async () => ({ ok: true, output: 'Summary created', outputs: { docPath: 'C:/tmp/sum.docx' }, verified: true }),
    );
    expect(report.state).toBe('COMPLETED');
    expect(report.stateHistory).toEqual(['PLANNING', 'READY', 'RUNNING', 'VERIFYING', 'COMPLETED']);
    expect(report.unmetCriteria).toEqual([]);
  });

  it('executes multi-module workflow with dependency order and passes outputs downstream', async () => {
    const db = makeDb();
    const order: string[] = [];
    const report = await executeWorkflowPlan(
      db,
      {
        goal: 'Research and build presentation',
        userPrompt: 'Research topic then build PPTX',
        successCriteria: ['Verified research pack', 'Verified PPTX'],
        steps: [
          { key: 'research', module: 'research', prompt: 'Search sources', expectedOutputs: ['sources'] },
          { key: 'pres', module: 'presentation', prompt: 'Build PPTX', dependsOnKeys: ['research'], expectedOutputs: ['pptxPath'] },
          { key: 'fs', module: 'filesystem', prompt: 'Verify file', dependsOnKeys: ['pres'] },
        ],
      },
      async ({ step, upstream }) => {
        order.push(step.key);
        if (step.key === 'research') return { ok: true, output: '3 sources found', outputs: { sources: ['a', 'b', 'c'] }, verified: true };
        if (step.key === 'pres') {
          expect(upstream.research.outputs?.sources).toEqual(['a', 'b', 'c']);
          return { ok: true, output: 'PPTX built', outputs: { pptxPath: 'C:/tmp/deck.pptx' }, verified: true };
        }
        expect(upstream.pres.outputs?.pptxPath).toBe('C:/tmp/deck.pptx');
        return { ok: true, output: 'File verified', verified: true };
      },
    );
    expect(order).toEqual(['research', 'pres', 'fs']);
    expect(report.state).toBe('COMPLETED');
  });

  it('rejects cyclic plans before writing tasks', () => {
    const check = validateWorkflowPlan({
      goal: 'Invalid',
      userPrompt: 'Cycle',
      successCriteria: ['done'],
      steps: [
        { key: 'a', module: 'research', prompt: 'A', dependsOnKeys: ['b'] },
        { key: 'b', module: 'document', prompt: 'B', dependsOnKeys: ['a'] },
      ],
    });
    expect(check.valid).toBe(false);
    expect(check.errors.some((e) => /Cycle/i.test(e))).toBe(true);
  });

  it('runs safe non-GUI steps in parallel while serializing desktop-exclusive modules', async () => {
    const db = makeDb();
    let guiActive = 0;
    let maxGuiActive = 0;
    const report = await executeWorkflowPlan(
      db,
      {
        goal: 'Parallel & serial mix',
        userPrompt: 'Run research + doc in parallel, then two GUI steps serially',
        successCriteria: ['All steps verified'],
        steps: [
          { key: 'r1', module: 'research', prompt: 'R1', parallelSafe: true },
          { key: 'd1', module: 'document', prompt: 'D1', parallelSafe: true },
          { key: 'cu1', module: 'computer_use', prompt: 'GUI 1' },
          { key: 'cu2', module: 'computer_use', prompt: 'GUI 2' },
        ],
      },
      async ({ step }) => {
        if (step.module === 'computer_use') {
          guiActive += 1;
          maxGuiActive = Math.max(maxGuiActive, guiActive);
          await new Promise((r) => setTimeout(r, 15));
          guiActive -= 1;
        }
        return { ok: true, output: `${step.key} ok`, verified: true };
      },
    );
    expect(report.state).toBe('COMPLETED');
    expect(maxGuiActive).toBe(1);
  });

  it('recovers from a transient single-module failure via RECOVERING state', async () => {
    const db = makeDb();
    const report = await executeWorkflowPlan(
      db,
      {
        goal: 'Recover transient failure',
        userPrompt: 'Retry step once',
        successCriteria: ['Step succeeds after recovery'],
        steps: [{ key: 'doc', module: 'document', prompt: 'Create doc', maxRetries: 1 }],
      },
      async ({ attempt }) => {
        if (attempt === 1) return { ok: false, output: '', verified: false, error: 'temporary glitch' };
        return { ok: true, output: 'Recovered doc', verified: true };
      },
    );
    expect(report.state).toBe('COMPLETED');
    expect(report.attemptsByStep.doc).toBe(2);
    expect(report.stateHistory).toContain('RECOVERING');
  });

  it('handles cancellation, Desk-MCP disconnect, missing result, and unverified output without false COMPLETED', async () => {
    const db = makeDb();

    // Missing result -> FAILED (never COMPLETED)
    const missingRes = await executeWorkflowPlan(
      db,
      {
        goal: 'Missing output',
        userPrompt: 'Run empty',
        successCriteria: ['Has output'],
        steps: [{ key: 's1', module: 'research', prompt: 'Empty', maxRetries: 0 }],
      },
      async () => ({ ok: true, output: '   ', verified: true }),
    );
    expect(missingRes.state).toBe('FAILED');

    // Invalid/unverified result -> FAILED (never COMPLETED)
    const unverifiedRes = await executeWorkflowPlan(
      db,
      {
        goal: 'Unverified output',
        userPrompt: 'Run unverified',
        successCriteria: ['Verified output'],
        steps: [{ key: 's1', module: 'presentation', prompt: 'Build', expectedOutputs: ['pptxPath'], maxRetries: 0 }],
      },
      async () => ({ ok: true, output: 'Built', verified: false }),
    );
    expect(unverifiedRes.state).toBe('FAILED');

    // Desk-MCP disconnect -> FAILED immediately without retry loop
    let discCalls = 0;
    const discRes = await executeWorkflowPlan(
      db,
      {
        goal: 'GUI action',
        userPrompt: 'Click',
        successCriteria: ['Clicked'],
        steps: [{ key: 'gui', module: 'computer_use', prompt: 'Click', maxRetries: 2 }],
      },
      async () => {
        discCalls += 1;
        throw new Error('DESK_MCP_DISCONNECTED: stdio closed');
      },
    );
    expect(discCalls).toBe(1);
    expect(discRes.state).toBe('FAILED');

    // AbortSignal cancellation -> CANCELLED
    const ac = new AbortController();
    ac.abort();
    const cancelledRes = await executeWorkflowPlan(
      db,
      {
        goal: 'Cancel me',
        userPrompt: 'Run',
        successCriteria: ['Done'],
        steps: [{ key: 's1', module: 'research', prompt: 'Run' }],
      },
      async () => ({ ok: true, output: 'ok', verified: true }),
      { signal: ac.signal },
    );
    expect(cancelledRes.state).toBe('CANCELLED');
  });

  it('resolveWorkflowState returns VERIFYING when tasks are completed but not yet verified', () => {
    const db = makeDb();
    const { plan, childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Check state',
      steps: [{ key: 'a', prompt: 'Do A' }],
    });
    expect(resolveWorkflowState(db, plan.id)).toBe('READY');
    db.prepare(`UPDATE tasks SET status = 'completed', verified = 0 WHERE id = ?`).run(childTasks[0].id);
    expect(resolveWorkflowState(db, plan.id)).toBe('VERIFYING');
    db.prepare(`UPDATE tasks SET verified = 1 WHERE id = ?`).run(childTasks[0].id);
    expect(resolveWorkflowState(db, plan.id)).toBe('COMPLETED');
  });
});
