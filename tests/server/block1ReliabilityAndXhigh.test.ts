import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import {
  buildGeminiThinkingConfig,
  clampGeminiThinkingLevel,
  resolveProviderEffort,
  shouldOmitGeminiSamplingParams,
} from '../../shared/providers/effortMapping.ts';
import { resolveStreamPolicy } from '../../modules/router/modelSuitability.ts';
import {
  isCircuitOpen,
  rankCandidates,
  recordAttempt,
  resetHealthRanker,
} from '../../modules/router/providerHealthRanker.ts';
import { markdownToDocSpec } from '../../modules/workflows/markdownToDocSpec.ts';
import { runWorkflowDagWaves } from '../../modules/workflows/workflowDagRunner.ts';
import type { WorkflowConnection, WorkflowNode } from '../../shared/contracts/workflowTypes.ts';

function makeNode(
  id: string,
  type: WorkflowNode['type'],
  title: string,
  config: Record<string, unknown>,
): WorkflowNode {
  return { id, type, title, x: 0, y: 0, data: { type, config } as WorkflowNode['data'] };
}

describe('Block 1 reliability, capability-aware thinking & resume', () => {
  beforeEach(() => {
    resetHealthRanker();
  });

  it('clamps Gemini thinkingLevel per official matrix and omits thinkingBudget/sampling params', () => {
    expect(clampGeminiThinkingLevel('gemini-4-carbon', 'xhigh')).toBe('high');
    expect(clampGeminiThinkingLevel('gemini-4-carbon', 'minimal')).toBe('low');
    expect(clampGeminiThinkingLevel('gemini-4-carbon')).toBe('medium');
    expect(clampGeminiThinkingLevel('gemini-3.8-flash', 'minimal')).toBe('low');
    expect(clampGeminiThinkingLevel('gemini-3.8-flash', undefined, 'fast')).toBe('low');
    expect(clampGeminiThinkingLevel('gemini-3.8-flash', undefined, 'chat')).toBe('medium');
    expect(clampGeminiThinkingLevel('gemini-4-neon', 'xhigh')).toBe('xhigh');
    expect(clampGeminiThinkingLevel('gemini-4-hydrogen', 'xhigh')).toBe('xhigh');
    expect(clampGeminiThinkingLevel('gemini-helium', 'xhigh')).toBe('xhigh');
    expect(clampGeminiThinkingLevel('gemini-3.5-flash-lite', 'minimal')).toBe('minimal');
    expect(clampGeminiThinkingLevel('gemini-3.5-flash-lite')).toBe('minimal');

    const neonPlan = resolveProviderEffort('gemini', 'gemini-4-neon', 'xhigh');
    const cfg = buildGeminiThinkingConfig(neonPlan, 8192, false);
    expect(cfg).toEqual({ thinkingLevel: 'xhigh', includeThoughts: true });
    expect(cfg).not.toHaveProperty('thinkingBudget');

    expect(shouldOmitGeminiSamplingParams('gemini-4-carbon')).toBe(true);
    expect(shouldOmitGeminiSamplingParams('gemini-3.5-flash-lite')).toBe(true);
    expect(shouldOmitGeminiSamplingParams('gemini-3.8-flash')).toBe(true);
    expect(shouldOmitGeminiSamplingParams('gemini-2.5-flash')).toBe(false);
  });

  it('assigns 3 timeout profiles and protects deep models from silent downgrade', () => {
    const carbon = resolveStreamPolicy({ provider: 'gemini', modelId: 'gemini-4-carbon' }, 'medium');
    expect(carbon.tier).toBe('deep');
    expect(carbon.totalTimeoutMs).toBeGreaterThanOrEqual(300_000);
    expect(carbon.hedgeAfterMs).toBeNull();
    expect(carbon.allowSilentDowngrade).toBe(false);

    const xhigh = resolveStreamPolicy({ provider: 'gemini', modelId: 'gemini-4-neon' }, 'xhigh');
    expect(xhigh.tier).toBe('deep');
    expect(xhigh.idleTimeoutMs).toBe(60_000);
    expect(xhigh.allowSilentDowngrade).toBe(false);

    const lite = resolveStreamPolicy({ provider: 'gemini', modelId: 'gemini-3.5-flash-lite' }, 'low');
    expect(lite.tier).toBe('fast');
    expect(lite.hedgeAfterMs).toBe(4_500);
    expect(lite.allowSilentDowngrade).toBe(true);

    const std = resolveStreamPolicy({ provider: 'gemini', modelId: 'gemini-3.8-flash' }, 'medium');
    expect(std.tier).toBe('standard');
    expect(std.idleTimeoutMs).toBe(30_000);
    expect(std.totalTimeoutMs).toBe(150_000);
    expect(std.hedgeAfterMs).toBeNull();
  });

  it('parses Markdown headings, paragraphs, lists, and tables deterministically without LLM', () => {
    const md = [
      '# Raport Q4',
      '',
      'To jest krótkie podsumowanie wyników.',
      '',
      '## Kluczowe metryki',
      '- Wzrost przychodów 24%',
      '- Redukcja błędów o 60%',
      '',
      '| Dział | Status |',
      '| --- | --- |',
      '| Core | OK |',
      '| AI | W toku |',
    ].join('\n');

    const spec = markdownToDocSpec(md, 'Fallback');
    expect(spec.title).toBe('Raport Q4');
    expect(spec.headings).toEqual(['Kluczowe metryki']);
    expect(spec.paragraphs).toEqual(['To jest krótkie podsumowanie wyników.']);
    expect(spec.bullets).toEqual(['Wzrost przychodów 24%', 'Redukcja błędów o 60%']);
    const table = spec.sections.find((s) => s.type === 'table');
    expect(table?.rows).toEqual([
      ['Dział', 'Status'],
      ['Core', 'OK'],
      ['AI', 'W toku'],
    ]);
  });

  it('opens circuit breaker on repeated failures and demotes openrouter/free', () => {
    const now = Date.now();
    recordAttempt('gemini', 'gemini-3.8-flash', { ok: false, errorCategory: 'rate_limit', nowMs: now });
    expect(isCircuitOpen('gemini', 'gemini-3.8-flash', now)).toBe(false);
    recordAttempt('gemini', 'gemini-3.8-flash', { ok: false, errorCategory: 'rate_limit', nowMs: now + 10 });
    expect(isCircuitOpen('gemini', 'gemini-3.8-flash', now + 100)).toBe(true);

    const ranked = rankCandidates(
      [
        { provider: 'openrouter', modelId: 'openrouter/free' },
        { provider: 'openrouter', modelId: 'qwen/qwen3.8-27b:free' },
        { provider: 'gemini', modelId: 'gemini-3.8-flash' },
      ],
      now + 100,
    );
    expect(ranked[0].modelId).toBe('qwen/qwen3.8-27b:free');
    expect(ranked[ranked.length - 1].modelId).toBe('openrouter/free');
  });

  it('resumes DAG execution skipping completed nodes and reusing saved outputs', async () => {
    const db = new DatabaseSync(':memory:');
    runMigrations(db);
    try {
      const nodes: WorkflowNode[] = [
        makeNode('n1', 'transform_set', 'Step 1', { mode: 'template', template: 'NEVER_RERUN' }),
        makeNode('n2', 'transform_set', 'Step 2', { mode: 'template', template: 'AFTER: {{ $json }}' }),
      ];
      const connections: WorkflowConnection[] = [
        { id: 'c1', fromNodeId: 'n1', fromPortId: 'out', toNodeId: 'n2', toPortId: 'in' },
      ];

      const res = await runWorkflowDagWaves({
        db,
        workflowId: 'wf-resume',
        nodes,
        connections,
        existingRunId: 'run-1',
        completedStates: {
          n1: { status: 'completed', durationMs: 5, output: 'SAVED_VALUE', json: 'SAVED_VALUE' },
        },
      });

      expect(res.status).toBe('completed');
      expect(res.nodeStates.n1.output).toBe('SAVED_VALUE');
      expect(res.nodeStates.n2.output).toBe('AFTER: SAVED_VALUE');
    } finally {
      db.close();
    }
  });
});
