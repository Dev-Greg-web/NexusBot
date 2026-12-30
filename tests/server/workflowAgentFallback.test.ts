import { describe, expect, it, vi, beforeEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { DEFAULT_ACTIVE_GEMINI_MODEL } from '../../shared/providers/deprecatedModels.ts';
import type { WorkflowNode } from '../../shared/contracts/workflowTypes.ts';

const routeChatStreamMock = vi.fn();
const runHedgedRouterTextMock = vi.fn();

vi.mock('../../modules/router/router.ts', () => ({
  routeChatStream: (...args: unknown[]) => routeChatStreamMock(...args),
}));

vi.mock('../../modules/workflows/workflowContentLlm.ts', () => ({
  buildDefaultHedgeCandidates: () => [
    { provider: 'gemini', modelId: DEFAULT_ACTIVE_GEMINI_MODEL },
    { provider: 'groq', modelId: 'openai/gpt-oss-20b' },
    { provider: 'openrouter', modelId: 'openrouter/free' },
  ],
  runHedgedRouterText: (...args: unknown[]) => runHedgedRouterTextMock(...args),
}));

import { executeAgentOrLlmNode } from '../../modules/workflows/workflowAgentNode.ts';

describe('workflowAgentNode default model & fallback recovery', () => {
  beforeEach(() => {
    routeChatStreamMock.mockReset();
    runHedgedRouterTextMock.mockReset();
  });

  it('defaults agent node to DEFAULT_ACTIVE_GEMINI_MODEL and recovers via hedged fallback on empty/429 error', async () => {
    const db = new DatabaseSync(':memory:');
    runMigrations(db);

    routeChatStreamMock.mockImplementationOnce(async (req: { primary: { provider: string; modelId: string } }, emit: (ev: Record<string, unknown>) => void) => {
      expect(req.primary).toEqual({ provider: 'gemini', modelId: DEFAULT_ACTIVE_GEMINI_MODEL });
      emit({ type: 'done', provider: 'groq', modelId: 'openai/gpt-oss-20b' });
      emit({ type: 'error', message: 'Empty response from groq/openai/gpt-oss-20b; OpenRouter 429' });
    });

    runHedgedRouterTextMock.mockResolvedValueOnce({
      ok: true,
      text: 'Recovered research summary.',
      provider: 'gemini',
      modelId: DEFAULT_ACTIVE_GEMINI_MODEL,
    });

    const node: WorkflowNode = {
      id: 't2',
      kind: 'agent',
      title: 'Agent Research',
      position: { x: 0, y: 0 },
      ports: { inputs: [], outputs: [] },
      data: { config: { prompt: 'Summarize TypeScript benefits' } },
    };

    const res = await executeAgentOrLlmNode({
      node,
      nodeType: 'agent',
      inputs: { prompt: 'Summarize TypeScript benefits' },
      exprCtx: { variables: {}, nodes: {} },
      db,
    });

    expect(res.ok).toBe(true);
    expect(String(JSON.stringify(res.output))).toContain('Recovered research summary.');
    expect(runHedgedRouterTextMock).toHaveBeenCalledTimes(1);
    const recoveryArgs = runHedgedRouterTextMock.mock.calls[0][0] as { candidates: Array<{ provider: string; modelId: string }> };
    expect(recoveryArgs.candidates.some((c) => c.provider === 'groq' && c.modelId === 'openai/gpt-oss-20b')).toBe(false);
    expect(recoveryArgs.candidates.some((c) => c.provider === 'gemini' && c.modelId === DEFAULT_ACTIVE_GEMINI_MODEL)).toBe(true);
    db.close();
  });
});
