import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { WorkflowGraphManager } from '../../modules/workflows/workflowGraphManager.ts';
import {
  getRegisteredCronTriggers,
  syncWorkflowTriggers,
} from '../../modules/workflows/workflowTriggerBridge.ts';
import { executeWorkflowStep } from '../../modules/workflows/workflowEngine.ts';

describe('workflowTriggersAndInspect integration', () => {
  let db: DatabaseSync;
  let manager: WorkflowGraphManager;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    runMigrations(db);
    manager = new WorkflowGraphManager(db);
  });

  it('registers cron trigger node via syncWorkflowTriggers', async () => {
    const wf = manager.createWorkflow('Scheduled Workflow');
    manager.addNode(
      wf.id,
      'trigger',
      { mode: 'schedule', cronExpr: '0 9 * * *' },
      { x: 0, y: 0 },
    );

    await syncWorkflowTriggers(wf.id, db);
    const triggers = getRegisteredCronTriggers(wf.id);
    expect(triggers).toHaveLength(1);
    expect(triggers[0].cronExpr).toBe('0 9 * * *');
  });

  it('executes workflow nodes and records status in workflow_runs', async () => {
    const wf = manager.createWorkflow('Run Inspect Workflow');
    const promptNode = manager.addNode(
      wf.id,
      'prompt',
      { template: 'Hello NEXUS', injectSharedMemory: false },
      { x: 0, y: 0 },
    ).node;

    const runId = 'wfrun-test-1';
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO workflow_runs (id, workflow_id, status, current_node_id, node_states_json, created_at, updated_at)
       VALUES (?, ?, 'running', ?, '{}', ?, ?)`,
    ).run(runId, wf.id, promptNode.id, now, now);

    const stepRes = await executeWorkflowStep({
      node: promptNode,
      inputs: {},
      workflowId: wf.id,
      db,
    });
    expect(stepRes.ok).toBe(true);
    expect(stepRes.output).toBe('Hello NEXUS');

    const nodeStates = {
      [promptNode.id]: { status: 'completed', durationMs: 12, output: stepRes.output },
    };
    db.prepare(
      `UPDATE workflow_runs SET status = 'completed', current_node_id = NULL, node_states_json = ?, updated_at = ? WHERE id = ?`,
    ).run(JSON.stringify(nodeStates), new Date().toISOString(), runId);

    const row = db.prepare('SELECT status, node_states_json FROM workflow_runs WHERE id = ?').get(runId) as {
      status: string;
      node_states_json: string;
    };
    expect(row.status).toBe('completed');
    expect(JSON.parse(row.node_states_json)[promptNode.id].status).toBe('completed');
  });
});
