import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { executeWorkflowStep } from '../../modules/workflows/workflowEngine.ts';
import type { WorkflowNode } from '../../shared/contracts/workflowTypes.ts';

function makeNode<T extends WorkflowNode['type']>(
  type: T,
  config: Record<string, unknown>,
): WorkflowNode {
  return {
    id: `n-${type}`,
    type,
    title: type,
    x: 0,
    y: 0,
    data: { type, config } as WorkflowNode['data'],
  };
}

describe('n8n/Make workflow automation nodes', () => {
  let db: DatabaseSync;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    runMigrations(db);
  });

  it('transform_set supports template, json_path, and regex_replace', async () => {
    const tpl = await executeWorkflowStep({
      node: makeNode('transform_set', { mode: 'template', template: 'Wynik: {{input}}!' }),
      inputs: { input: 'NEXUS' },
      workflowId: 'wf-test',
      db,
    });
    expect(tpl.ok).toBe(true);
    expect(tpl.output).toBe('Wynik: NEXUS!');

    const jp = await executeWorkflowStep({
      node: makeNode('transform_set', { mode: 'json_path', jsonPath: 'user.profile.name' }),
      inputs: { input: { user: { profile: { name: 'Jan' } } } },
      workflowId: 'wf-test',
      db,
    });
    expect(jp.ok).toBe(true);
    expect(jp.output).toBe('Jan');

    const rx = await executeWorkflowStep({
      node: makeNode('transform_set', { mode: 'regex_replace', pattern: '\\d+', replacement: '#' }),
      inputs: { input: 'item 123 and 456' },
      workflowId: 'wf-test',
      db,
    });
    expect(rx.ok).toBe(true);
    expect(rx.output).toBe('item # and #');
  });

  it('filter_gate passes matching values and marks non-matching as filtered', async () => {
    const passRes = await executeWorkflowStep({
      node: makeNode('filter_gate', { operator: 'contains', value: 'OK' }),
      inputs: { input: 'STATUS: OK' },
      workflowId: 'wf-test',
      db,
    });
    expect(passRes.ok).toBe(true);
    expect(passRes.status).toBeUndefined();
    expect(passRes.output).toBe('STATUS: OK');

    const blockRes = await executeWorkflowStep({
      node: makeNode('filter_gate', { operator: 'contains', value: 'OK' }),
      inputs: { input: 'STATUS: ERR' },
      workflowId: 'wf-test',
      db,
    });
    expect(blockRes.ok).toBe(true);
    expect(blockRes.status).toBe('filtered');
    expect(blockRes.output).toBeNull();
  });

  it('merge_aggregator merges multiple inputs in concat_text, json_array, and markdown_sections modes', async () => {
    const inputs = { a: 'Hello', b: 'World' };

    const concat = await executeWorkflowStep({
      node: makeNode('merge_aggregator', { mode: 'concat_text', separator: ' | ' }),
      inputs,
      workflowId: 'wf-test',
      db,
    });
    expect(concat.output).toBe('Hello | World');

    const arr = await executeWorkflowStep({
      node: makeNode('merge_aggregator', { mode: 'json_array' }),
      inputs,
      workflowId: 'wf-test',
      db,
    });
    expect(arr.output).toEqual(['Hello', 'World']);

    const md = await executeWorkflowStep({
      node: makeNode('merge_aggregator', { mode: 'markdown_sections' }),
      inputs,
      workflowId: 'wf-test',
      db,
    });
    expect(md.output).toContain('## a');
    expect(md.output).toContain('## b');
  });

  it('switch_router routes to matching rule or default branch', async () => {
    const rules = [
      { id: 'urgent', label: 'Pilne', operator: 'contains', value: 'ASAP' },
      { id: 'high', label: 'Wysoki', field: 'score', operator: 'gt', value: '80' },
    ];
    const matched = await executeWorkflowStep({
      node: makeNode('switch_router', { rules }),
      inputs: { input: 'Zrób to ASAP' },
      workflowId: 'wf-test',
      db,
    });
    expect((matched.output as { branch: string }).branch).toBe('urgent');

    const fallback = await executeWorkflowStep({
      node: makeNode('switch_router', { rules }),
      inputs: { input: 'normalne zadanie' },
      workflowId: 'wf-test',
      db,
    });
    expect((fallback.output as { branch: string }).branch).toBe('default');
  });

  it('delay_wait respects AbortSignal cancellation immediately', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    const res = await executeWorkflowStep({
      node: makeNode('delay_wait', { duration: 10, unit: 'seconds' }),
      inputs: { input: 'data' },
      workflowId: 'wf-test',
      db,
      signal: controller.signal,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/AbortSignal|anulowane/i);
  });

  it('http_request blocks private/loopback IP addresses via ssrfGuard', async () => {
    const res = await executeWorkflowStep({
      node: makeNode('http_request', { method: 'GET', url: 'http://127.0.0.1:8787/api/health' }),
      inputs: {},
      workflowId: 'wf-test',
      db,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/SSRF|Blocked|private|localhost|loopback/i);
  });
});
