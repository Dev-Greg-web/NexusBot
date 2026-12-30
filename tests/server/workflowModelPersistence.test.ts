import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { WorkflowRepository } from '../../modules/workflows/workflowRepo.ts';
import { applyNodePatch } from '../../apps/frontend/src/components/workflows/useWorkflowAutoSave.ts';
import { WORKFLOW_STARTER_TEMPLATES } from '../../apps/frontend/src/components/workflows/workflowPresets.ts';
import type { CanvasNode } from '../../apps/frontend/src/components/workflows/WorkflowNodeCard.tsx';

describe('Workflow model persistence regression', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-wf-model-'));
    initDatabase(path.join(tmpDir, 'test.sqlite'));
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('starter template does not revert to deprecated gemini-2.5-flash', () => {
    const t2 = WORKFLOW_STARTER_TEMPLATES[0].nodes.find((n) => n.id === 't2');
    expect(t2?.model).toBe('gemini-4-hydrogen');
    expect(t2?.provider).toBe('gemini');
  });

  it('persists model switch gemini-2.5-flash -> gemini-4-hydrogen across save and SQLite reload', () => {
    const repo = new WorkflowRepository(getDatabase());
    const initialNode: CanvasNode = {
      id: 't2',
      kind: 'agent',
      label: 'Agent Research',
      x: 420,
      y: 170,
      prompt: 'Research',
      model: 'gemini-2.5-flash',
      provider: 'gemini',
    };
    const created = repo.create({
      name: 'Model Persist Test',
      graph: { nodes: [initialNode], edges: [] },
      steps: [],
      variables: [],
    });

    const patchedNode = applyNodePatch(initialNode, {
      model: 'gemini-4-hydrogen',
      provider: 'gemini',
    });
    repo.update(created.id, {
      graph: { nodes: [patchedNode], edges: [] },
    });

    const reloaded = repo.getById(created.id);
    const reloadedNode = (reloaded?.graph?.nodes?.[0] ?? {}) as Record<string, unknown>;
    const cfg = ((reloadedNode.data as Record<string, unknown> | undefined)?.config ?? {}) as Record<string, unknown>;

    expect(reloadedNode.model).toBe('gemini-4-hydrogen');
    expect(reloadedNode.provider).toBe('gemini');
    expect(cfg.modelId).toBe('gemini-4-hydrogen');
    expect(cfg.modelOverride).toBe('gemini-4-hydrogen');
    expect(cfg.provider).toBe('gemini');
    expect(JSON.stringify(reloaded?.graph)).not.toContain('gemini-2.5');
  });
});
