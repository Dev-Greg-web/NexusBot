import { describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { normalizeCanvasNodeToWorkflowNode } from '../../modules/workflows/workflowRouteHelpers.ts';
import { isDeprecatedModel } from '../../shared/providers/deprecatedModels.ts';

vi.mock('../../modules/router/router.ts', () => ({
  routeChatStream: vi.fn(
    async (
      req: { messages: Array<{ content: string }> },
      onEvent: (ev: { type: string; text?: string; provider?: string; modelId?: string }) => void,
    ) => {
      const userPrompt = req.messages[req.messages.length - 1]?.content ?? '';
      onEvent({ type: 'delta', text: `Realny wynik researchu dla: ${userPrompt.slice(0, 80)}` });
      onEvent({ type: 'done', provider: 'gemini', modelId: 'gemini-2.5-flash' });
    },
  ),
}));

describe('Workflow real execution & deprecated model filtering', () => {
  it('normalizes flat CanvasNodes and routes agent/unknown nodes cleanly without silent 0ms fallback', async () => {
    const { executeWorkflowStep } = await import('../../modules/workflows/workflowEngine.ts');
    const db = new DatabaseSync(':memory:');
    runMigrations(db);

    const agentNode = normalizeCanvasNodeToWorkflowNode({
      id: 't2',
      kind: 'agent',
      label: 'Agent Research',
      prompt: 'Zbadaj temat {{topic}}',
      agentId: 'atlas-researcher',
      model: 'gemini-2.5-flash',
      provider: 'gemini',
      memoryMode: 'none',
    });
    expect(agentNode.type).toBe('agent');
    expect(agentNode.data.type).toBe('agent');
    expect((agentNode.data.config as Record<string, unknown>).botId).toBe('atlas-researcher');
    expect((agentNode.data.config as Record<string, unknown>).modelId).toBe('gemini-2.5-flash');

    const agentRes = await executeWorkflowStep({
      node: agentNode,
      inputs: {},
      workflowId: 'wf-test',
      db,
      variables: { topic: 'AI Agents 2026' },
    });
    expect(agentRes.ok).toBe(true);
    expect(JSON.stringify(agentRes.output)).toContain('AI Agents 2026');

    const outputNode = normalizeCanvasNodeToWorkflowNode({
      id: 't5',
      kind: 'output',
      label: 'Wyjście (Vault)',
      outputTarget: 'media_vault',
    });
    const outRes = await executeWorkflowStep({
      node: outputNode,
      inputs: { input: agentRes.output },
      workflowId: 'wf-test',
      db,
    });
    expect(outRes.ok).toBe(true);
    expect((outRes.json as { target?: string })?.target).toBe('media_vault');

    const unknownNode = normalizeCanvasNodeToWorkflowNode({
      id: 'x1',
      kind: 'nonexistent_kind_xyz',
      label: 'Bad Node',
    });
    const badRes = await executeWorkflowStep({
      node: unknownNode,
      inputs: {},
      workflowId: 'wf-test',
      db,
    });
    expect(badRes.ok).toBe(false);
    expect(badRes.error).toContain('Nieobsługiwany typ węzła');
  });

  it('filters out deprecated models by status, description, and retired ID families while keeping active models', () => {
    expect(isDeprecatedModel('custom/model-x', { status: 'deprecated' })).toBe(true);
    expect(isDeprecatedModel('custom/model-y', { description: 'This model will be shut down soon.' })).toBe(true);
    expect(isDeprecatedModel('custom/model-z', { displayName: 'Old Model (Deprecated)' })).toBe(true);
    expect(isDeprecatedModel('gemini-3.5-flash')).toBe(true);
    expect(isDeprecatedModel('gemini-2.0-flash')).toBe(true);
    expect(isDeprecatedModel('gemini-1.5-pro')).toBe(true);
    expect(isDeprecatedModel('openai/gpt-3.5-turbo')).toBe(true);
    expect(isDeprecatedModel('anthropic/claude-2.1')).toBe(true);

    expect(isDeprecatedModel('gemini-2.5-flash')).toBe(true);
    expect(isDeprecatedModel('gemini-2.5-pro')).toBe(true);
    expect(isDeprecatedModel('gemini-3.8-flash')).toBe(true);
    expect(isDeprecatedModel('gemini-3.5-flash-lite')).toBe(true);
    expect(isDeprecatedModel('gemini-2.5-flash-lite')).toBe(true);
    expect(isDeprecatedModel('gemini-4-hydrogen')).toBe(false);
    expect(isDeprecatedModel('anthropic/claude-sonnet-4')).toBe(false);
  });
});
