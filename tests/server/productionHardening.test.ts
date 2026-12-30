import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import {
  isCircuitOpen,
  rankCandidates,
  recordAttempt,
  resetHealthRanker,
} from '../../modules/router/providerHealthRanker.ts';
import { runHedgedStream } from '../../modules/router/hedgedStream.ts';
import { markdownToDocSpec } from '../../modules/workflows/markdownToDocSpec.ts';
import { runWorkflowDagWaves } from '../../modules/workflows/workflowDagRunner.ts';
import type { WorkflowConnection, WorkflowNode } from '../../shared/contracts/workflowTypes.ts';

describe('Production Hardening Pack', () => {
  let tmpDir: string;

  beforeEach(() => {
    resetHealthRanker();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-hardening-test-'));
    initDatabase(path.join(tmpDir, 'test.sqlite'));
  });

  afterEach(() => {
    closeDatabase();
    resetHealthRanker();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('opens circuit breaker after 2 timeout/429 failures and demotes openrouter/free', () => {
    const t0 = 1_700_000_000_000;
    recordAttempt('openrouter', 'bad/model', { ok: false, errorCategory: 'timeout', nowMs: t0 });
    expect(isCircuitOpen('openrouter', 'bad/model', t0)).toBe(false);
    recordAttempt('openrouter', 'bad/model', { ok: false, errorCategory: 'rate_limit', nowMs: t0 + 100 });
    expect(isCircuitOpen('openrouter', 'bad/model', t0 + 200)).toBe(true);

    recordAttempt('gemini', 'gemini-3.8-flash', { ok: true, ttftMs: 420, nowMs: t0 + 200 });
    recordAttempt('openrouter', 'openrouter/free', { ok: true, ttftMs: 100, nowMs: t0 + 200 });

    const ranked = rankCandidates(
      [
        { provider: 'openrouter' as const, modelId: 'bad/model' },
        { provider: 'openrouter' as const, modelId: 'openrouter/free' },
        { provider: 'gemini' as const, modelId: 'gemini-3.8-flash' },
      ],
      t0 + 250,
    );

    expect(ranked.map((c) => `${c.provider}:${c.modelId}`)).toEqual([
      'gemini:gemini-3.8-flash',
      'openrouter:openrouter/free',
    ]);
  });

  it('hedgedStream lets fast candidate 2 win and aborts slow candidate 1', async () => {
    let candidate1Aborted = false;
    const chunks: string[] = [];

    const res = await runHedgedStream({
      candidates: [
        { provider: 'openrouter', modelId: 'slow-model' },
        { provider: 'gemini', modelId: 'fast-model' },
      ],
      hedgeDelayMs: 25,
      onDelta: (chunk) => chunks.push(chunk),
      runCandidate: async (candidate, signal, onFirstToken) => {
        if (candidate.modelId === 'slow-model') {
          await new Promise<void>((resolve, reject) => {
            const t = setTimeout(resolve, 500);
            signal.addEventListener('abort', () => {
              clearTimeout(t);
              candidate1Aborted = true;
              reject(new Error('Aborted'));
            });
          });
          onFirstToken('slow');
          return 'slow';
        }
        await new Promise((r) => setTimeout(r, 15));
        onFirstToken('fast-token');
        return 'fast-token';
      },
    });

    expect(res.winner.modelId).toBe('fast-model');
    expect(res.hedged).toBe(true);
    expect(chunks.join('')).toBe('fast-token');
    expect(candidate1Aborted).toBe(true);
  });

  it('markdownToDocSpec parses headings, paragraphs, bullets, and tables without LLM', () => {
    const md = [
      '# Raport kwartalny',
      '',
      'Pierwszy akapit podsumowania wyników.',
      '',
      '## Kluczowe punkty',
      '- Wzrost przychodów o 18%',
      '- Redukcja kosztów o 9%',
      '',
      '| Dział | Wynik |',
      '| --- | --- |',
      '| Sprzedaż | 120% |',
      '| Produkt | 95% |',
    ].join('\n');

    const spec = markdownToDocSpec(md, 'Fallback');
    expect(spec.title).toBe('Raport kwartalny');
    expect(spec.headings).toEqual(['Kluczowe punkty']);
    expect(spec.paragraphs).toEqual(['Pierwszy akapit podsumowania wyników.']);
    expect(spec.bullets).toEqual(['Wzrost przychodów o 18%', 'Redukcja kosztów o 9%']);
    const table = spec.sections.find((s) => s.type === 'table');
    expect(table?.rows).toEqual([
      ['Dział', 'Wynik'],
      ['Sprzedaż', '120%'],
      ['Produkt', '95%'],
    ]);
  });

  it('workflowDagRunner resume skips completed nodes and forwards their saved output', async () => {
    const db = getDatabase();
    const nodes: WorkflowNode[] = [
      { id: 't1', type: 'trigger', title: 'Start', position: { x: 0, y: 0 }, data: { type: 'trigger', config: {} } },
      { id: 'p1', type: 'prompt', title: 'Step 1', position: { x: 100, y: 0 }, data: { type: 'prompt', config: { template: 'OLD' } } },
      { id: 'p2', type: 'prompt', title: 'Step 2', position: { x: 200, y: 0 }, data: { type: 'prompt', config: { template: 'Got: {{input}}' } } },
    ];
    const connections: WorkflowConnection[] = [
      { id: 'e1', fromNodeId: 't1', fromPortId: 'out', toNodeId: 'p1', toPortId: 'in' },
      { id: 'e2', fromNodeId: 'p1', fromPortId: 'out', toNodeId: 'p2', toPortId: 'in' },
    ];

    const run = await runWorkflowDagWaves({
      db,
      workflowId: 'wf-resume',
      nodes,
      connections,
      existingRunId: 'run-resume-1',
      completedStates: {
        t1: { status: 'completed', durationMs: 1, output: { ok: true } },
        p1: { status: 'completed', durationMs: 5, output: 'SAVED_FROM_FIRST_RUN' },
      },
    });

    expect(run.status).toBe('completed');
    expect(run.runId).toBe('run-resume-1');
    expect(run.nodeStates.p1.output).toBe('SAVED_FROM_FIRST_RUN');
    expect(run.nodeStates.p2.status).toBe('completed');
    expect(String(run.nodeStates.p2.output)).toContain('SAVED_FROM_FIRST_RUN');
  });
});
