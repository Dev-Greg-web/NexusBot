import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { WorkflowGraphError, WorkflowGraphManager } from '../../modules/workflows/workflowGraphManager.ts';

describe('WorkflowGraphManager security & SQLite persistence', () => {
  let db: DatabaseSync;
  let manager: WorkflowGraphManager;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    runMigrations(db);
    manager = new WorkflowGraphManager(db);
  });

  it('creates, persists, lists, and loads workflows from SQLite', () => {
    const created = manager.createWorkflow('Pipeline Google Flow');
    expect(created.id).toMatch(/^wf-/);
    expect(created.name).toBe('Pipeline Google Flow');
    expect(created.version).toBe(1);

    const loaded = manager.getWorkflow(created.id);
    expect(loaded).not.toBeNull();
    expect(loaded!.name).toBe('Pipeline Google Flow');
    expect(manager.listWorkflows()).toHaveLength(1);
  });

  it('forbids AI from deleting user-owned or locked nodes without approval', () => {
    const wf = manager.createWorkflow('Protected Delete Test');
    const { node } = manager.addNode(
      wf.id,
      'flow_image',
      { model: 'Nano Banana 3', aspectRatio: '16:9', resolution: '2K' },
      { x: 100, y: 100 },
      { origin: 'user', locked: true, protectionLevel: 'user_locked' },
    );

    expect(() => manager.removeNode(wf.id, node.id, 'ai')).toThrowError(WorkflowGraphError);
    expect(() => manager.removeNode(wf.id, node.id, 'ai')).toThrow(/FORBIDDEN_PROTECTED_NODE/);

    // Explicit approval allows deletion
    const afterForce = manager.removeNode(wf.id, node.id, 'ai', true);
    expect(afterForce.nodes).toHaveLength(0);
  });

  it('forbids AI from overwriting config of locked nodes and preserves custom fields for user', () => {
    const wf = manager.createWorkflow('Protected Update Test');
    const { node } = manager.addNode(
      wf.id,
      'notebooklm_query',
      { notebookId: 'nb-1', query: 'Kluczowe wnioski', customUserTag: 'keep-me' },
      { x: 50, y: 50 },
      { origin: 'user', locked: true, protectionLevel: 'user_locked' },
    );

    expect(() =>
      manager.updateNodeConfig(wf.id, node.id, { query: 'Nadpisane przez AI' }, 'ai'),
    ).toThrow(/FORBIDDEN_PROTECTED_NODE/);

    const userUpdated = manager.updateNodeConfig(wf.id, node.id, { query: 'Nowe zapytanie' }, 'user');
    const cfg = userUpdated.node.data.config as Record<string, unknown>;
    expect(cfg.query).toBe('Nowe zapytanie');
    expect(cfg.customUserTag).toBe('keep-me');
  });

  it('detects cycles using Kahn algorithm in validateGraph()', () => {
    const wf = manager.createWorkflow('Cycle Test');
    const a = manager.addNode(wf.id, 'trigger', { mode: 'manual' }, { x: 0, y: 0 }).node;
    const b = manager.addNode(wf.id, 'prompt', { template: 'hi', injectSharedMemory: false }, { x: 200, y: 0 }).node;

    manager.connectNodes(wf.id, {
      id: 'c1',
      fromNodeId: a.id,
      fromPortId: 'out',
      toNodeId: b.id,
      toPortId: 'in',
    });
    expect(manager.validateGraph(wf.id).valid).toBe(true);
    expect(manager.validateGraph(wf.id).hasCycle).toBe(false);

    manager.connectNodes(wf.id, {
      id: 'c2',
      fromNodeId: b.id,
      fromPortId: 'out',
      toNodeId: a.id,
      toPortId: 'in',
    });
    const invalid = manager.validateGraph(wf.id);
    expect(invalid.valid).toBe(false);
    expect(invalid.hasCycle).toBe(true);
  });
});
