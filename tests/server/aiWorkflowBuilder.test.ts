import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { WorkflowGraphManager } from '../../modules/workflows/workflowGraphManager.ts';
import { processWorkflowAiInstruction } from '../../modules/workflows/aiWorkflowBuilder.ts';

describe('aiWorkflowBuilder integration', () => {
  let db: DatabaseSync;
  let manager: WorkflowGraphManager;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    runMigrations(db);
    manager = new WorkflowGraphManager(db);
  });

  it('builds a connected NotebookLM + Google Flow workflow graph', async () => {
    const wf = manager.createWorkflow('NLM + Flow Pipeline');
    const result = await processWorkflowAiInstruction(
      wf.id,
      'Stwórz workflow łączący NotebookLM z Google Flow image',
      {
        db,
        actions: [
          {
            op: 'add_node',
            id: 'ai-nlm',
            type: 'notebooklm_query',
            title: 'NotebookLM Research',
            config: { notebookId: 'nb-123', query: 'Podsumuj temat' },
            position: { x: 80, y: 100 },
          },
          {
            op: 'add_node',
            id: 'ai-flow',
            type: 'flow_image',
            title: 'Google Flow Image',
            config: { model: 'Nano Banana 3', aspectRatio: '16:9', resolution: '2K' },
            position: { x: 400, y: 100 },
          },
          {
            op: 'connect_nodes',
            connection: {
              id: 'c-nlm-flow',
              fromNodeId: 'ai-nlm',
              fromPortId: 'out',
              toNodeId: 'ai-flow',
              toPortId: 'in',
            },
          },
        ],
      },
    );

    expect(result.warnings).toHaveLength(0);
    expect(result.addedNodes).toHaveLength(2);
    expect(result.workflow.nodes).toHaveLength(2);
    expect(result.workflow.connections).toHaveLength(1);
    expect(manager.validateGraph(wf.id).valid).toBe(true);
  });

  it('blocks AI modification of a locked user node and returns a warning', async () => {
    const wf = manager.createWorkflow('Locked Node Guard');
    const { node } = manager.addNode(
      wf.id,
      'notebooklm_query',
      { notebookId: 'nb-safe', query: 'Oryginalne zapytanie' },
      { x: 100, y: 100 },
      { origin: 'user', locked: true, protectionLevel: 'user_locked' },
    );

    const result = await processWorkflowAiInstruction(
      wf.id,
      'Zmień zapytanie w węźle użytkownika',
      {
        db,
        actions: [
          {
            op: 'update_node',
            nodeId: node.id,
            patch: { query: 'Złośliwa zmiana AI' },
          },
        ],
      },
    );

    expect(result.updatedNodes).toHaveLength(0);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.warnings[0]).toMatch(/FORBIDDEN_PROTECTED_NODE/);

    const reloaded = manager.getWorkflow(wf.id)!;
    const cfg = reloaded.nodes[0].data.config as Record<string, unknown>;
    expect(cfg.query).toBe('Oryginalne zapytanie');
  });
});
